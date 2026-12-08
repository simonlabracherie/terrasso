import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, samplesFromRing } from "../src/lib/dataset";
import { ShadowEngine } from "../src/lib/sun";
import { HORIZON, binAzimuths, quantize, sunSteps, timelineFromHorizon } from "../src/lib/horizon";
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

  it("profil publié (base64) → journée identique au profil d'origine, n'importe quel jour", () => {
    const bytes = new Uint8Array(3 * HORIZON.bins);
    shape.samples.forEach(([la, ln], k) =>
      e.horizonProfile(la, ln, binAzimuths()).forEach((d, i) => (bytes[k * HORIZON.bins + i] = quantize(d))),
    );
    const back = base64ToBytes(bytesToBase64(bytes));
    expect([...back]).toEqual([...bytes]);
    for (const day of [new Date(2026, 5, 21, 12), new Date(2027, 2, 3, 12)]) {
      const steps = sunSteps(day, O.lat, O.lng);
      const tl = timelineFromHorizon(back, steps);
      expect(new Set(tl.states).size).toBeGreaterThan(1); // alterne ombre et soleil
    }
  });
});
