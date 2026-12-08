/**
 * Précalcul hebdomadaire de Paris, valable pour n'importe quel jour de l'année.
 *
 *   npm run data:paris                      → public/data/paris/venues.json
 *   npm run data:paris -- --out dist/data/paris --bbox sud,ouest,nord,est
 *
 * Étapes : établissements (Overpass, une seule requête) → terrasses autorisées (Ville de Paris)
 * → rattachement → bâtiments IGN BD TOPO autour des terrasses → profil d'horizon de chaque terrasse.
 * Le soleil, qui dépend de la date, est ensuite calculé dans le navigateur à partir des profils.
 */
process.env.TZ = "Europe/Paris";

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fetchVenues, expandBBox, type BBox } from "../src/lib/overpass";
import { PARIS_BOUNDS, fetchParisTerraces, matchTerraces } from "../src/lib/parisTerraces";
import { fetchBdTopo } from "../src/lib/bdtopo";
import { ShadowEngine } from "../src/lib/sun";
import { HORIZON, binAzimuths, quantize } from "../src/lib/horizon";
import { normalizeName, distanceM } from "../src/lib/geo";
import { DATASET_VERSION, bytesToBase64, type DatasetVenue, type VenuesFile } from "../src/lib/dataset";
import type { Building, Terrace, Venue } from "../src/lib/types";

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
const OUT = args.get("out") ?? "public/data/paris";
const BOUNDS: BBox = args.get("bbox")
  ? (([s, w, n, e]) => ({ south: s, west: w, north: n, east: e }))(args.get("bbox")!.split(",").map(Number))
  : PARIS_BOUNDS;
const DEFAULT_HEIGHT = 18;
const CELL = 0.01;
const CONCURRENCY = 4;
const EYE = 1.2;
const MAX_DIST = 400;
const UA = { "User-Agent": "terrasso-nightly/1.0 (https://github.com/)" };

const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s]`, ...a);

async function retry<T>(label: string, f: () => Promise<T>, tries = 4): Promise<T> {
  for (let k = 1; ; k++) {
    try {
      return await f();
    } catch (e) {
      if (k >= tries) throw new Error(`${label} : ${(e as Error).message}`);
      log(`${label} : échec (${(e as Error).message}), nouvel essai dans ${10 * k} s`);
      await new Promise((r) => setTimeout(r, 10_000 * k));
    }
  }
}

async function pool<T, R>(items: T[], n: number, f: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      for (let i = next++; i < items.length; i = next++) out[i] = await f(items[i], i);
    }),
  );
  return out;
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

/** Autorisations sans établissement OSM : un lieu par enseigne (terrasses à moins de 40 m regroupées). */
function venuesFromOrphans(orphans: Terrace[]): Map<string, { v: Venue; ts: Terrace[] }> {
  const out = new Map<string, { v: Venue; ts: Terrace[] }>();
  for (const t of orphans) {
    if (!t.name) continue;
    const key = normalizeName(t.name) || t.name.toLowerCase();
    let hit: { v: Venue; ts: Terrace[] } | undefined;
    for (const e of out.values())
      if (normalizeName(e.v.name) === key && distanceM(e.v.lat, e.v.lng, t.lat, t.lng) < 40) {
        hit = e;
        break;
      }
    if (hit) hit.ts.push(t);
    else {
      const name = t.name.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase());
      const v: Venue = {
        id: `paris/${hash(key + t.lat.toFixed(4) + t.lng.toFixed(4))}`,
        name,
        kind: "other",
        lat: t.lat,
        lng: t.lng,
        outdoorSeating: true,
        address: t.address,
      };
      out.set(v.id, { v, ts: [t] });
    }
  }
  return out;
}

async function main() {
  log(`zone ${JSON.stringify(BOUNDS)}, sortie ${OUT}`);

  // 1. Établissements OSM (une requête, avec horaires, cuisine, site, outdoor_seating)
  const osm = await retry("Overpass", () => fetchVenues(BOUNDS, undefined, { timeoutSec: 180, headers: UA }));
  log(`${osm.length} établissements OSM`);

  // 2. Terrasses autorisées
  const terraces = await retry("Terrasses Ville de Paris", () => fetchParisTerraces(BOUNDS));
  log(`${terraces.length} autorisations de terrasse`);

  // 3. Rattachement + lieux créés depuis les enseignes orphelines
  const byVenue = matchTerraces(terraces, osm);
  const matched = new Set([...byVenue.values()].flat().map((t) => t.id));
  const orphans = venuesFromOrphans(terraces.filter((t) => !matched.has(t.id)));
  const entries: { v: Venue; ts: Terrace[] }[] = [];
  for (const v of osm) {
    const ts = byVenue.get(v.id) ?? [];
    if (ts.some((t) => !t.closed) || (ts.length === 0 && v.outdoorSeating === true)) entries.push({ v, ts });
  }
  for (const e of orphans.values()) if (e.ts.some((t) => !t.closed)) entries.push(e);
  log(`${entries.length} lieux avec terrasse (${byVenue.size} OSM rattachés, ${orphans.size} créés depuis les enseignes)`);

  // 4. Bâtiments IGN autour des lieux (cellules de 0,01° + 400 m de marge)
  const cells = new Map<string, BBox>();
  for (const { v } of entries) {
    const b = expandBBox({ south: v.lat, west: v.lng, north: v.lat, east: v.lng }, 400);
    for (let i = Math.floor(b.south / CELL); i <= Math.floor(b.north / CELL); i++)
      for (let j = Math.floor(b.west / CELL); j <= Math.floor(b.east / CELL); j++)
        cells.set(`${i}:${j}`, { south: i * CELL, north: (i + 1) * CELL, west: j * CELL, east: (j + 1) * CELL });
  }
  const buildings = new Map<string, Building>();
  let done = 0;
  await pool([...cells.values()], CONCURRENCY, async (box) => {
    const bs = await retry(`IGN ${box.south.toFixed(2)},${box.west.toFixed(2)}`, () => fetchBdTopo(box, DEFAULT_HEIGHT));
    // Un bâtiment à cheval sur deux cellules revient deux fois : dédoublonnage par géométrie.
    for (const b of bs) buildings.set(`${b.ring[0][0].toFixed(6)},${b.ring[0][1].toFixed(6)},${b.ring.length}`, b);
    if (++done % 20 === 0 || done === cells.size) log(`IGN : ${done}/${cells.size} cellules, ${buildings.size} bâtiments`);
  });
  const measured = [...buildings.values()].filter((b) => b.heightSource === "bdtopo").length;
  log(`${buildings.size} bâtiments, dont ${((100 * measured) / Math.max(1, buildings.size)).toFixed(1)} % avec hauteur mesurée`);

  // 5. Rectangles de terrasses et profils d'horizon (indépendants de la date)
  const center = { lat: (BOUNDS.south + BOUNDS.north) / 2, lng: (BOUNDS.west + BOUNDS.east) / 2 };
  const engine = new ShadowEngine([...buildings.values()], center, { eyeHeight: EYE, maxDistance: MAX_DIST });
  const azs = binAzimuths(HORIZON);
  const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
  const start = Date.now();
  let points = 0;
  const dataset: DatasetVenue[] = entries.map(({ v, ts }, idx) => {
    const samples: [number, number][] = [];
    const terraces = ts.map((t) => {
      const { id: _id, lat: _la, lng: _ln, ...rest } = t;
      const shape = engine.terraceShape(t.lat, t.lng, t.length, t.width);
      if (!t.closed) samples.push(...shape.samples);
      return { ...rest, ring: shape.ring.map(([a, b]) => [r6(a), r6(b)] as [number, number]) };
    });
    // Même ordre de points que l'app (samplesFromRing sur les terrasses ouvertes, 9 au plus).
    const pts = samples.length ? samples.slice(0, 9) : [[v.lat, v.lng] as [number, number]];
    const bytes = new Uint8Array(pts.length * HORIZON.bins);
    pts.forEach(([la, ln], k) => engine.horizonProfile(la, ln, azs).forEach((deg, i) => (bytes[k * HORIZON.bins + i] = quantize(deg))));
    points += pts.length;
    if ((idx + 1) % 2000 === 0) log(`horizons : ${idx + 1}/${entries.length} lieux`);
    return { ...v, lat: r6(v.lat), lng: r6(v.lng), terraces, hz: bytesToBase64(bytes) };
  });
  log(`${points} profils d'horizon en ${((Date.now() - start) / 1000).toFixed(1)} s`);

  const venuesFile: VenuesFile = {
    version: DATASET_VERSION,
    generatedAt: new Date().toISOString(),
    bounds: BOUNDS,
    horizon: { ...HORIZON, eyeHeight: EYE, maxDistance: MAX_DIST },
    stats: {
      osmVenues: osm.length,
      terraces: terraces.length,
      venues: dataset.length,
      created: orphans.size,
      buildings: buildings.size,
      measuredHeights: measured,
      horizonPoints: points,
    },
    venues: dataset,
  };
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "venues.json"), JSON.stringify(venuesFile));
  log(`terminé : ${OUT}/venues.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
