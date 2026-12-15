import { HORIZON, type HorizonSpec, type SunSteps } from "./horizon";
import type { Timeline } from "./sun";
import { pointInPolygon, project, unproject, type XY } from "./geo";

/**
 * Parcs et jardins publics, précalculés par le serveur (scripts/build-paris.ts) dans data/paris/parks.json.
 *
 * Emprises : jeu « espaces_verts » de la Ville (type « Promenades ouvertes »), complété par les grands jardins
 * d'État et d'institutions (Luxembourg, Tuileries, Jardin des Plantes…) du jeu « ilots-de-fraicheur-espaces-verts-frais »,
 * qui fournit aussi les horaires et l'indice de végétation haute. Les arbres ne sont pas modélisés :
 * seules les ombres des bâtiments comptent.
 *
 * Soleil : l'emprise est échantillonnée sur une grille de 15 m (5 à 400 points), un profil d'horizon par point,
 * puis chaque direction est résumée par 9 quantiles (10 %, …, 90 %) de l'angle d'horizon.
 * Champ hq (base64) : 9 × HORIZON.bins octets, quantile par quantile (q10 sur toutes les directions, puis q20…).
 * Part au soleil = part des points dont l'horizon dans la direction du soleil est sous la hauteur du soleil,
 * lue sur la fonction de répartition interpolée entre les quantiles.
 */
export const PARKS_VERSION = 1;
export const PARK_QUANTILES = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
export const PARK_GRID_M = 15;
export const PARK_MIN_POINTS = 5;
export const PARK_MAX_POINTS = 400;

/** Polygone : anneau extérieur puis trous, en [lat, lng]. Une emprise = un ou plusieurs polygones. */
export type Ring = [number, number][];
export type Polygon = Ring[];

export interface ParkHours {
  /** Ouvert 24 h/24. */
  open24?: boolean;
  /** Horaires bruts du lundi au dimanche, ex. « 08h00 - 17h45 » ; null si non communiqués. */
  week?: (string | null)[];
  /** Période de validité, ex. « du 25/10/26 au 28/02/27 ». */
  period?: string;
}

export interface DatasetPark {
  id: string;
  name: string;
  /** Catégorie Ville, ex. Square, Jardin, Parc. */
  category?: string;
  address?: string;
  lat: number;
  lng: number;
  /** Surface en m². */
  area: number;
  polygons: Polygon[];
  /** Nombre de points d'échantillonnage. */
  n: number;
  hq: string;
  hours?: ParkHours;
  /** Indice de végétation haute (> 8 m), tel que publié par la Ville (0 à 1). */
  vegHigh?: number;
}

export interface ParksFile {
  version: number;
  generatedAt: string;
  horizon: HorizonSpec & { eyeHeight: number; maxDistance: number };
  quantiles: number[];
  gridM: number;
  parks: DatasetPark[];
  stats: Record<string, number>;
}

/* ---------- géométrie ---------- */

function projectRing(r: Ring, lat0: number, lng0: number): XY[] {
  return r.map(([la, ln]) => project(la, ln, lat0, lng0));
}

function ringArea(p: XY[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j].x + p[i].x) * (p[j].y - p[i].y);
  return Math.abs(a) / 2;
}

/** Surface (m²) d'une emprise, trous déduits. */
export function polygonsArea(polys: Polygon[]): number {
  const [lat0, lng0] = polys[0][0][0];
  let s = 0;
  for (const poly of polys) poly.forEach((r, i) => (s += (i === 0 ? 1 : -1) * ringArea(projectRing(r, lat0, lng0))));
  return Math.max(0, s);
}

/**
 * Points d'échantillonnage : grille de `spacing` m alignée sur l'emprise. Moins de `min` points (petit square) :
 * on resserre la grille ; plus de `max` : sous-échantillonnage uniforme (un point sur n/max, dans l'ordre de la grille).
 */
export function samplePolygons(
  polys: Polygon[],
  spacing = PARK_GRID_M,
  min = PARK_MIN_POINTS,
  max = PARK_MAX_POINTS,
): [number, number][] {
  const [lat0, lng0] = polys[0][0][0];
  const proj = polys.map((p) => p.map((r) => projectRing(r, lat0, lng0)));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of proj)
    for (const q of p[0]) {
      minX = Math.min(minX, q.x);
      minY = Math.min(minY, q.y);
      maxX = Math.max(maxX, q.x);
      maxY = Math.max(maxY, q.y);
    }
  const inside = (pt: XY) => proj.some((p) => pointInPolygon(pt, p[0]) && !p.slice(1).some((h) => pointInPolygon(pt, h)));

  let pts: XY[] = [];
  for (let s = spacing; s >= 0.5; s /= 2) {
    pts = [];
    // Grille centrée sur la boîte englobante, pour un échantillonnage symétrique.
    const x0 = minX + (((maxX - minX) % s) + s) / 2 - s / 2;
    const y0 = minY + (((maxY - minY) % s) + s) / 2 - s / 2;
    for (let y = y0; y <= maxY; y += s) for (let x = x0; x <= maxX; x += s) if (inside({ x, y })) pts.push({ x, y });
    if (pts.length >= min) break;
  }
  if (pts.length === 0) {
    // Emprise dégénérée : centre de la boîte englobante.
    pts = [{ x: (minX + maxX) / 2, y: (minY + maxY) / 2 }];
  }
  if (pts.length > max) {
    const stride = pts.length / max;
    pts = Array.from({ length: max }, (_, i) => pts[Math.floor(i * stride + stride / 2)]);
  }
  return pts.map((p) => unproject(p, lat0, lng0));
}

/** Douglas-Peucker en mètres, pour alléger les emprises (tolérance 1 m par défaut). */
export function simplifyRing(r: Ring, tolM = 1): Ring {
  if (r.length <= 4) return r;
  const [lat0, lng0] = r[0];
  const p = projectRing(r, lat0, lng0);
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = p[a].x, ay = p[a].y;
    const dx = p[b].x - ax, dy = p[b].y - ay;
    const L = Math.hypot(dx, dy);
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = L < 1e-9 ? Math.hypot(p[i].x - ax, p[i].y - ay) : Math.abs(dy * (p[i].x - ax) - dx * (p[i].y - ay)) / L;
      if (d > best) {
        best = d;
        bi = i;
      }
    }
    if (best > tolM) {
      keep[bi] = 1;
      stack.push([a, bi], [bi, b]);
    }
  }
  const out = r.filter((_, i) => keep[i]);
  return out.length >= 4 ? out : r;
}

/* ---------- quantiles et part au soleil ---------- */

/** Quantile (interpolation linéaire, type 7) d'un tableau trié. */
function quantileSorted(s: number[], q: number): number {
  const h = (s.length - 1) * q;
  const i = Math.floor(h);
  return i + 1 < s.length ? s[i] + (s[i + 1] - s[i]) * (h - i) : s[i];
}

/** Résume k profils concaténés (k × bins octets) en 9 quantiles par direction (9 × bins octets). */
export function parkQuantiles(profiles: Uint8Array, spec: HorizonSpec = HORIZON): Uint8Array {
  const k = Math.max(1, Math.floor(profiles.length / spec.bins));
  const out = new Uint8Array(PARK_QUANTILES.length * spec.bins);
  const col = new Array<number>(k);
  for (let b = 0; b < spec.bins; b++) {
    for (let s = 0; s < k; s++) col[s] = profiles[s * spec.bins + b];
    col.sort((x, y) => x - y);
    PARK_QUANTILES.forEach((q, qi) => (out[qi * spec.bins + b] = Math.round(quantileSorted(col, q))));
  }
  return out;
}

/**
 * Part des points dont l'horizon est sous `alt2` (hauteur du soleil × 2, même unité que les octets), pour une direction.
 * Fonction de répartition linéaire par morceaux entre (q10, 0,1) … (q90, 0,9), prolongée jusqu'à 0 et 1
 * par la pente des quantiles extrêmes. Les ex aequo (beaucoup de 0 en terrain dégagé) donnent un palier.
 */
export function shareFromQuantiles(hq: Uint8Array, bin: number, alt2: number, spec: HorizonSpec = HORIZON): number {
  const nq = PARK_QUANTILES.length;
  const q = (i: number) => hq[i * spec.bins + bin];
  const lo = Math.max(0, q(0) - (q(1) - q(0)));
  const hi = q(nq - 1) + Math.max(1, q(nq - 1) - q(nq - 2));
  const xs = [lo];
  const ys = [0];
  for (let i = 0; i < nq; i++) {
    xs.push(q(i));
    ys.push(PARK_QUANTILES[i]);
  }
  xs.push(hi);
  ys.push(1);
  if (alt2 <= xs[0]) return 0;
  if (alt2 > xs[xs.length - 1]) return 1;
  let j = 0;
  for (let i = 0; i < xs.length; i++) if (xs[i] < alt2) j = i;
  const x0 = xs[j], x1 = xs[j + 1];
  return ys[j] + ((ys[j + 1] - ys[j]) * (alt2 - x0)) / (x1 - x0);
}

/** Part du parc au soleil pour une position du soleil (degrés), interpolée entre les deux directions voisines. */
export function parkShareAt(hq: Uint8Array, azDeg: number, altDeg: number, spec: HorizonSpec = HORIZON): number {
  if (altDeg <= 0) return 0;
  const x = Math.max(0, Math.min(spec.bins - 1, (azDeg - spec.azStartDeg) / spec.azStepDeg));
  const i = Math.min(spec.bins - 2, Math.floor(x));
  const f = x - i;
  const a2 = altDeg * 2;
  return shareFromQuantiles(hq, i, a2, spec) * (1 - f) + shareFromQuantiles(hq, i + 1, a2, spec) * f;
}

/** Journée d'un parc : part au soleil par pas de 10 min ; « au soleil » si au moins la moitié l'est. */
export function parkTimeline(hq: Uint8Array, steps: SunSteps, spec: HorizonSpec = HORIZON): Timeline {
  const n = steps.alt.length;
  const states = new Uint8Array(n);
  const shares = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (steps.alt[i] <= 0) continue;
    const s = parkShareAt(hq, steps.az[i], steps.alt[i], spec);
    shares[i] = s;
    states[i] = s >= 0.5 ? 2 : 1;
  }
  return { t0: steps.t0, stepMs: steps.stepMs, states, shares };
}

/* ---------- horaires ---------- */

/** « 08h00 - 12h00 / 14h00 - 17h30 », « 00:00 - 23:59 », « 14h-19h00 » → minutes [début, fin] ; « - » = fermé ; vide = inconnu. */
export function parseDayHours(s: string | null | undefined): [number, number][] | null {
  if (s == null) return null;
  const t = s.trim();
  if (!t || t === "null") return null;
  if (/^[-–]$/.test(t) || /ferm/i.test(t)) return [];
  const out: [number, number][] = [];
  for (const part of t.split("/")) {
    const m = part.match(/(\d{1,2})\s*[h:]\s*(\d{2})?\s*[-–à]\s*(\d{1,2})\s*[h:]\s*(\d{2})?/i);
    if (!m) continue;
    const a = Number(m[1]) * 60 + Number(m[2] ?? 0);
    let b = Number(m[3]) * 60 + Number(m[4] ?? 0);
    if (b === 23 * 60 + 59) b = 24 * 60;
    if (b <= a) b += 24 * 60; // ouverture après minuit
    out.push([a, b]);
  }
  return out.length ? out : null;
}

/** « du 25/10/26 au 28/02/27 », « Du 01/05/2020 au 31/08/2020 », « à partir du 07/06/22 » → bornes (fin incluse). */
export function parsePeriod(s: string | undefined): { from?: Date; to?: Date } | null {
  if (!s) return null;
  const dates = [...s.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/g)].map(([, d, m, y]) => {
    const yy = Number(y) < 100 ? 2000 + Number(y) : Number(y);
    return new Date(yy, Number(m) - 1, Number(d));
  });
  if (dates.length === 0) return null;
  if (/partir/i.test(s) || dates.length === 1) return { from: dates[0] };
  const to = new Date(dates[1]);
  to.setHours(23, 59, 59, 999);
  return { from: dates[0], to };
}

/** Les horaires publiés valent-ils pour la date d ? (vrai si aucune période n'est indiquée) */
export function hoursApply(h: ParkHours | undefined, d: Date): boolean {
  const p = parsePeriod(h?.period);
  if (!p) return true;
  return (!p.from || d >= p.from) && (!p.to || d <= p.to);
}

/**
 * Ouvert à l'instant d ? null si les horaires ne sont pas connus ou ne valent pas pour cette date
 * (la Ville ne publie que ceux de la période en cours). Semaine du lundi (0) au dimanche (6).
 */
export function isOpenAt(h: ParkHours | undefined, d: Date): boolean | null {
  if (!h) return null;
  if (h.open24 && !h.week) return true;
  if (!h.week) return null;
  if (!hoursApply(h, d)) return null;
  const day = (d.getDay() + 6) % 7;
  const min = d.getHours() * 60 + d.getMinutes();
  const today = parseDayHours(h.week[day]);
  const yesterday = parseDayHours(h.week[(day + 6) % 7]);
  if (today == null) return null;
  if (today.some(([a, b]) => min >= a && min < b)) return true;
  // Plage de la veille qui déborde après minuit
  return !!yesterday?.some(([, b]) => b > 24 * 60 && min < b - 24 * 60);
}

/** Libellé court des horaires d'un jour, ex. « 8 h - 17 h 45 ». */
export function fmtDayHours(s: string | null | undefined): string {
  const r = parseDayHours(s);
  if (r == null) return "non communiqués";
  if (r.length === 0) return "fermé";
  const f = (m: number) => {
    const h = Math.floor(m / 60) % 24;
    const mm = m % 60;
    return mm ? `${h} h ${String(mm).padStart(2, "0")}` : `${h} h`;
  };
  if (r.length === 1 && r[0][0] === 0 && r[0][1] >= 24 * 60) return "24 h/24";
  return r.map(([a, b]) => `${f(a)} - ${f(b)}`).join(", ");
}

/* ---------- lecture des sources (script serveur) ---------- */

/** geo_shape Opendatasoft : Feature ou géométrie nue, Polygon ou MultiPolygon, en [lon, lat]. */
export function readPolygons(g: any): Polygon[] | null {
  const geom = g?.type === "Feature" ? g.geometry : g;
  if (!geom?.coordinates) return null;
  const flip = (r: number[][]): Ring => r.map(([lng, lat]) => [lat, lng] as [number, number]);
  const polys: Polygon[] =
    geom.type === "Polygon"
      ? [geom.coordinates.map(flip)]
      : geom.type === "MultiPolygon"
        ? geom.coordinates.map((p: number[][][]) => p.map(flip))
        : [];
  const ok = polys.filter((p) => p[0]?.length >= 4);
  return ok.length ? ok : null;
}

const clean = (x: unknown) => (x == null || x === "null" || String(x).trim() === "" ? undefined : String(x).trim());

/** Catégories de « Promenades ouvertes » écartées : pas des lieux où l'on s'installe. */
const EXCLUDED_CATEGORY = /talus|mur|jardini[eè]re|cimeti|bois|plate-bande|d[ée]coration|terre-plein|cr[eè]che/i;
const EXCLUDED_NAME = /p[ée]riph[ée]rique|talus|cr[eè]che|cimeti|bois de (boulogne|vincennes)/i;

export interface GreenSpace {
  nsq: string;
  name: string;
  category?: string;
  address?: string;
  polygons: Polygon[];
  open24?: boolean;
}

/** Jeu « espaces_verts » : garde parcs, squares, jardins et promenades ouverts au public. */
export function parseGreenSpaces(records: any[]): GreenSpace[] {
  const out: GreenSpace[] = [];
  for (const r of records) {
    if (r.type_ev !== "Promenades ouvertes") continue;
    const category = clean(r.categorie);
    const name = clean(r.nom_ev);
    if (!name || (category && EXCLUDED_CATEGORY.test(category)) || EXCLUDED_NAME.test(name)) continue;
    const polygons = readPolygons(r.geom);
    if (!polygons) continue;
    const addr = [clean(r.adresse_numero), clean(r.adresse_typevoie), clean(r.adresse_libellevoie)].filter(Boolean).join(" ");
    const oc = clean(r.ouvert_ferme)?.toLowerCase();
    out.push({
      nsq: String(r.nsq_espace_vert),
      name: titleCase(name),
      category,
      address: addr ? titleCase(addr) : undefined,
      polygons,
      open24: oc === "oui" || oc === "o" ? true : undefined,
    });
  }
  return out;
}

export interface FreshSpace {
  id: string;
  nsq?: string;
  name?: string;
  type?: string;
  address?: string;
  polygons: Polygon[] | null;
  hours: ParkHours;
  vegHigh?: number;
}

const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

/** Jeu « ilots-de-fraicheur-espaces-verts-frais » : horaires, végétation haute et emprises des jardins d'État. */
export function parseFreshSpaces(records: any[]): FreshSpace[] {
  return records.map((r) => {
    const week = DAYS.map((d) => clean(r[`horaires_${d}`]) ?? null);
    const veg = Number(r.indice_veget_sup8m_2024 ?? r.p_vegetation_h);
    return {
      id: String(r.identifiant),
      nsq: clean(r.nsq_espace_vert),
      name: clean(r.nom),
      type: clean(r.type),
      address: clean(r.adresse),
      polygons: readPolygons(r.geo_shape),
      hours: {
        ...(clean(r.ouvert_24h)?.toLowerCase() === "oui" ? { open24: true } : {}),
        ...(week.some(Boolean) ? { week } : {}),
        ...(clean(r.horaires_periode) ? { period: clean(r.horaires_periode) } : {}),
      },
      ...(r.indice_veget_sup8m_2024 != null || r.p_vegetation_h != null ? (Number.isFinite(veg) ? { vegHigh: veg } : {}) : {}),
    };
  });
}

/** Grands jardins absents du jeu municipal, repris des îlots de fraîcheur. */
export const STATE_GARDEN_TYPES = new Set(["Jardins d'Etat", "Jardins grandes institutions"]);

/** Chiffres romains (Jean-Paul II, Louis XIV) : restent en capitales. */
const ROMAN = /^(?=[ivx]{2,})(x{0,3})(ix|iv|v?i{0,3})$/;
const SMALL = new Set(["de", "du", "des", "la", "le", "les", "et", "à", "aux", "sur", "en", "l", "d"]);

/** « JARDIN DE LA PLACE D'ITALIE » → « Jardin de la Place d'Italie ». */
export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/'\s+/g, "'")
    .split(/(\s+|-|')/)
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : ROMAN.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join("");
}
