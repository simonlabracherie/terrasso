/**
 * Fenêtre du curseur temporel : de maintenant à maintenant + 24 h. On ne remonte pas dans le passé ;
 * après minuit, le curseur passe au lendemain.
 */
export const WINDOW_MIN = 24 * 60;
export const STEP_MIN = 15;
const MIN = 60_000;

/** Position du curseur (minutes après maintenant), bornée à la fenêtre. */
export function offsetOf(now: Date, time: Date): number {
  return Math.max(0, Math.min(WINDOW_MIN, Math.round((time.getTime() - now.getTime()) / MIN)));
}

/**
 * Heure visée pour une position du curseur, calée sur le quart d'heure le plus proche.
 * Renvoie null pour « maintenant » (début de fenêtre ou heure déjà passée).
 */
export function timeAtOffset(now: Date, offset: number): Date | null {
  if (offset <= 0) return null;
  const q = STEP_MIN * MIN;
  const end = now.getTime() + WINDOW_MIN * MIN;
  const t = Math.min(end, Math.round((now.getTime() + offset * MIN) / q) * q);
  return t <= now.getTime() ? null : new Date(t);
}

const startOfDay = (d: Date) => {
  const s = new Date(d);
  s.setHours(0, 0, 0, 0);
  return s;
};

/** « Aujourd'hui » ou « Demain », selon le jour civil de l'heure visée. */
export function dayLabel(now: Date, time: Date): "Aujourd'hui" | "Demain" {
  return startOfDay(time).getTime() > startOfDay(now).getTime() ? "Demain" : "Aujourd'hui";
}

/** Position de minuit dans la fenêtre, en pourcentage. */
export function midnightPct(now: Date): number {
  const next = startOfDay(now);
  next.setDate(next.getDate() + 1);
  return ((next.getTime() - now.getTime()) / (WINDOW_MIN * MIN)) * 100;
}

/**
 * Plages de jour (lever à coucher) dans la fenêtre, en pourcentages, pour colorer la piste du curseur.
 * `sunTimesOn` donne le lever et le coucher du jour civil d'une date.
 */
export function dayStretches(now: Date, sunTimesOn: (d: Date) => { sunrise: Date; sunset: Date }): [number, number][] {
  const a = now.getTime();
  const span = WINDOW_MIN * MIN;
  const pct = (t: number) => Math.max(0, Math.min(100, ((t - a) / span) * 100));
  const out: [number, number][] = [];
  for (let k = 0; k <= 1; k++) {
    const d = startOfDay(now);
    d.setDate(d.getDate() + k);
    d.setHours(12);
    const { sunrise, sunset } = sunTimesOn(d);
    const from = pct(sunrise.getTime());
    const to = pct(sunset.getTime());
    if (to > from) out.push([from, to]);
  }
  return out;
}

export function trackGradient(stretches: [number, number][]): string {
  const stops = ["var(--night-track) 0%"];
  for (const [a, b] of stretches) stops.push(`var(--night-track) ${a}%`, `var(--day-track) ${a}%`, `var(--day-track) ${b}%`, `var(--night-track) ${b}%`);
  stops.push("var(--night-track) 100%");
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}
