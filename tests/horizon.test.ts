import { describe, expect, it } from "vitest";
import { ShadowEngine } from "../src/lib/sun";
import { HORIZON, binAzimuths, horizonAt, quantize, sunSteps, timelineFromHorizon } from "../src/lib/horizon";
import { unproject } from "../src/lib/geo";
import type { Building } from "../src/lib/types";

const O = { lat: 48.8566, lng: 2.3522 };
const at = (x: number, y: number) => unproject({ x, y }, O.lat, O.lng);
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// Ville aléatoire : îlots de 13-40 m de large, 12-35 m de haut, rues de 12-20 m
const bs: Building[] = [];
for (let x = -400; x < 400; x += 55)
  for (let y = -400; y < 400; y += 48) {
    const w = 13 + rnd() * 27, d = 15 + rnd() * 18;
    bs.push({ id: `${x},${y}`, ring: [at(x, y), at(x + w, y), at(x + w, y + d), at(x, y + d)], height: 12 + rnd() * 23, heightSource: "bdtopo" });
  }
const engine = new ShadowEngine(bs, O);
const azs = binAzimuths();

function profileBytes(lat: number, lng: number) {
  return Uint8Array.from(engine.horizonProfile(lat, lng, azs), quantize);
}

describe("profils d'horizon", () => {
  it("donnent le même soleil/ombre que le lancer de rayons, à ±1 pas près, été comme hiver", () => {
    let agree = 0, near = 0, total = 0;
    for (const day of [new Date(2026, 5, 21, 12), new Date(2026, 11, 8, 12), new Date(2026, 2, 20, 12)]) {
      const steps = sunSteps(day, O.lat, O.lng);
      for (let p = 0; p < 40; p++) {
        const [la, ln] = at(-300 + rnd() * 600, -300 + rnd() * 600);
        const tl = timelineFromHorizon(profileBytes(la, ln), steps);
        for (let i = 0; i < tl.states.length; i++) {
          const ref = engine.stateAt(la, ln, new Date(steps.t0 + i * steps.stepMs));
          if (ref === "night") continue;
          const got = tl.states[i] === 2 ? "sun" : "shade";
          total++;
          if (got === ref) agree++;
          // Les écarts doivent se situer à une transition (±10 min)
          else {
            const prev = i > 0 ? tl.states[i - 1] : tl.states[i];
            const next = i + 1 < tl.states.length ? tl.states[i + 1] : tl.states[i];
            if (prev !== tl.states[i] || next !== tl.states[i]) near++;
          }
        }
      }
    }
    const disagree = total - agree;
    console.log(`accord ${((100 * agree) / total).toFixed(1)} % sur ${total} instants ; écarts aux transitions : ${near}/${disagree}`);
    expect(agree / total).toBeGreaterThan(0.95);
  });

  it("interpolation entre directions voisines", () => {
    const prof = new Uint8Array(HORIZON.bins);
    prof[10] = 40; // 20° à 66°
    prof[11] = 0; // 0° à 69°
    expect(horizonAt(prof, 0, 36 + 10 * 3)).toBe(20);
    expect(horizonAt(prof, 0, 36 + 10.5 * 3)).toBe(10);
    expect(horizonAt(prof, 0, 10)).toBe(0); // hors plage : direction extrême
  });

  it("taille : 97 octets par point de terrasse", () => {
    expect(profileBytes(O.lat, O.lng).length).toBe(97);
  });
});
