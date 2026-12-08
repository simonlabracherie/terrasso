import type { Terrace, Venue } from "./types";

import type { HorizonSpec } from "./horizon";

/**
 * Format des données précalculées par le serveur (scripts/build-paris.ts), valable pour n'importe quel jour :
 *
 *   data/paris/venues.json  lieux avec terrasse, infos OSM, rectangles de terrasses et profils d'horizon
 *
 * Profil d'horizon (champ hz) : pour chaque point de terrasse, HORIZON.bins octets = angle d'obstruction × 2
 * par direction ; les points se suivent (k × bins octets, base64). Le soleil se calcule dans le navigateur.
 */

export const DATASET_VERSION = 2;

export interface DatasetTerrace extends Omit<Terrace, "id" | "lat" | "lng"> {
  ring: [number, number][]; // 4 coins [lat, lng]
}

export interface DatasetVenue extends Venue {
  terraces: DatasetTerrace[];
  hz: string;
}

export interface VenuesFile {
  version: number;
  generatedAt: string;
  bounds: { south: number; west: number; north: number; east: number };
  horizon: HorizonSpec & { eyeHeight: number; maxDistance: number };
  stats: Record<string, number>;
  venues: DatasetVenue[];
}

/* ---------- encodage des journées ---------- */

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const bytesToBase64 = toBase64;
export const base64ToBytes = fromBase64;

/** Points d'échantillonnage le long de l'axe d'une terrasse, à partir de son rectangle (cf. ShadowEngine.terraceShape). */
export function samplesFromRing(ring: [number, number][]): [number, number][] {
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(ring[0], ring[3]);
  const m1 = mid(ring[1], ring[2]);
  return [-0.6, 0, 0.6].map((f) => {
    const k = (f + 1) / 2;
    return [m0[0] + (m1[0] - m0[0]) * k, m0[1] + (m1[1] - m0[1]) * k] as [number, number];
  });
}

/** Date locale (heure du navigateur ou TZ du serveur) au format AAAA-MM-JJ. */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
