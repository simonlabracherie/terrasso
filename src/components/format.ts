import type { SunInfo } from "../lib/types";

export function fmtDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m.toString().padStart(2, "0")}` : `${h} h`;
}

export function sunLabel(s: SunInfo): string {
  if (s.state === "night") return "Soleil couché";
  const m = s.minutesUntilChange;
  if (s.state === "sun") {
    if (m == null) return "Au soleil";
    return s.nextState === "night" ? `Au soleil jusqu'au coucher (${fmtDuration(m)})` : `Au soleil encore ${fmtDuration(m)}`;
  }
  if (m == null) return "À l'ombre";
  return s.nextState === "night" ? "À l'ombre jusqu'au coucher" : `À l'ombre, soleil dans ${fmtDuration(m)}`;
}

export function fmtPrice(n: number) {
  return n.toLocaleString("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + " €";
}
