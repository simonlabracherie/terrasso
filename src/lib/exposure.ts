import type { Exposure, SunInfo, SunState } from "./types";
import type { Timeline } from "./sun";
import type { Weather } from "./weather";

/**
 * Ensoleillement réel d'une terrasse = géométrie × météo.
 *
 *  - Géométrie (moteur d'ombres) : le disque solaire est-il visible depuis la terrasse ?
 *  - Météo (Open-Meteo) : part de l'heure où le soleil perce, p = sunshine_duration / 3600.
 *    sunshine_duration = secondes avec un rayonnement direct normal > 120 W/m² (seuil OMM).
 *
 * État combiné :
 *  night     soleil couché
 *  shade     masqué par un bâtiment (quelle que soit la météo)
 *  sun       dégagé géométriquement et p ≥ 0,6
 *  partial   dégagé et 0,2 ≤ p < 0,6 (éclaircies, voile)
 *  overcast  dégagé mais p < 0,2 (exposé, ciel couvert : pas de soleil direct)
 */
export type { Exposure };

export const P_SUN = 0.6;
export const P_PARTIAL = 0.2;

export function combine(geom: SunState, p: number | null): Exposure {
  if (geom === "night") return "night";
  if (geom === "shade") return "shade";
  if (p == null) return "sun"; // pas de météo : on garde la géométrie seule
  if (p >= P_SUN) return "sun";
  if (p >= P_PARTIAL) return "partial";
  return "overcast";
}

/** Probabilité de soleil direct à l'instant t, d'après la météo. */
export type SunProbability = (t: number) => number | null;

export function sunProbability(w: Weather | null, live: boolean, now = Date.now()): SunProbability {
  if (!w || w.hourly.length === 0) return () => null;
  const H = 3_600_000;
  const byEnd = new Map<number, { s: number | null; cloud: number }>();
  for (const h of w.hourly) byEnd.set(h.t, { s: h.sunshine, cloud: h.cloud });
  const cur = w.current;
  return (t: number) => {
    // Les valeurs horaires couvrent l'heure qui précède leur horodatage : 14:20 → valeur de 15:00.
    const e = byEnd.get(Math.ceil(t / H) * H);
    let p: number | null = null;
    if (e) p = e.s != null ? Math.min(1, Math.max(0, e.s / 3600)) : Math.max(0, 1 - e.cloud / 100);
    // En direct, la mesure courante du rayonnement corrige la prévision horaire.
    if (live && cur && Math.abs(t - now) < 20 * 60_000 && cur.dni != null && cur.isDay) {
      if (cur.dni >= 120) p = Math.max(p ?? 0, 0.8);
      else if (cur.dni < 40) p = Math.min(p ?? 1, 0.1);
    }
    return p;
  };
}

/** Lecture d'une journée précalculée, croisée avec la météo heure par heure. */
export function exposureInfo(tl: Timeline, t: Date, prob: SunProbability, base: SunInfo): SunInfo {
  const ms = t.getTime();
  const p = prob(ms);
  const exposure = combine(base.state, p);
  const out: SunInfo = { ...base, exposure, pSun: p ?? undefined };
  if (exposure === "night") return out;

  const CODE: SunState[] = ["night", "shade", "sun"];
  const n = tl.states.length;
  const start = Math.max(0, Math.floor((ms - tl.t0) / tl.stepMs) + 1);
  for (let j = start; j < n; j++) {
    const tj = tl.t0 + j * tl.stepMs;
    // Chaque pas représente l'intervalle [tj, tj + pas) : météo lue en son milieu.
    const e = combine(CODE[tl.states[j]], prob(tj + tl.stepMs / 2));
    if (e !== exposure) {
      out.exposureMinutes = Math.max(1, Math.round((tj - ms) / 60_000));
      out.nextExposure = e;
      return out;
    }
  }
  const end = tl.t0 + (n - 1) * tl.stepMs;
  out.exposureMinutes = Math.max(1, Math.round((end - ms) / 60_000));
  out.nextExposure = "night";
  return out;
}

/** Note de 0 à 1 pour trier : part de terrasse exposée × probabilité de soleil. */
export function sunScore(s: SunInfo | undefined): number {
  if (!s || s.state !== "sun") return 0;
  return (s.sunShare ?? 1) * (s.pSun ?? 1);
}
