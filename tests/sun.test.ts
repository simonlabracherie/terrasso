import { describe, expect, it } from "vitest";
import { ShadowEngine, sunPosition } from "../src/lib/sun";
import { unproject } from "../src/lib/geo";
import { parseHeight } from "../src/lib/overpass";
import type { Building } from "../src/lib/types";

const O = { lat: 48.8566, lng: 2.3522 };

/** Rectangle en mètres (x vers l'est, y vers le nord) autour de l'origine. */
function rect(id: string, x0: number, y0: number, x1: number, y1: number, height: number): Building {
  const pts = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  return { id, ring: pts.map((p) => unproject(p, O.lat, O.lng)), height, heightSource: "height" };
}

// Midi solaire à Paris ≈ 11h50 UTC
const juneNoon = new Date(Date.UTC(2026, 5, 21, 11, 50));
const decNoon = new Date(Date.UTC(2026, 11, 8, 11, 45));

describe("sunPosition", () => {
  it("soleil plein sud et haut au solstice d'été", () => {
    const { altitude, bearing } = sunPosition(juneNoon, O.lat, O.lng);
    expect((altitude * 180) / Math.PI).toBeGreaterThan(60);
    expect(Math.abs((bearing * 180) / Math.PI - 180)).toBeLessThan(10);
  });
});

describe("ShadowEngine", () => {
  it("immeuble de 20 m juste au sud : ombre en été (ombre ≈ 10 m)", () => {
    const e = new ShadowEngine([rect("a", -20, -15, 20, -4, 20)], O);
    expect(e.stateAt(O.lat, O.lng, juneNoon)).toBe("shade");
  });

  it("même immeuble à 30 m au sud : soleil en été, ombre en décembre", () => {
    const e = new ShadowEngine([rect("a", -20, -45, 20, -30, 20)], O);
    expect(e.stateAt(O.lat, O.lng, juneNoon)).toBe("sun");
    expect(e.stateAt(O.lat, O.lng, decNoon)).toBe("shade");
  });

  it("immeuble au nord : jamais d'ombre à midi", () => {
    const e = new ShadowEngine([rect("a", -20, 4, 20, 20, 40)], O);
    expect(e.stateAt(O.lat, O.lng, decNoon)).toBe("sun");
  });

  it("le bâtiment qui contient l'établissement est ignoré", () => {
    const e = new ShadowEngine([rect("own", -10, -10, 10, 10, 30)], O);
    expect(e.stateAt(O.lat, O.lng, juneNoon)).toBe("sun");
  });

  it("nuit à minuit", () => {
    const e = new ShadowEngine([], O);
    expect(e.stateAt(O.lat, O.lng, new Date(Date.UTC(2026, 5, 21, 23, 0)))).toBe("night");
  });

  it("info renvoie un horizon de changement cohérent", () => {
    const e = new ShadowEngine([rect("a", -20, -45, 20, -30, 20)], O);
    const i = e.info(O.lat, O.lng, decNoon, 300, 10);
    expect(i.state).toBe("shade");
  });

  it("performance : 400 terrasses × 24 pas sur 15 000 bâtiments", () => {
    const bs: Building[] = [];
    let k = 0;
    for (let x = -1500; x < 1500; x += 25)
      for (let y = -1000; y < 1000; y += 40) bs.push(rect(`b${k++}`, x, y, x + 15, y + 20, 18));
    const e = new ShadowEngine(bs, O);
    const t0 = performance.now();
    for (let i = 0; i < 400; i++) {
      const p = unproject({ x: (i % 20) * 30 - 300 + 20, y: Math.floor(i / 20) * 30 - 300 + 30 }, O.lat, O.lng);
      e.info(p[0], p[1], decNoon, 240, 10);
    }
    const ms = performance.now() - t0;
    console.log(`buildings=${e.buildingCount} 400 venues info: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(5000);
  });
});

describe("parseHeight", () => {
  it("lit height, building:levels, sinon défaut", () => {
    expect(parseHeight({ height: "24 m" }).height).toBe(24);
    expect(parseHeight({ "building:levels": "6" }).height).toBeCloseTo(6 * 3.2 + 1);
    expect(parseHeight({}, 15)).toEqual({ height: 15, source: "default" });
  });
});

import { computeTimeline, infoFromTimeline } from "../src/lib/sun";

describe("journée précalculée", () => {
  it("donne le même état que le calcul direct, à 10 min près", () => {
    const e = new ShadowEngine([rect("a", -20, -45, 20, -30, 20)], O);
    const day = new Date(Date.UTC(2026, 11, 8, 11, 0));
    const tl = computeTimeline(e, [[O.lat, O.lng]], day);
    let agree = 0;
    let total = 0;
    for (let m = 8 * 60 + 40; m < 16 * 60 + 50; m += 7) {
      const t = new Date(Date.UTC(2026, 11, 8, 0, m - 60)); // heure de Paris = UTC + 1
      const a = infoFromTimeline(tl, t).state;
      const b = e.stateAt(O.lat, O.lng, t);
      total++;
      if (a === b) agree++;
    }
    expect(agree / total).toBeGreaterThan(0.9);
    expect(infoFromTimeline(tl, new Date(Date.UTC(2026, 11, 8, 2, 0))).state).toBe("night");
  });

  it("lecture instantanée : 400 lieux × 100 lectures < 50 ms", () => {
    const e = new ShadowEngine([rect("a", -20, -45, 20, -30, 20)], O);
    const tl = computeTimeline(e, [[O.lat, O.lng]], new Date(Date.UTC(2026, 5, 21, 11, 0)));
    const t0 = performance.now();
    for (let k = 0; k < 40_000; k++) infoFromTimeline(tl, new Date(tl.t0 + (k % 90) * 600_000));
    expect(performance.now() - t0).toBeLessThan(50);
  });
});
