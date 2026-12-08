import { describe, expect, it } from "vitest";
import { combine, exposureInfo, sunProbability } from "../src/lib/exposure";
import { infoFromTimeline, type Timeline } from "../src/lib/sun";
import type { Weather } from "../src/lib/weather";
import { sunLabel } from "../src/components/format";

const H = 3_600_000;
const day = Date.UTC(2026, 11, 8);

/** Météo : couvert jusqu'à 12h UTC, soleil franc de 12h à 14h UTC, puis couvert. */
const weather: Weather = {
  fetchedAt: day,
  current: null,
  hourly: Array.from({ length: 24 }, (_, h) => ({
    t: day + h * H,
    temp: 8,
    rainProb: 0,
    rain: 0,
    cloud: h >= 13 && h <= 14 ? 10 : 100,
    wind: 10,
    code: 3,
    // valeur à h = ensoleillement entre h-1 et h
    sunshine: h >= 13 && h <= 14 ? 3600 : 0,
  })),
};

/** Terrasse dégagée toute la journée (géométrie), de 8h à 16h UTC par pas de 10 min. */
const tl: Timeline = {
  t0: day + 8 * H,
  stepMs: 600_000,
  states: new Uint8Array(49).fill(2),
  shares: new Float32Array(49).fill(1),
};

describe("exposition = géométrie × météo", () => {
  it("combine", () => {
    expect(combine("sun", 0.9)).toBe("sun");
    expect(combine("sun", 0.4)).toBe("partial");
    expect(combine("sun", 0)).toBe("overcast");
    expect(combine("shade", 1)).toBe("shade");
    expect(combine("night", 1)).toBe("night");
    expect(combine("sun", null)).toBe("sun");
  });

  it("lit la durée d'ensoleillement de l'heure en cours (valeur horodatée à la fin de l'heure)", () => {
    const p = sunProbability(weather, false);
    expect(p(day + 12 * H + 20 * 60_000)).toBe(1); // 12:20 → valeur de 13:00
    expect(p(day + 11 * H + 20 * 60_000)).toBe(0); // 11:20 → valeur de 12:00
  });

  it("ciel couvert sur une terrasse dégagée : « exposé », avec l'heure du retour du soleil", () => {
    const t = new Date(day + 9 * H);
    const info = exposureInfo(tl, t, sunProbability(weather, false), infoFromTimeline(tl, t));
    expect(info.state).toBe("sun"); // géométrie
    expect(info.exposure).toBe("overcast"); // réalité
    expect(info.nextExposure).toBe("sun");
    expect(info.exposureMinutes).toBe(3 * 60); // 12:00 UTC
    expect(sunLabel(info)).toBe("Exposé, ciel couvert · soleil attendu dans 3 h");
  });

  it("au soleil : durée limitée par l'arrivée des nuages, pas par les immeubles", () => {
    const t = new Date(day + 12 * H + 30 * 60_000);
    const info = exposureInfo(tl, t, sunProbability(weather, false), infoFromTimeline(tl, t));
    expect(info.exposure).toBe("sun");
    expect(info.nextExposure).toBe("overcast");
    expect(info.exposureMinutes).toBe(90); // jusqu'à 14:00 UTC
  });

  it("mesure directe en temps réel : DNI faible → pas de soleil, même si la prévision en annonçait", () => {
    const w: Weather = { ...weather, current: { t: day + 12 * H, temp: 8, feels: 6, rain: 0, cloud: 90, wind: 5, code: 3, isDay: true, dni: 10 } };
    const p = sunProbability(w, true, day + 12 * H + 30 * 60_000);
    expect(p(day + 12 * H + 30 * 60_000)).toBe(0.1);
  });
});
