import { describe, expect, it } from "vitest";
import { goldenHour, lastSun, seesSunset } from "../src/lib/sunset";
import type { Timeline } from "../src/lib/sun";

const STEP = 10 * 60_000;
const tl = (codes: number[], shares?: number[]): Timeline => ({
  t0: 0,
  stepMs: STEP,
  states: Uint8Array.from(codes),
  shares: Float32Array.from(shares ?? codes.map((c) => (c === 2 ? 1 : 0))),
});

describe("coucher de soleil", () => {
  it("trouve le dernier instant au soleil", () => {
    expect(lastSun(tl([2, 2, 1, 1]))).toBe(STEP);
    expect(lastSun(tl([1, 1, 1]))).toBeNull();
  });

  it("garde les lieux au soleil dans la dernière heure avant le coucher", () => {
    expect(seesSunset(tl([2, 2, 2, 2, 2, 2, 2, 2]))).toBe(true);
    expect(seesSunset(tl([2, 2, 1, 1, 1, 1, 1, 1]))).toBe(true); // dernier soleil 60 min avant la fin
    expect(seesSunset(tl([2, 1, 1, 1, 1, 1, 1, 1]))).toBe(false);
    // Parc : il faut une part suffisante au soleil.
    expect(seesSunset(tl([2, 2, 2, 2, 2, 2, 2, 2], [1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1]), 0.25)).toBe(false);
  });

  it("propose 1 h avant le coucher, aujourd'hui ou demain", () => {
    const today = new Date("2026-12-23T16:58:00");
    const tomorrow = new Date("2026-12-24T16:59:00");
    expect(goldenHour(new Date("2026-12-23T10:00:00"), today, tomorrow)).toEqual(new Date("2026-12-23T15:58:00"));
    expect(goldenHour(new Date("2026-12-23T16:40:00"), today, tomorrow)).toBeNull();
    expect(goldenHour(new Date("2026-12-23T18:00:00"), today, tomorrow)).toEqual(new Date("2026-12-24T15:59:00"));
  });
});
