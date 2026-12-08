import type { Terrace, Venue } from "./types";
import type { BBox } from "./overpass";
import { distanceM, normalizeName, normalizedSimilarity } from "./geo";

/**
 * Terrasses autorisées par la Ville de Paris (open data, licence ODbL).
 * Jeu « terrasses-autorisations » : un point par autorisation, enseigne, typologie, longueur × largeur.
 * API Opendatasoft v2.1, CORS ouvert, sans clé.
 */
const API = "https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/terrasses-autorisations/exports/json";

export const PARIS_BOUNDS: BBox = { south: 48.8156, west: 2.2242, north: 48.9022, east: 2.4699 };

export function intersectsParis(b: BBox) {
  const p = PARIS_BOUNDS;
  return b.south < p.north && b.north > p.south && b.west < p.east && b.east > p.west;
}

/** Garde les terrasses (ouvertes, estivales, contre-terrasses, fermées), écarte étalages et commerces accessoires. */
export function isTerraceType(typ: string) {
  const t = typ.toUpperCase();
  return t.includes("TERRASSE") && !t.includes("ETALAGE") && !t.includes("ÉTALAGE");
}

function toNum(x: unknown): number | null {
  const n = typeof x === "number" ? x : parseFloat(String(x ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** geo_point_2d peut arriver en {lon, lat} (API v2.1) ou [lat, lon] (anciennes versions). */
function readPoint(g: any): { lat: number; lng: number } | null {
  if (!g) return null;
  if (typeof g.lat === "number" && typeof g.lon === "number") return { lat: g.lat, lng: g.lon };
  if (Array.isArray(g) && g.length === 2) return { lat: Number(g[0]), lng: Number(g[1]) };
  return null;
}

export function parseRecords(records: any[]): Terrace[] {
  const out: Terrace[] = [];
  records.forEach((r, i) => {
    const typ = String(r.typologie ?? "");
    if (!isTerraceType(typ)) return;
    const pt = readPoint(r.geo_point_2d);
    if (!pt) return;
    const len = toNum(r.longueur);
    const wid = toNum(r.largeur);
    out.push({
      id: `paris-${pt.lat.toFixed(6)}-${pt.lng.toFixed(6)}-${i}`,
      name: r.nom_enseigne ? String(r.nom_enseigne) : undefined,
      typ,
      length: Math.min(len ?? 4, 60),
      width: Math.min(wid ?? 1.5, 15),
      lat: pt.lat,
      lng: pt.lng,
      address: r.adresse ? String(r.adresse) : undefined,
      period: r.periode_installation ? String(r.periode_installation) : undefined,
      closed: /FERM/i.test(typ),
      seasonal: /ESTIVAL/i.test(typ),
    });
  });
  return out;
}

export async function fetchParisTerraces(b: BBox, signal?: AbortSignal): Promise<Terrace[]> {
  if (!intersectsParis(b)) return [];
  const where = `in_bbox(geo_point_2d, ${b.south}, ${b.west}, ${b.north}, ${b.east})`;
  const select = "nom_enseigne,typologie,longueur,largeur,adresse,periode_installation,geo_point_2d";
  const url = `${API}?select=${encodeURIComponent(select)}&where=${encodeURIComponent(where)}`;
  const res = await fetch(url, { signal });
  const text = await res.text();
  if (!res.ok) throw new Error(`Open data Paris HTTP ${res.status}`);
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("Open data Paris : réponse non JSON");
  }
  return parseRecords(Array.isArray(json) ? json : json.results ?? []);
}

/**
 * Rattache chaque terrasse à un établissement OSM : nom d'enseigne compatible à moins de 60 m,
 * ou, sans nom exploitable, établissement le plus proche à moins de 15 m.
 */
export function matchTerraces(terraces: Terrace[], venues: Venue[]): Map<string, Terrace[]> {
  const norm = venues.map((v) => ({ v, n: normalizeName(v.name) }));
  const out = new Map<string, Terrace[]>();
  for (const t of terraces) {
    const nt = t.name ? normalizeName(t.name) : "";
    let best: Venue | null = null;
    let bestScore = -Infinity;
    for (const { v, n } of norm) {
      if (Math.abs(v.lat - t.lat) > 0.0006 || Math.abs(v.lng - t.lng) > 0.0009) continue;
      const d = distanceM(t.lat, t.lng, v.lat, v.lng);
      if (d > 60) continue;
      const sim = nt ? normalizedSimilarity(nt, n) : 0;
      if (sim < 0.5 && d > 15) continue;
      const score = sim * 2 - d / 25;
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    if (best) {
      const arr = out.get(best.id);
      if (arr) arr.push(t);
      else out.set(best.id, [t]);
    }
  }
  return out;
}
