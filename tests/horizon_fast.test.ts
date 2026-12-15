import { describe, expect, it } from "vitest";
import { ShadowEngine } from "../src/lib/sun";
import { binAzimuths } from "../src/lib/horizon";
import { pointInPolygon, project, raySegment, unproject } from "../src/lib/geo";
import type { Building } from "../src/lib/types";

/** Référence : l'algorithme d'origine, chaque bâtiment testé dans toutes les directions. */
function bruteProfile(bs: Building[], O: { lat: number; lng: number }, lat: number, lng: number, azs: number[], eye = 1.2, R = 400) {
  const o = project(lat, lng, O.lat, O.lng);
  const local: { pts: { x: number; y: number }[]; h: number }[] = [];
  for (const b of bs) {
    const h = b.height - eye;
    if (h <= 0) continue;
    const pts = b.ring.map(([la, ln]) => project(la, ln, O.lat, O.lng)).map((p) => ({ x: p.x - o.x, y: p.y - o.y }));
    if (pointInPolygon({ x: 0, y: 0 }, pts)) continue;
    local.push({ pts, h });
  }
  return azs.map((az) => {
    const r = (az * Math.PI) / 180;
    const d = { x: Math.sin(r), y: Math.cos(r) };
    let best = 0;
    for (const { pts, h } of local) {
      let tmin = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const t = raySegment(d, pts[i], pts[(i + 1) % pts.length]);
        if (t !== null && t < tmin) tmin = t;
      }
      if (tmin <= R) best = Math.max(best, (Math.atan(h / Math.max(tmin, 0.5)) * 180) / Math.PI);
    }
    return best;
  });
}

describe("profil d'horizon accéléré", () => {
  const O = { lat: 48.8566, lng: 2.3522 };
  const at = (x: number, y: number) => unproject({ x, y }, O.lat, O.lng);
  const azs = binAzimuths();

  it("donne le même profil que le test exhaustif, bâtiments irréguliers compris", () => {
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const bs: Building[] = [];
    for (let i = 0; i < 600; i++) {
      // Polygones irréguliers (5 à 9 sommets), proches, allongés, parfois croisés
      const cx = -350 + rnd() * 700, cy = -350 + rnd() * 700, rad = 4 + rnd() * 30, n = 5 + Math.floor(rnd() * 5);
      const ring = Array.from({ length: n }, (_, k) => {
        const a = (2 * Math.PI * k) / n + rnd() * 0.3;
        const rr = rad * (0.5 + rnd());
        return at(cx + Math.cos(a) * rr * (1 + 2 * rnd()), cy + Math.sin(a) * rr);
      });
      bs.push({ id: String(i), ring, height: 6 + rnd() * 40, heightSource: "bdtopo" });
    }
    const engine = new ShadowEngine(bs, O);
    for (let p = 0; p < 80; p++) {
      const [la, ln] = at(-250 + rnd() * 500, -250 + rnd() * 500);
      const ref = bruteProfile(bs, O, la, ln, azs);
      Array.from(engine.horizonProfile(la, ln, azs)).forEach((g, i) => expect(g).toBeCloseTo(ref[i], 4));
    }
  });

  it("bâtiment en U qui entoure le point sur plus de 180°", () => {
    // Cour ouverte au sud : le point (0, 0) est dans la cour, hors du bâtiment.
    const U = [at(-30, -10), at(-20, -10), at(-20, 20), at(20, 20), at(20, -10), at(30, -10), at(30, 30), at(-30, 30)];
    const bs: Building[] = [{ id: "U", ring: U, height: 25, heightSource: "bdtopo" }];
    const engine = new ShadowEngine(bs, O);
    const ref = bruteProfile(bs, O, O.lat, O.lng, azs);
    const got = Array.from(engine.horizonProfile(O.lat, O.lng, azs));
    got.forEach((g, i) => expect(g).toBeCloseTo(ref[i], 4));
    expect(Math.max(...got.slice(0, 20))).toBeGreaterThan(30); // à l'est (aile droite), masqué
    expect(got[48]).toBe(0); // plein sud (180°), cour ouverte
  });
});
