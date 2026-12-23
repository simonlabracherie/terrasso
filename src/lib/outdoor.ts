import { HORIZON, timelineFromHorizon, type HorizonSpec, type SunSteps } from "./horizon";
import { base64ToBytes } from "./dataset";
import { PARKS_VERSION, parkTimeline, type DatasetPark, type ParksFile } from "./parks";
import { SPOTS_VERSION, spotsFromFile, type Spot, type SpotsFile } from "./spots";
import type { Timeline } from "./sun";
import type { SunInfo } from "./types";
import type { BBox } from "./overpass";

/** Modes d'affichage : un seul à la fois sur la carte et dans la liste. */
export type Mode = "terraces" | "benches" | "parks" | "fountains" | "toilets";

export const MODE_LABEL: Record<Mode, string> = {
  terraces: "Terrasses",
  benches: "Bancs",
  parks: "Parcs",
  fountains: "Fontaines",
  toilets: "WC",
};

/* ---------- chargement à la demande ---------- */

export interface SpotsData {
  spots: Spot[];
  hz: Uint8Array;
  spec: HorizonSpec;
  generatedAt: string;
}

export interface Park extends Omit<DatasetPark, "hq"> {
  hq: Uint8Array;
  box: BBox;
}

export interface ParksData {
  parks: Park[];
  spec: HorizonSpec;
  generatedAt: string;
}

export async function loadSpots(base: string): Promise<SpotsData> {
  const r = await fetch(`${base}spots.json`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const f = (await r.json()) as SpotsFile;
  if (f.version !== SPOTS_VERSION) throw new Error("format périmé");
  return { spots: spotsFromFile(f), hz: base64ToBytes(f.hz), spec: f.horizon ?? HORIZON, generatedAt: f.generatedAt };
}

export async function loadParks(base: string): Promise<ParksData> {
  const r = await fetch(`${base}parks.json`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const f = (await r.json()) as ParksFile;
  if (f.version !== PARKS_VERSION) throw new Error("format périmé");
  const parks = f.parks.map((p) => {
    const box = { south: Infinity, west: Infinity, north: -Infinity, east: -Infinity };
    for (const poly of p.polygons)
      for (const [la, ln] of poly[0]) {
        box.south = Math.min(box.south, la);
        box.north = Math.max(box.north, la);
        box.west = Math.min(box.west, ln);
        box.east = Math.max(box.east, ln);
      }
    return { ...p, hq: base64ToBytes(p.hq), box };
  });
  return { parks, spec: f.horizon ?? HORIZON, generatedAt: f.generatedAt };
}

/* ---------- journées ---------- */

export function spotTimeline(d: SpotsData, s: Spot, steps: SunSteps): Timeline {
  const b = d.spec.bins;
  return timelineFromHorizon(d.hz.subarray(s.hzIndex * b, (s.hzIndex + 1) * b), steps, d.spec);
}

export function parkDayTimeline(d: ParksData, p: Park, steps: SunSteps): Timeline {
  return parkTimeline(p.hq, steps, d.spec);
}

/** Part au soleil à chaque heure pleine de la journée (lever → coucher), pour la fiche d'un parc. */
export function hourlyShares(tl: Timeline): { hour: number; share: number }[] {
  const out: { hour: number; share: number }[] = [];
  const n = tl.states.length;
  const start = new Date(tl.t0);
  start.setMinutes(0, 0, 0);
  for (let t = start.getTime() + 3_600_000; t <= tl.t0 + (n - 1) * tl.stepMs; t += 3_600_000) {
    const i = Math.round((t - tl.t0) / tl.stepMs);
    if (i < 0 || i >= n) continue;
    out.push({ hour: new Date(t).getHours(), share: tl.states[i] === 0 ? 0 : tl.shares[i] });
  }
  return out;
}

/* ---------- libellés, tri, filtre ---------- */

const RANK: Record<string, number> = { sun: 0, partial: 1, overcast: 2, shade: 3, night: 4 };
export const rankOf = (s: SunInfo | undefined) => (s ? RANK[s.exposure ?? s.state] ?? 5 : 5);

/** « Au soleil » : soleil ou éclaircies ; pour un parc, au moins la moitié de sa surface. */
export function isSunny(s: SunInfo | undefined, park = false): boolean {
  if (!s || !["sun", "partial"].includes(s.exposure ?? "")) return false;
  return !park || (s.sunShare ?? 0) >= 0.5;
}

/**
 * Couleur de remplissage d'un parc selon la part au soleil : indigo (ombre) → lavande → jaune → orange (soleil).
 * Le passage par le lavande et le jaune évite le brun terne d'un mélange direct indigo-orange.
 */
const RAMP: [number, number[]][] = [
  [0, [0x4b, 0x5b, 0xb0]],
  [0.35, [0x9a, 0x92, 0xd6]],
  [0.65, [0xff, 0xcf, 0x4d]],
  [1, [0xff, 0xa6, 0x00]],
];
export function parkColor(s: SunInfo | undefined): string {
  if (!s) return "#a9b8cc";
  if (s.state === "night") return "#1f2547";
  if (s.exposure === "overcast") return "#a9b8cc";
  const k = Math.max(0, Math.min(1, s.sunShare ?? 0));
  let i = 0;
  while (i < RAMP.length - 2 && k > RAMP[i + 1][0]) i++;
  const [x0, c0] = RAMP[i];
  const [x1, c1] = RAMP[i + 1];
  const f = (k - x0) / (x1 - x0);
  return `#${c0.map((c, j) => Math.round(c + (c1[j] - c) * f).toString(16).padStart(2, "0")).join("")}`;
}

export const boxesIntersect = (a: BBox, b: BBox) => a.south <= b.north && a.north >= b.south && a.west <= b.east && a.east >= b.west;
