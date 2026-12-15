/**
 * Précalcul hebdomadaire de Paris, valable pour n'importe quel jour de l'année.
 *
 *   npm run data:paris                      → public/data/paris/{venues,spots,parks}.json
 *   npm run data:paris -- --out dist/data/paris --bbox sud,ouest,nord,est
 *
 * Étapes : établissements et bancs (Overpass) → terrasses autorisées, fontaines, espaces verts et îlots
 * de fraîcheur (Ville de Paris) → rattachements → bâtiments IGN BD TOPO autour de tous les points
 * → profils d'horizon (terrasses, bancs, fontaines, points des parcs résumés en quantiles).
 * Le soleil, qui dépend de la date, est ensuite calculé dans le navigateur à partir des profils.
 */
process.env.TZ = "Europe/Paris";

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fetchBenches, fetchVenues, expandBBox, type BBox } from "../src/lib/overpass";
import { PARIS_BOUNDS, fetchParisTerraces, matchTerraces } from "../src/lib/parisTerraces";
import { fetchBdTopo } from "../src/lib/bdtopo";
import { ShadowEngine } from "../src/lib/sun";
import { HORIZON, binAzimuths, quantize } from "../src/lib/horizon";
import { normalizeName, distanceM } from "../src/lib/geo";
import { DATASET_VERSION, bytesToBase64, type DatasetVenue, type VenuesFile } from "../src/lib/dataset";
import type { Building, Terrace, Venue } from "../src/lib/types";
import { SPOTS_VERSION, parseFountains, parseOsmBenches, type SpotsFile } from "../src/lib/spots";
import {
  PARKS_VERSION,
  PARK_GRID_M,
  PARK_QUANTILES,
  STATE_GARDEN_TYPES,
  parkQuantiles,
  parseFreshSpaces,
  parseGreenSpaces,
  polygonsArea,
  samplePolygons,
  simplifyRing,
  titleCase,
  type DatasetPark,
  type FreshSpace,
  type ParksFile,
  type Polygon,
} from "../src/lib/parks";
import { pointInPolygon, project } from "../src/lib/geo";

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

const OPENDATA = "https://opendata.paris.fr/api/explore/v2.1/catalog/datasets";

/** Export JSON complet d'un jeu Opendatasoft (pas de limite de 100 lignes, contrairement à /records). */
async function openData(dataset: string, select: string, where?: string): Promise<any[]> {
  const p = new URLSearchParams({ select });
  if (where) p.set("where", where);
  const res = await fetch(`${OPENDATA}/${dataset}/exports/json?${p}`, { headers: UA });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!Array.isArray(json)) throw new Error("réponse inattendue");
  return json;
}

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

  // 4. Bancs, fontaines, parcs et jardins
  const inside = (lat: number, lng: number) => lat >= BOUNDS.south && lat <= BOUNDS.north && lng >= BOUNDS.west && lng <= BOUNDS.east;
  const benches = dedupe(
    parseOsmBenches(await retry("Overpass bancs", () => fetchBenches(BOUNDS, { timeoutSec: 180, headers: UA }))).filter((p) => inside(p.lat, p.lng)),
  );
  log(`${benches.length} bancs OSM`);
  const inBox = (field: string) => `in_bbox(${field}, ${BOUNDS.south}, ${BOUNDS.west}, ${BOUNDS.north}, ${BOUNDS.east})`;
  const fountains = parseFountains(
    await retry("Fontaines", () => openData("fontaines-a-boire", "type_objet,dispo,motif_ind,voie,geo_point_2d", inBox("geo_point_2d"))),
  );
  log(`${fountains.length} fontaines (${fountains.filter((f) => !f.available).length} indisponibles)`);
  const parks = await buildParkList(inBox);
  log(`${parks.length} parcs et jardins (${parks.filter((p) => p.fresh).length} avec horaires ou végétation)`);

  // 5. Bâtiments IGN autour de tous les points (cellules de 0,01° + 400 m de marge)
  const cells = new Map<string, BBox>();
  const addCells = (box: BBox) => {
    const b = expandBBox(box, 400);
    for (let i = Math.floor(b.south / CELL); i <= Math.floor(b.north / CELL); i++)
      for (let j = Math.floor(b.west / CELL); j <= Math.floor(b.east / CELL); j++)
        cells.set(`${i}:${j}`, { south: i * CELL, north: (i + 1) * CELL, west: j * CELL, east: (j + 1) * CELL });
  };
  const addPoint = (lat: number, lng: number) => addCells({ south: lat, west: lng, north: lat, east: lng });
  for (const { v } of entries) addPoint(v.lat, v.lng);
  for (const p of benches) addPoint(p.lat, p.lng);
  for (const f of fountains) addPoint(f.lat, f.lng);
  for (const p of parks) addCells(p.box);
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

  // 6. Rectangles de terrasses et profils d'horizon (indépendants de la date)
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
  log(`${OUT}/venues.json écrit`);

  // 7. Bancs et fontaines : un profil par point, bancs d'abord puis fontaines
  const spotPts = [...benches, ...fountains];
  const spotBytes = new Uint8Array(spotPts.length * HORIZON.bins);
  const s1 = Date.now();
  spotPts.forEach(({ lat, lng }, k) => engine.horizonProfile(lat, lng, azs).forEach((deg, i) => (spotBytes[k * HORIZON.bins + i] = quantize(deg))));
  log(`${spotPts.length} profils de bancs et fontaines en ${((Date.now() - s1) / 1000).toFixed(1)} s`);
  const spotsFile: SpotsFile = {
    version: SPOTS_VERSION,
    generatedAt: venuesFile.generatedAt,
    horizon: venuesFile.horizon,
    benches: benches.flatMap((p) => [r6(p.lat), r6(p.lng)]),
    fountains: fountains.map((f) => ({ ...f, lat: r6(f.lat), lng: r6(f.lng) })),
    hz: bytesToBase64(spotBytes),
    stats: { benches: benches.length, fountains: fountains.length, unavailable: fountains.filter((f) => !f.available).length },
  };
  await writeFile(join(OUT, "spots.json"), JSON.stringify(spotsFile));
  log(`${OUT}/spots.json écrit`);

  // 8. Parcs : grille de 15 m, un profil par point, 9 quantiles par direction
  const s2 = Date.now();
  let parkPoints = 0;
  const datasetParks: DatasetPark[] = parks.map((p) => {
    const pts = samplePolygons(p.polygons);
    parkPoints += pts.length;
    const bytes = new Uint8Array(pts.length * HORIZON.bins);
    pts.forEach(([la, ln], k) => engine.horizonProfile(la, ln, azs).forEach((deg, i) => (bytes[k * HORIZON.bins + i] = quantize(deg))));
    // Point d'étiquette : le point d'échantillonnage le plus proche du barycentre (toujours dans l'emprise).
    const mLat = pts.reduce((s, q) => s + q[0], 0) / pts.length;
    const mLng = pts.reduce((s, q) => s + q[1], 0) / pts.length;
    const label = pts.reduce((best, q) => (distanceM(q[0], q[1], mLat, mLng) < distanceM(best[0], best[1], mLat, mLng) ? q : best));
    return {
      id: p.id,
      name: p.name,
      ...(p.category ? { category: p.category } : {}),
      ...(p.address ? { address: p.address } : {}),
      lat: r6(label[0]),
      lng: r6(label[1]),
      area: Math.round(polygonsArea(p.polygons)),
      polygons: p.polygons.map((poly) => poly.map((r) => simplifyRing(r).map(([a, b]) => [r6(a), r6(b)] as [number, number]))),
      n: pts.length,
      hq: bytesToBase64(parkQuantiles(bytes)),
      ...(p.fresh && Object.keys(p.fresh.hours).length ? { hours: p.fresh.hours } : p.open24 ? { hours: { open24: true } } : {}),
      ...(p.fresh?.vegHigh != null ? { vegHigh: p.fresh.vegHigh } : {}),
    };
  });
  log(`${parkPoints} points de parcs en ${((Date.now() - s2) / 1000).toFixed(1)} s`);
  const parksFile: ParksFile = {
    version: PARKS_VERSION,
    generatedAt: venuesFile.generatedAt,
    horizon: venuesFile.horizon,
    quantiles: PARK_QUANTILES,
    gridM: PARK_GRID_M,
    parks: datasetParks,
    stats: { parks: datasetParks.length, points: parkPoints, withHours: datasetParks.filter((p) => p.hours).length },
  };
  await writeFile(join(OUT, "parks.json"), JSON.stringify(parksFile));
  log(`terminé : ${OUT}/parks.json`);
}

/** Bancs en double (nœud et voie OSM pour le même banc) : un seul par carré de ~1 m. */
function dedupe(pts: { lat: number; lng: number }[]) {
  const seen = new Set<string>();
  return pts.filter((p) => {
    const k = `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

interface ParkEntry {
  id: string;
  name: string;
  category?: string;
  address?: string;
  polygons: Polygon[];
  box: BBox;
  open24?: boolean;
  fresh?: FreshSpace;
}

function boxOf(polys: Polygon[]): BBox {
  const b = { south: Infinity, west: Infinity, north: -Infinity, east: -Infinity };
  for (const poly of polys)
    for (const [la, ln] of poly[0]) {
      b.south = Math.min(b.south, la);
      b.north = Math.max(b.north, la);
      b.west = Math.min(b.west, ln);
      b.east = Math.max(b.east, ln);
    }
  return b;
}

/**
 * Parcs : emprises municipales (espaces_verts) enrichies par les îlots de fraîcheur (horaires, végétation haute),
 * rattachés par identifiant commun, sinon par recouvrement ; plus les grands jardins d'État des îlots.
 */
async function buildParkList(inBox: (field: string) => string): Promise<ParkEntry[]> {
  const green = parseGreenSpaces(
    await retry("Espaces verts", () =>
      openData(
        "espaces_verts",
        "nsq_espace_vert,nom_ev,type_ev,categorie,adresse_numero,adresse_typevoie,adresse_libellevoie,ouvert_ferme,geom",
        `type_ev = "Promenades ouvertes" and ${inBox("geom_x_y")}`,
      ),
    ),
  );
  const fresh = parseFreshSpaces(await retry("Îlots de fraîcheur", () => openData("ilots-de-fraicheur-espaces-verts-frais", "*", inBox("geo_point_2d"))));
  const byNsq = new Map(fresh.filter((f) => f.nsq).map((f) => [f.nsq!, f]));
  const parks: ParkEntry[] = green.map((g) => ({ id: `ev${g.nsq}`, ...g, box: boxOf(g.polygons), fresh: byNsq.get(g.nsq) }));
  // Le jeu municipal écrit les noms en capitales sans accents : on préfère celui des îlots quand il est mieux écrit.
  for (const p of parks) if (p.fresh?.name && /[a-zé]/.test(p.fresh.name)) p.name = p.fresh.name;
  const usedFresh = new Set(parks.filter((p) => p.fresh).map((p) => p.fresh!.id));

  // Îlots sans identifiant commun : rattachés au parc qui contient la majorité de leurs points.
  let byOverlap = 0;
  for (const f of fresh) {
    if (usedFresh.has(f.id) || !f.polygons || (f.nsq && parks.some((p) => p.id === `ev${f.nsq}`))) continue;
    if (f.type && STATE_GARDEN_TYPES.has(f.type)) continue;
    const pts = samplePolygons(f.polygons, 10, 5, 50);
    let best: ParkEntry | undefined, bestN = 0;
    for (const p of parks) {
      if (p.fresh) continue;
      const [lat0, lng0] = p.polygons[0][0][0];
      const proj = p.polygons.map((poly) => poly.map((r) => r.map(([a, b]) => project(a, b, lat0, lng0))));
      const n = pts.filter(([a, b]) => {
        const q = project(a, b, lat0, lng0);
        return proj.some((poly) => pointInPolygon(q, poly[0]) && !poly.slice(1).some((h) => pointInPolygon(q, h)));
      }).length;
      if (n > bestN) {
        best = p;
        bestN = n;
      }
    }
    if (best && bestN >= pts.length / 2) {
      best.fresh = f;
      usedFresh.add(f.id);
      byOverlap++;
    }
  }

  // Grands jardins hors du jeu municipal (Luxembourg, Tuileries, Jardin des Plantes…), un seul par nom.
  let state = 0;
  const byName = new Map<string, ParkEntry>();
  for (const f of fresh) {
    if (!f.type || !STATE_GARDEN_TYPES.has(f.type) || !f.polygons || !f.name || usedFresh.has(f.id)) continue;
    const key = f.name.toLowerCase();
    const same = byName.get(key);
    if (same) {
      same.polygons = [...same.polygons, ...f.polygons];
      same.box = boxOf(same.polygons);
      continue;
    }
    const name = /[a-zé]/.test(f.name) ? f.name : titleCase(f.name);
    const e: ParkEntry = { id: `il${f.id}`, name, category: f.type, address: f.address, polygons: f.polygons, box: boxOf(f.polygons), fresh: f };
    byName.set(key, e);
    parks.push(e);
    state++;
  }
  log(`espaces verts : ${green.length} retenus, ${parks.filter((p) => p.fresh).length - state} enrichis (${byOverlap} par recouvrement), ${state} grands jardins ajoutés`);
  return parks;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
