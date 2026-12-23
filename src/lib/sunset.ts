import type { Timeline } from "./sun";

/**
 * Coucher de soleil : un lieu compte s'il reçoit encore le soleil dans la dernière heure avant
 * le coucher (« golden hour »). En ville, le soleil très bas des 20 dernières minutes passe
 * presque partout sous les toits : un critère plus strict ne laisse que quelques points de Paris.
 */
export const SUNSET_MARGIN_MIN = 60;

/** Heure du coucher selon la chronologie : dernier pas du jour. */
export const timelineEnd = (tl: Timeline) => tl.t0 + (tl.states.length - 1) * tl.stepMs;

/** Dernier instant au soleil (ms), ou null si le lieu reste à l'ombre toute la journée. */
export function lastSun(tl: Timeline, minShare = 0): number | null {
  for (let j = tl.states.length - 1; j >= 0; j--) if (tl.states[j] === 2 && tl.shares[j] >= minShare) return tl.t0 + j * tl.stepMs;
  return null;
}

export function seesSunset(tl: Timeline, minShare = 0): boolean {
  const last = lastSun(tl, minShare);
  return last != null && last >= timelineEnd(tl) - SUNSET_MARGIN_MIN * 60_000;
}

/**
 * Heure proposée : 1 h avant le coucher, aujourd'hui si le coucher n'est pas passé, sinon demain.
 * null si on est déjà dans la dernière heure (on reste en direct).
 */
export function goldenHour(now: Date, sunsetToday: Date, sunsetTomorrow: Date): Date | null {
  const before = SUNSET_MARGIN_MIN * 60_000;
  if (now.getTime() >= sunsetToday.getTime() - before && now < sunsetToday) return null;
  const s = now < sunsetToday ? sunsetToday : sunsetTomorrow;
  return new Date(s.getTime() - before);
}

const hm = (ms: number) => new Date(ms).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

/** « Soleil jusqu'à 16:50 · coucher 16:58 », pour les listes en mode coucher de soleil. */
export function sunsetNote(tl: Timeline | undefined, minShare = 0, sunset?: Date): string | undefined {
  if (!tl) return undefined;
  const last = lastSun(tl, minShare);
  return last == null ? undefined : `Soleil jusqu'à ${hm(Math.min(last + tl.stepMs, sunset?.getTime() ?? Infinity))} · coucher ${hm(sunset ? sunset.getTime() : timelineEnd(tl))}`;
}
