import type { SunInfo } from "../lib/types";

export function fmtDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m.toString().padStart(2, "0")}` : `${h} h`;
}

/** Libellé de l'état combiné géométrie × météo (repli sur la géométrie seule sans météo). */
export function sunLabel(s: SunInfo): string {
  if (s.exposure) return exposureLabel(s);
  return geomLabel(s);
}

function exposureLabel(s: SunInfo): string {
  const m = s.exposureMinutes;
  const nx = s.nextExposure;
  const until = (txt: string) => (m == null ? txt : nx === "night" ? `${txt} jusqu'au coucher (${fmtDuration(m)})` : `${txt} encore ${fmtDuration(m)}`);
  switch (s.exposure) {
    case "night":
      return "Soleil couché";
    case "sun":
      return until("Au soleil");
    case "partial":
      return until("Éclaircies");
    case "overcast":
      if (m != null && (nx === "sun" || nx === "partial")) return `Exposé, ciel couvert · soleil attendu dans ${fmtDuration(m)}`;
      return "Exposé, mais ciel couvert";
    case "shade":
      if (m != null && nx === "sun") return `À l'ombre, soleil dans ${fmtDuration(m)}`;
      if (m != null && (nx === "partial" || nx === "overcast")) return `À l'ombre, dégagé dans ${fmtDuration(m)} (ciel ${nx === "partial" ? "variable" : "couvert"})`;
      return nx === "night" ? "À l'ombre jusqu'au coucher" : "À l'ombre";
  }
  return geomLabel(s);
}

function geomLabel(s: SunInfo): string {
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

/** Libellé d'un parc : part au soleil, avec la météo comme pour les terrasses. */
export function parkLabel(s: SunInfo | undefined): string {
  if (!s) return "Calcul du soleil…";
  if (s.state === "night") return "Soleil couché";
  const pct = Math.round((s.sunShare ?? 0) * 100);
  switch (s.exposure) {
    case "overcast":
      return `${pct} % exposé, ciel couvert`;
    case "partial":
      return `${pct} % au soleil, éclaircies`;
    default:
      return pct === 0 ? "À l'ombre des immeubles" : `${pct} % au soleil`;
  }
}

export const fmtDistance = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km`);
