import SunCalc from "suncalc";
import type { Building, SunInfo, SunState } from "./types";
import { GridIndex, XY, convexHull, pointInPolygon, project, raySegment, unproject } from "./geo";

interface PreparedBuilding {
  b: Building;
  pts: XY[]; // en mètres, repère global de l'engine
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ShadowOptions {
  /** Distance max (m) au-delà de laquelle on ignore les obstacles. */
  maxDistance: number;
  /** Hauteur des yeux d'une personne assise (m). */
  eyeHeight: number;
  /** Altitude solaire (degrés) sous laquelle on considère qu'il fait nuit. */
  nightAltitudeDeg: number;
}

const DEFAULTS: ShadowOptions = { maxDistance: 400, eyeHeight: 1.2, nightAltitudeDeg: 0 };

/** Position du soleil : altitude (rad) et cap (rad, depuis le nord, sens horaire). */
export function sunPosition(date: Date, lat: number, lng: number) {
  const p = SunCalc.getPosition(date, lat, lng);
  // suncalc : azimut mesuré depuis le sud, positif vers l'ouest.
  const bearing = p.azimuth + Math.PI;
  return { altitude: p.altitude, bearing };
}

/**
 * Moteur d'ombres 2.5D : bâtiments extrudés (empreinte OSM × hauteur), test par lancer de rayon
 * du point de la terrasse vers le soleil. Même logique que shadow-mapper / sunmaxxing.
 */
export class ShadowEngine {
  readonly lat0: number;
  readonly lng0: number;
  private opts: ShadowOptions;
  private grid = new GridIndex<PreparedBuilding>(50);
  private prepared: PreparedBuilding[] = [];
  private maxHeight = 0;

  constructor(buildings: Building[], origin: { lat: number; lng: number }, opts: Partial<ShadowOptions> = {}) {
    this.opts = { ...DEFAULTS, ...opts };
    this.lat0 = origin.lat;
    this.lng0 = origin.lng;
    for (const b of buildings) {
      if (b.ring.length < 3) continue;
      const pts = b.ring.map(([la, ln]) => project(la, ln, this.lat0, this.lng0));
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      const pb = { b, pts, minX, minY, maxX, maxY };
      this.prepared.push(pb);
      this.grid.insert(pb, minY, minX, maxY, maxX);
      if (b.height > this.maxHeight) this.maxHeight = b.height;
    }
  }

  get buildingCount() {
    return this.prepared.length;
  }

  stateAt(lat: number, lng: number, date: Date): SunState {
    const { altitude, bearing } = sunPosition(date, lat, lng);
    if (altitude <= (this.opts.nightAltitudeDeg * Math.PI) / 180) return "night";
    const tanAlt = Math.tan(altitude);
    const reach = Math.min(this.opts.maxDistance, (this.maxHeight - this.opts.eyeHeight) / tanAlt);
    if (reach <= 0) return "sun";

    const o = project(lat, lng, this.lat0, this.lng0);
    const d: XY = { x: Math.sin(bearing), y: Math.cos(bearing) };
    // Boîte englobante du segment [o, o + reach·d]
    const ex = o.x + d.x * reach;
    const ey = o.y + d.y * reach;
    const cands = this.grid.query(Math.min(o.y, ey), Math.min(o.x, ex), Math.max(o.y, ey), Math.max(o.x, ex));

    for (const pb of cands) {
      const h = pb.b.height - this.opts.eyeHeight;
      if (h <= 0) continue;
      const local = pb.pts.map((p) => ({ x: p.x - o.x, y: p.y - o.y }));
      // Le bâtiment qui contient l'établissement (le nœud OSM est souvent dedans) ne fait pas d'ombre à sa propre terrasse.
      if (pointInPolygon({ x: 0, y: 0 }, local)) continue;
      for (let i = 0; i < local.length; i++) {
        const a = local[i];
        const b = local[(i + 1) % local.length];
        const t = raySegment(d, a, b);
        if (t !== null && t <= reach && h > t * tanAlt) return "shade";
      }
    }
    return "sun";
  }

  /** État courant + minutes avant changement, par pas de `stepMin` sur `horizonMin`. */
  info(lat: number, lng: number, date: Date, horizonMin = 360, stepMin = 10): SunInfo {
    const state = this.stateAt(lat, lng, date);
    for (let m = stepMin; m <= horizonMin; m += stepMin) {
      const s = this.stateAt(lat, lng, new Date(date.getTime() + m * 60_000));
      if (s !== state) return { state, minutesUntilChange: m, nextState: s };
    }
    return { state, minutesUntilChange: null };
  }

  /** Polygones d'ombre portée (approximation par enveloppe convexe), en [lat, lng]. */
  shadowPolygons(date: Date, keep: (b: Building) => boolean = () => true, maxLength = 300): [number, number][][] {
    const { altitude, bearing } = sunPosition(date, this.lat0, this.lng0);
    if (altitude <= 0) return [];
    const tanAlt = Math.tan(altitude);
    const d: XY = { x: Math.sin(bearing), y: Math.cos(bearing) };
    const out: [number, number][][] = [];
    for (const pb of this.prepared) {
      if (!keep(pb.b)) continue;
      const len = Math.min(maxLength, pb.b.height / tanAlt);
      const shifted = pb.pts.map((p) => ({ x: p.x - d.x * len, y: p.y - d.y * len }));
      const hull = convexHull(pb.pts.concat(shifted));
      out.push(hull.map((p) => unproject(p, this.lat0, this.lng0)));
    }
    return out;
  }
}

export function sunTimes(date: Date, lat: number, lng: number) {
  const t = SunCalc.getTimes(date, lat, lng);
  return { sunrise: t.sunrise, sunset: t.sunset };
}
