import type { Terrace, Venue } from "./types";
import type { Timeline } from "./sun";

/**
 * Format des données précalculées par le serveur nocturne (scripts/build-paris.ts).
 *
 *   data/paris/venues.json        lieux avec terrasse, infos OSM complètes, rectangles de terrasses
 *   data/paris/sun-AAAA-MM-JJ.json journée de soleil de chaque lieu, un octet par pas de 10 min
 *
 * Octet = état (bits 0-1 : 0 nuit, 1 ombre, 2 soleil) | part de terrasse au soleil × 63 (bits 2-7).
 */

export const DATASET_VERSION = 1;

export interface DatasetTerrace extends Omit<Terrace, "id" | "lat" | "lng"> {
  ring: [number, number][]; // 4 coins [lat, lng]
}

export interface DatasetVenue extends Venue {
  terraces: DatasetTerrace[];
}

export interface VenuesFile {
  version: number;
  generatedAt: string;
  bounds: { south: number; west: number; north: number; east: number };
  days: string[]; // jours précalculés (AAAA-MM-JJ, heure de Paris)
  stats: Record<string, number>;
  venues: DatasetVenue[];
}

export interface SunFile {
  version: number;
  day: string;
  stepMin: number;
  /** id → [t0 en ms, octets en base64] */
  venues: Record<string, [number, string]>;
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

export function encodeTimeline(tl: Timeline): [number, string] {
  const bytes = new Uint8Array(tl.states.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (tl.states[i] & 3) | (Math.round(tl.shares[i] * 63) << 2);
  return [tl.t0, toBase64(bytes)];
}

export function decodeTimeline([t0, b64]: [number, string], stepMin: number): Timeline {
  const bytes = fromBase64(b64);
  const states = new Uint8Array(bytes.length);
  const shares = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    states[i] = bytes[i] & 3;
    shares[i] = (bytes[i] >> 2) / 63;
  }
  return { t0, stepMs: stepMin * 60_000, states, shares };
}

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
