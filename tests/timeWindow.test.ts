import { describe, expect, it } from "vitest";
import { dayLabel, dayStretches, midnightPct, offsetOf, timeAtOffset, WINDOW_MIN } from "../src/lib/timeWindow";

const at = (s: string) => new Date(s);

describe("fenêtre du curseur temporel", () => {
  const now = at("2026-06-20T21:37:00");

  it("ne remonte pas avant maintenant et s'arrête à + 24 h", () => {
    expect(offsetOf(now, at("2026-06-20T20:00:00"))).toBe(0);
    expect(offsetOf(now, at("2026-06-22T12:00:00"))).toBe(WINDOW_MIN);
    expect(timeAtOffset(now, 0)).toBeNull();
    expect(timeAtOffset(now, WINDOW_MIN)!.getTime()).toBeLessThanOrEqual(now.getTime() + WINDOW_MIN * 60_000);
  });

  it("cale l'heure sur le quart d'heure et passe au lendemain après minuit", () => {
    expect(timeAtOffset(now, 60)).toEqual(at("2026-06-20T22:30:00"));
    const t = timeAtOffset(now, 180)!;
    expect(t).toEqual(at("2026-06-21T00:30:00"));
    expect(dayLabel(now, t)).toBe("Demain");
    expect(dayLabel(now, now)).toBe("Aujourd'hui");
  });

  it("place minuit et les plages de jour dans la fenêtre", () => {
    expect(midnightPct(now)).toBeCloseTo((143 / 1440) * 100, 5);
    // Lever 6 h, coucher 22 h chaque jour : 21:37 à 22:00 aujourd'hui, puis 6 h à 21:37 demain.
    const st = (d: Date) => {
      const r = new Date(d), s = new Date(d);
      r.setHours(6, 0, 0, 0);
      s.setHours(22, 0, 0, 0);
      return { sunrise: r, sunset: s };
    };
    const [a, b] = dayStretches(now, st);
    expect(a[0]).toBe(0);
    expect(a[1]).toBeCloseTo((23 / 1440) * 100, 5);
    expect(b[0]).toBeCloseTo(((143 + 360) / 1440) * 100, 5);
    expect(b[1]).toBe(100);
  });
});
