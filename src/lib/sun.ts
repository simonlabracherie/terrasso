import SunCalc from "suncalc";
import type { Building, SunInfo, SunState, TerraceShape } from "./types";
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

  /**
   * Profil d'horizon d'un point : pour chaque direction, l'angle sous lequel un bâtiment masque le ciel.
   * Cohérent avec stateAt : stateAt(…) = "shade" ⇔ hauteur du soleil < horizon dans sa direction.
   */
  horizonProfile(lat: number, lng: number, azimuthsDeg: number[]): Float32Array {
    const o = project(lat, lng, this.lat0, this.lng0);
    const R = this.opts.maxDistance;
    const near = this.grid.query(o.y - R, o.x - R, o.y + R, o.x + R);
    // Pour chaque bâtiment, l'éventail de directions qu'il couvre : on ne lance le rayon que dans celles-là
    // (un bâtiment lointain couvre 1 à 3 directions sur 97). Résultat identique au test exhaustif.
    const local: { pts: XY[]; h: number; a0: number; lo: number; hi: number }[] = [];
    for (const pb of near) {
      const h = pb.b.height - this.opts.eyeHeight;
      if (h <= 0) continue;
      const pts = pb.pts.map((p) => ({ x: p.x - o.x, y: p.y - o.y }));
      if (pointInPolygon({ x: 0, y: 0 }, pts)) continue; // son propre bâtiment
      // Angle cumulé le long du contour : couvre aussi un bâtiment en U qui entoure le point (> 180°).
      const ang = pts.map((p) => (Math.atan2(p.x, p.y) * 180) / Math.PI);
      const a0 = ang[0];
      let cum = 0, lo = 0, hi = 0;
      for (let i = 1; i <= ang.length; i++) {
        cum += wrap180(ang[i % ang.length] - ang[i - 1]);
        if (cum < lo) lo = cum;
        if (cum > hi) hi = cum;
      }
      local.push({ pts, h, a0, lo: lo - 1e-6, hi: hi + 1e-6 });
    }
    const out = new Float32Array(azimuthsDeg.length);
    azimuthsDeg.forEach((az, k) => {
      const r = (az * Math.PI) / 180;
      const d: XY = { x: Math.sin(r), y: Math.cos(r) };
      let best = 0;
      for (const { pts, h, a0, lo, hi } of local) {
        if (hi - lo < 360) {
          const da = wrap180(az - a0);
          if (!((da >= lo && da <= hi) || (da + 360 >= lo && da + 360 <= hi) || (da - 360 >= lo && da - 360 <= hi))) continue;
        }
        let tmin = Infinity;
        for (let i = 0; i < pts.length; i++) {
          const t = raySegment(d, pts[i], pts[(i + 1) % pts.length]);
          if (t !== null && t < tmin) tmin = t;
        }
        if (tmin <= R) {
          const ang = (Math.atan(h / Math.max(tmin, 0.5)) * 180) / Math.PI;
          if (ang > best) best = ang;
        }
      }
      out[k] = best;
    });
    return out;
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

  /** Part des points au soleil (points situés dans un bâtiment ignorés). */
  shareAt(samples: [number, number][], date: Date): { state: SunState; share: number } {
    let sun = 0;
    let n = 0;
    for (const [la, ln] of samples) {
      const s = this.stateAt(la, ln, date);
      if (s === "night") return { state: "night", share: 0 };
      n++;
      if (s === "sun") sun++;
    }
    const share = n ? sun / n : 0;
    return { state: share >= 0.5 ? "sun" : "shade", share };
  }

  /** Comme info(), sur une terrasse échantillonnée : au soleil si au moins la moitié de sa surface l'est. */
  infoShape(samples: [number, number][], date: Date, horizonMin = 240, stepMin = 10): SunInfo {
    const now = this.shareAt(samples, date);
    for (let m = stepMin; m <= horizonMin; m += stepMin) {
      const s = this.shareAt(samples, new Date(date.getTime() + m * 60_000)).state;
      if (s !== now.state) return { state: now.state, minutesUntilChange: m, nextState: s, sunShare: now.share };
    }
    return { state: now.state, minutesUntilChange: null, sunShare: now.share };
  }

  /**
   * Reconstruit le rectangle d'une terrasse à partir de son point et de ses dimensions :
   * grand côté parallèle à la façade la plus proche (≤ 25 m), petit côté vers la chaussée.
   * Le point Ville de Paris est pris comme centre. 3 points d'échantillonnage le long de la terrasse.
   */
  terraceShape(lat: number, lng: number, length: number, width: number): TerraceShape {
    const o = project(lat, lng, this.lat0, this.lng0);
    let best: { d: number; ux: number; uy: number; nx: number; ny: number } | null = null;
    const cands = this.grid.query(o.y - 25, o.x - 25, o.y + 25, o.x + 25);
    for (const pb of cands) {
      const pts = pb.pts;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const ex = b.x - a.x;
        const ey = b.y - a.y;
        const L2 = ex * ex + ey * ey;
        if (L2 < 1) continue;
        const t = Math.max(0, Math.min(1, ((o.x - a.x) * ex + (o.y - a.y) * ey) / L2));
        const fx = a.x + t * ex;
        const fy = a.y + t * ey;
        const d = Math.hypot(o.x - fx, o.y - fy);
        if (d < 25 && (!best || d < best.d)) {
          const L = Math.sqrt(L2);
          let nx = o.x - fx;
          let ny = o.y - fy;
          const nl = Math.hypot(nx, ny);
          if (nl > 0.01) {
            nx /= nl;
            ny /= nl;
          } else {
            nx = -ey / L;
            ny = ex / L;
          }
          best = { d, ux: ex / L, uy: ey / L, nx, ny };
        }
      }
    }
    const { ux, uy, nx, ny } = best ?? { ux: 1, uy: 0, nx: 0, ny: -1 };
    const hl = length / 2;
    const hw = width / 2;
    const corner = (a: number, b: number) => unproject({ x: o.x + ux * a + nx * b, y: o.y + uy * a + ny * b }, this.lat0, this.lng0);
    const ring = [corner(-hl, -hw), corner(hl, -hw), corner(hl, hw), corner(-hl, hw)];
    const samples: [number, number][] = [];
    for (const a of [-0.6, 0, 0.6]) samples.push(corner(a * hl, 0));
    return { ring, samples };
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

/** Angle ramené dans [-180, 180). */
const wrap180 = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

export function sunTimes(date: Date, lat: number, lng: number) {
  const t = SunCalc.getTimes(date, lat, lng);
  return { sunrise: t.sunrise, sunset: t.sunset };
}

/* ---------------------------------------------------------------------------------------------
 * Journée précalculée : un état par pas de 10 min entre lever et coucher du soleil.
 * Calculée une fois par lieu et par jour, elle rend le curseur horaire instantané.
 * ------------------------------------------------------------------------------------------- */

export interface Timeline {
  t0: number; // ms, premier pas (lever arrondi)
  stepMs: number;
  states: Uint8Array; // 0 nuit, 1 ombre, 2 soleil
  shares: Float32Array; // part de terrasse au soleil
}

const CODE: SunState[] = ["night", "shade", "sun"];

export function computeTimeline(
  engine: ShadowEngine,
  samples: [number, number][],
  day: Date,
  stepMin = 10,
): Timeline {
  const [lat, lng] = samples[0];
  const noon = new Date(day);
  noon.setHours(12, 0, 0, 0);
  const { sunrise, sunset } = sunTimes(noon, lat, lng);
  const stepMs = stepMin * 60_000;
  const t0 = Math.floor(sunrise.getTime() / stepMs) * stepMs;
  const n = Math.max(1, Math.ceil((sunset.getTime() - t0) / stepMs) + 1);
  const states = new Uint8Array(n);
  const shares = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const d = new Date(t0 + i * stepMs);
    if (samples.length === 1) {
      const st = engine.stateAt(lat, lng, d);
      states[i] = CODE.indexOf(st);
      shares[i] = st === "sun" ? 1 : 0;
    } else {
      const r = engine.shareAt(samples, d);
      states[i] = CODE.indexOf(r.state);
      shares[i] = r.share;
    }
  }
  return { t0, stepMs, states, shares };
}

/** Lecture O(1) de l'état à l'instant t, puis recherche du prochain changement. */
export function infoFromTimeline(tl: Timeline, t: Date): SunInfo {
  const ms = t.getTime();
  const n = tl.states.length;
  const end = tl.t0 + (n - 1) * tl.stepMs;
  if (ms < tl.t0) {
    return { state: "night", minutesUntilChange: Math.round((tl.t0 - ms) / 60_000), nextState: CODE[tl.states[0]] };
  }
  if (ms > end) return { state: "night", minutesUntilChange: null };
  const i = Math.min(n - 1, Math.floor((ms - tl.t0) / tl.stepMs));
  const cur = tl.states[i];
  for (let j = i + 1; j < n; j++) {
    if (tl.states[j] !== cur) {
      return {
        state: CODE[cur],
        minutesUntilChange: Math.max(1, Math.round((tl.t0 + j * tl.stepMs - ms) / 60_000)),
        nextState: CODE[tl.states[j]],
        sunShare: tl.shares[i],
      };
    }
  }
  return {
    state: CODE[cur],
    minutesUntilChange: Math.max(1, Math.round((end - ms) / 60_000)),
    nextState: "night",
    sunShare: tl.shares[i],
  };
}
