import { describe, expect, it } from "vitest";
import { decodeTimeline, encodeTimeline, samplesFromRing } from "../src/lib/dataset";
import { ShadowEngine, computeTimeline } from "../src/lib/sun";
import { unproject } from "../src/lib/geo";
import type { Building } from "../src/lib/types";

const O = { lat: 48.8566, lng: 2.3522 };
const at = (x: number, y: number) => unproject({ x, y }, O.lat, O.lng);
const rect = (x0: number, y0: number, x1: number, y1: number, h: number): Building => ({
  id: "b",
  ring: [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)],
  height: h,
  heightSource: "bdtopo",
});

describe("format du serveur nocturne", () => {
  const e = new ShadowEngine([rect(-30, 0, 30, 15, 20), rect(-30, -40, 30, -25, 25)], O);
  const [tl, tg] = at(0, -2);
  const shape = e.terraceShape(tl, tg, 10, 2.5);

  it("les points recalculés depuis le rectangle publié sont ceux du moteur", () => {
    const s = samplesFromRing(shape.ring);
    s.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(shape.samples[i][0], 9);
      expect(p[1]).toBeCloseTo(shape.samples[i][1], 9);
    });
  });

  it("encodage d'une journée sans perte d'état, part de soleil à 1/63 près", () => {
    const day = new Date(2026, 5, 21, 12);
    const t = computeTimeline(e, shape.samples, day);
    const back = decodeTimeline(encodeTimeline(t), 10);
    expect(back.t0).toBe(t.t0);
    expect([...back.states]).toEqual([...t.states]);
    back.shares.forEach((x, i) => expect(Math.abs(x - t.shares[i])).toBeLessThan(1 / 63));
    expect(new Set(back.states).size).toBeGreaterThan(1); // la journée alterne ombre et soleil
  });
});
