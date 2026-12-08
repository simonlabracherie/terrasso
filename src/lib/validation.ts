import type { Exposure, SunState } from "./types";

/** Observation terrain : ce que l'app prédisait à l'instant t, et ce que l'utilisateur a vu. */
export interface Observation {
  id: string;
  venueId: string;
  venueName: string;
  lat: number;
  lng: number;
  observedAt: string; // ISO
  /** Prédiction géométrique (le modèle d'ombres testé). */
  predicted: SunState | "unknown";
  /** État combiné géométrie × météo affiché à l'utilisateur, et probabilité de soleil. */
  exposure?: Exposure;
  pSun?: number;
  sunShare?: number; // part de terrasse au soleil prédite (0-1)
  observed: "sun" | "partial" | "shade";
  cloud?: number; // % nuages au moment de l'observation
  heightSource: "server" | "bdtopo" | "tiles" | "mixed" | "unknown";
  terraceSource: "paris" | "point";
  defaultHeight: number;
  note?: string;
}

export const OBS_LABEL: Record<Observation["observed"], string> = { sun: "Soleil", partial: "Mi-ombre", shade: "Ombre" };

/**
 * Statistiques de précision. « Mi-ombre » compte comme correct quelle que soit la prédiction
 * soleil/ombre quand la part prédite est entre 25 et 75 %, sinon comme une erreur partielle (exclue).
 */
export function validationStats(obs: Observation[]) {
  // Sous ciel couvert, on ne voit pas les ombres : l'observation ne teste pas la géométrie, on l'écarte.
  const usable = obs.filter((o) => (o.predicted === "sun" || o.predicted === "shade") && !(o.pSun != null && o.pSun < 0.2));
  const binary = usable.filter((o) => o.observed !== "partial");
  const cm = { sunSun: 0, sunShade: 0, shadeSun: 0, shadeShade: 0 }; // prédit_observé
  for (const o of binary) {
    if (o.predicted === "sun" && o.observed === "sun") cm.sunSun++;
    else if (o.predicted === "sun") cm.sunShade++;
    else if (o.observed === "sun") cm.shadeSun++;
    else cm.shadeShade++;
  }
  const n = binary.length;
  const accuracy = n ? (cm.sunSun + cm.shadeShade) / n : null;
  const partial = usable.filter((o) => o.observed === "partial");
  const partialOk = partial.filter((o) => o.sunShare != null && o.sunShare >= 0.25 && o.sunShare <= 0.75).length;

  const by = (key: (o: Observation) => string) => {
    const g = new Map<string, { n: number; ok: number }>();
    for (const o of binary) {
      const k = key(o);
      const e = g.get(k) ?? { n: 0, ok: 0 };
      e.n++;
      if (o.predicted === o.observed) e.ok++;
      g.set(k, e);
    }
    return [...g.entries()].map(([k, e]) => ({ k, n: e.n, acc: e.ok / e.n })).sort((a, b) => b.n - a.n);
  };

  return {
    total: obs.length,
    n,
    accuracy,
    cm,
    // Erreur dominante : prédire du soleil là où il y a de l'ombre (immeubles trop bas, arbres) ou l'inverse.
    falseSun: n ? cm.sunShade / n : null,
    falseShade: n ? cm.shadeSun / n : null,
    partial: partial.length,
    partialOk,
    byHeightSource: by((o) => o.heightSource),
    byTerraceSource: by((o) => o.terraceSource),
  };
}

const csvCell = (x: unknown) => {
  const s = x == null ? "" : String(x);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function observationsCSV(obs: Observation[]): string {
  const cols: (keyof Observation)[] = [
    "id", "observedAt", "venueId", "venueName", "lat", "lng", "predicted", "sunShare", "observed",
    "exposure", "pSun", "cloud", "heightSource", "terraceSource", "defaultHeight", "note",
  ];
  return [cols.join(","), ...obs.map((o) => cols.map((c) => csvCell(o[c])).join(","))].join("\n") + "\n";
}
