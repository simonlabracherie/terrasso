/** Utilitaires géométriques. Projection équirectangulaire locale (erreur négligeable sous ~1 km). */

const M_PER_DEG_LAT = 110_540;
const M_PER_DEG_LNG_EQ = 111_320;

export interface XY {
  x: number;
  y: number;
}

export function project(lat: number, lng: number, lat0: number, lng0: number): XY {
  return {
    x: (lng - lng0) * M_PER_DEG_LNG_EQ * Math.cos((lat0 * Math.PI) / 180),
    y: (lat - lat0) * M_PER_DEG_LAT,
  };
}

export function unproject(p: XY, lat0: number, lng0: number): [number, number] {
  return [lat0 + p.y / M_PER_DEG_LAT, lng0 + p.x / (M_PER_DEG_LNG_EQ * Math.cos((lat0 * Math.PI) / 180))];
}

export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p = project(lat2, lng2, lat1, lng1);
  return Math.hypot(p.x, p.y);
}

export function pointInPolygon(p: XY, poly: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Intersection du rayon O + t·d (t ≥ 0, |d| = 1) avec le segment [a, b].
 * Renvoie t (distance en mètres le long du rayon) ou null.
 */
export function raySegment(d: XY, a: XY, b: XY): number | null {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const den = d.x * ey - d.y * ex;
  if (Math.abs(den) < 1e-12) return null;
  const t = (a.x * ey - a.y * ex) / den;
  const u = (a.x * d.y - a.y * d.x) / den;
  if (t >= 0 && u >= 0 && u <= 1) return t;
  return null;
}

/** Enveloppe convexe (monotone chain). */
export function convexHull(points: XY[]): XY[] {
  const pts = [...points].sort((p, q) => p.x - q.x || p.y - q.y);
  if (pts.length < 3) return pts;
  const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: XY[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: XY[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/** Index spatial par grille (cellules en degrés), suffisant pour quelques dizaines de milliers de bâtiments. */
export class GridIndex<T> {
  private cells = new Map<string, T[]>();
  constructor(private cellDeg = 0.001) {}

  private key(i: number, j: number) {
    return `${i}:${j}`;
  }

  insert(item: T, minLat: number, minLng: number, maxLat: number, maxLng: number) {
    const c = this.cellDeg;
    for (let i = Math.floor(minLat / c); i <= Math.floor(maxLat / c); i++) {
      for (let j = Math.floor(minLng / c); j <= Math.floor(maxLng / c); j++) {
        const k = this.key(i, j);
        const arr = this.cells.get(k);
        if (arr) arr.push(item);
        else this.cells.set(k, [item]);
      }
    }
  }

  query(minLat: number, minLng: number, maxLat: number, maxLng: number): Set<T> {
    const out = new Set<T>();
    const c = this.cellDeg;
    for (let i = Math.floor(minLat / c); i <= Math.floor(maxLat / c); i++) {
      for (let j = Math.floor(minLng / c); j <= Math.floor(maxLng / c); j++) {
        const arr = this.cells.get(this.key(i, j));
        if (arr) for (const it of arr) out.add(it);
      }
    }
    return out;
  }
}

/** Normalisation de noms pour le rapprochement Google Maps ↔ OSM. */
export function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’`]/g, " ")
    .replace(/\b(le|la|les|l|the|bar|cafe|restaurant|brasserie|pub|chez)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Similarité de Jaccard sur les tokens normalisés (et égalité stricte = 1). */
export function nameSimilarity(a: string, b: string): number {
  return normalizedSimilarity(normalizeName(a), normalizeName(b));
}

/** Variante sur des noms déjà normalisés (évite de renormaliser dans les boucles). */
export function normalizedSimilarity(na: string, nb: string): number {
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = new Set(na.split(" "));
  const tb = new Set(nb.split(" "));
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = ta.size + tb.size - inter;
  const jac = inter / union;
  const contains = na.includes(nb) || nb.includes(na) ? 0.8 : 0;
  return Math.max(jac, contains);
}
