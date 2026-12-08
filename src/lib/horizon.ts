import SunCalc from "suncalc";
import type { Timeline } from "./sun";

/**
 * Profils d'horizon : pour un point, l'angle (au-dessus de l'horizontale) sous lequel le ciel est masqué
 * par les bâtiments, direction par direction. Indépendant de la date : on le calcule une fois, puis
 * « au soleil » ⇔ hauteur du soleil > horizon dans la direction du soleil.
 *
 * Directions : de 36° (NE) à 324° (NO) tous les 3°, là où le soleil peut se trouver en France.
 * Stockage : 1 octet par direction, angle × 2 (résolution 0,5°, 0 à 90°).
 */
export interface HorizonSpec {
  azStartDeg: number;
  azStepDeg: number;
  bins: number;
}

export const HORIZON: HorizonSpec = { azStartDeg: 36, azStepDeg: 3, bins: 97 }; // 36° … 324°

export const binAzimuths = (spec: HorizonSpec = HORIZON) =>
  Array.from({ length: spec.bins }, (_, i) => spec.azStartDeg + i * spec.azStepDeg);

export const quantize = (deg: number) => Math.max(0, Math.min(180, Math.round(deg * 2)));

/** Horizon (degrés) dans la direction azDeg, par interpolation linéaire entre les deux directions voisines. */
export function horizonAt(prof: Uint8Array, offset: number, azDeg: number, spec: HorizonSpec = HORIZON): number {
  const x = Math.max(0, Math.min(spec.bins - 1, (azDeg - spec.azStartDeg) / spec.azStepDeg));
  const i = Math.min(spec.bins - 2, Math.floor(x));
  const f = x - i;
  return (prof[offset + i] * (1 - f) + prof[offset + i + 1] * f) / 2;
}

/** Positions du soleil d'une journée, une fois pour toute une ville (écart < 0,1° sur 10 km). */
export interface SunSteps {
  t0: number;
  stepMs: number;
  alt: Float32Array; // degrés
  az: Float32Array; // degrés depuis le nord, sens horaire
}

export function sunSteps(day: Date, lat: number, lng: number, stepMin = 10): SunSteps {
  const noon = new Date(day);
  noon.setHours(12, 0, 0, 0);
  const { sunrise, sunset } = SunCalc.getTimes(noon, lat, lng);
  const stepMs = stepMin * 60_000;
  const t0 = Math.floor(sunrise.getTime() / stepMs) * stepMs;
  const n = Math.max(1, Math.ceil((sunset.getTime() - t0) / stepMs) + 1);
  const alt = new Float32Array(n);
  const az = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = SunCalc.getPosition(new Date(t0 + i * stepMs), lat, lng);
    alt[i] = (p.altitude * 180) / Math.PI;
    az[i] = (((p.azimuth + Math.PI) * 180) / Math.PI + 360) % 360;
  }
  return { t0, stepMs, alt, az };
}

/** Journée d'un lieu (k points de terrasse, profils concaténés) à partir des positions du soleil. */
export function timelineFromHorizon(prof: Uint8Array, steps: SunSteps, spec: HorizonSpec = HORIZON): Timeline {
  const k = Math.max(1, Math.floor(prof.length / spec.bins));
  const n = steps.alt.length;
  const states = new Uint8Array(n);
  const shares = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const alt = steps.alt[i];
    if (alt <= 0) continue; // nuit : état 0
    let sun = 0;
    for (let s = 0; s < k; s++) if (alt > horizonAt(prof, s * spec.bins, steps.az[i], spec)) sun++;
    const share = sun / k;
    shares[i] = share;
    states[i] = share >= 0.5 ? 2 : 1;
  }
  return { t0: steps.t0, stepMs: steps.stepMs, states, shares };
}
