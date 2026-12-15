import type { Building, Kind, Venue } from "./types";

const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

const KINDS: Kind[] = ["bar", "pub", "restaurant", "cafe", "biergarten", "fast_food"];

/** Hauteur par défaut d'un bâtiment sans tag (m). ~6 niveaux haussmanniens à Paris. */
export const DEFAULT_BUILDING_HEIGHT = 18;
const LEVEL_HEIGHT = 3.2;

export function expandBBox(b: BBox, meters: number): BBox {
  const dLat = meters / 110_540;
  const dLng = meters / (111_320 * Math.cos((((b.south + b.north) / 2) * Math.PI) / 180));
  return { south: b.south - dLat, west: b.west - dLng, north: b.north + dLat, east: b.east + dLng };
}

const bboxStr = (b: BBox) => `${b.south},${b.west},${b.north},${b.east}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Interroge les serveurs Overpass l'un après l'autre. Lit d'abord le texte brut : un serveur saturé
 * renvoie souvent une page HTML ou XML, que res.json() transforme en erreur illisible
 * (Safari : « The string did not match the expected pattern »).
 */
async function runQuery(query: string, signal?: AbortSignal, headers?: Record<string, string>): Promise<any> {
  const errors: string[] = [];
  for (const url of ENDPOINTS) {
    const host = new URL(url).host;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, { method: "POST", body: new URLSearchParams({ data: query }), signal, headers });
        const text = await res.text();
        if (res.status === 429 || res.status === 504) {
          errors.push(`${host} ${res.status === 429 ? "trop de requêtes" : "délai dépassé"}`);
          if (attempt === 0) {
            await sleep(2500);
            continue;
          }
          break;
        }
        if (!res.ok) {
          errors.push(`${host} HTTP ${res.status}`);
          break;
        }
        let json: any;
        try {
          json = JSON.parse(text);
        } catch {
          errors.push(`${host} réponse non JSON`);
          break;
        }
        if (typeof json.remark === "string" && /runtime error|timed out|out of memory/i.test(json.remark)) {
          errors.push(`${host} ${json.remark.slice(0, 80)}`);
          break;
        }
        return json;
      } catch (e) {
        if ((e as Error).name === "AbortError") throw e;
        errors.push(`${host} injoignable`);
        break;
      }
    }
  }
  throw new Error(errors.join(" ; "));
}

export function parseHeight(tags: Record<string, string> | undefined, fallback = DEFAULT_BUILDING_HEIGHT) {
  if (!tags) return { height: fallback, source: "default" as const };
  const raw = tags.height ?? tags["building:height"];
  if (raw) {
    const m = String(raw).replace(",", ".").match(/-?\d+(\.\d+)?/);
    if (m) {
      let h = parseFloat(m[0]);
      if (/ft|'/.test(raw)) h *= 0.3048;
      if (h > 0 && h < 400) return { height: h, source: "height" as const };
    }
  }
  const lv = tags["building:levels"];
  if (lv) {
    const n = parseFloat(String(lv).replace(",", "."));
    const roof = parseFloat(tags["roof:levels"] ?? "0") || 0;
    if (n > 0 && n < 120) return { height: (n + roof * 0.5) * LEVEL_HEIGHT + 1, source: "levels" as const };
  }
  return { height: fallback, source: "default" as const };
}

function toVenue(el: any): Venue | null {
  const t = el.tags ?? {};
  if (!t.name || !KINDS.includes(t.amenity)) return null;
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (lat == null || lng == null) return null;
  const os = t.outdoor_seating;
  const addr = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
  return {
    id: `${el.type}/${el.id}`,
    name: t.name,
    kind: t.amenity,
    lat,
    lng,
    outdoorSeating: os === "yes" ? true : os === "no" ? false : null,
    cuisine: t.cuisine,
    website: t.website ?? t["contact:website"],
    openingHours: t.opening_hours,
    address: addr || undefined,
  };
}

export async function fetchVenues(
  b: BBox,
  signal?: AbortSignal,
  opts: { timeoutSec?: number; headers?: Record<string, string> } = {},
): Promise<Venue[]> {
  const q = `[out:json][timeout:${opts.timeoutSec ?? 25}];
nwr["amenity"~"^(${KINDS.join("|")})$"]["name"](${bboxStr(b)});
out center tags;`;
  const json = await runQuery(q, signal, opts.headers);
  return (json.elements ?? []).map(toVenue).filter(Boolean) as Venue[];
}

/** Bancs OSM (amenity=bench). Réservé au précalcul serveur : jamais d'appel Overpass depuis l'app. */
export async function fetchBenches(
  b: BBox,
  opts: { timeoutSec?: number; headers?: Record<string, string> } = {},
): Promise<any[]> {
  const q = `[out:json][timeout:${opts.timeoutSec ?? 60}];
nwr["amenity"="bench"](${bboxStr(b)});
out center;`;
  const json = await runQuery(q, undefined, opts.headers);
  return json.elements ?? [];
}

export async function fetchBuildings(
  b: BBox,
  signal?: AbortSignal,
  defaultHeight = DEFAULT_BUILDING_HEIGHT,
): Promise<Building[]> {
  const q = `[out:json][timeout:60];
(
  way["building"](${bboxStr(b)});
  relation["building"]["type"="multipolygon"](${bboxStr(b)});
);
out geom tags;`;
  const json = await runQuery(q, signal);
  const out: Building[] = [];
  for (const el of json.elements ?? []) {
    const { height, source } = parseHeight(el.tags, defaultHeight);
    if (el.type === "way" && el.geometry) {
      out.push({ id: `way/${el.id}`, ring: el.geometry.map((g: any) => [g.lat, g.lon]), height, heightSource: source });
    } else if (el.type === "relation" && el.members) {
      // Approximation : chaque membre "outer" devient un bâtiment à part entière.
      el.members
        .filter((m: any) => m.role === "outer" && m.geometry)
        .forEach((m: any, i: number) =>
          out.push({
            id: `relation/${el.id}#${i}`,
            ring: m.geometry.map((g: any) => [g.lat, g.lon]),
            height,
            heightSource: source,
          }),
        );
    }
  }
  return out;
}

export const KIND_LABEL: Record<Kind, string> = {
  bar: "Bar",
  pub: "Pub",
  restaurant: "Restaurant",
  cafe: "Café",
  biergarten: "Biergarten",
  fast_food: "Rapide",
  other: "Autre",
};
