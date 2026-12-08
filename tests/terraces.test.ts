import { describe, expect, it } from "vitest";
import { isTerraceType, matchTerraces, parseRecords } from "../src/lib/parisTerraces";
import { ShadowEngine } from "../src/lib/sun";
import { project, unproject } from "../src/lib/geo";
import type { Building, Venue } from "../src/lib/types";

const O = { lat: 48.8566, lng: 2.3522 };
const at = (x: number, y: number) => unproject({ x, y }, O.lat, O.lng);

function rect(id: string, x0: number, y0: number, x1: number, y1: number, height: number): Building {
  return { id, ring: [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)], height, heightSource: "height" };
}

describe("open data terrasses", () => {
  it("filtre les typologies et lit les deux formats de point", () => {
    expect(isTerraceType("TERRASSE OUVERTE")).toBe(true);
    expect(isTerraceType("CONTRE-TERRASSE ESTIVALE SUR VOIE PIÉTONNE")).toBe(true);
    expect(isTerraceType("ETALAGE")).toBe(false);
    const ts = parseRecords([
      { typologie: "TERRASSE OUVERTE", nom_enseigne: "LE COMPTOIR", longueur: 8, largeur: "2,5", geo_point_2d: { lon: 2.35, lat: 48.85 } },
      { typologie: "TERRASSE FERMEE", longueur: 5, largeur: 2, geo_point_2d: [48.86, 2.34] },
      { typologie: "ETALAGE", longueur: 3, largeur: 1, geo_point_2d: { lon: 2.35, lat: 48.85 } },
    ]);
    expect(ts).toHaveLength(2);
    expect(ts[0]).toMatchObject({ name: "LE COMPTOIR", length: 8, width: 2.5, lat: 48.85, lng: 2.35, closed: false });
    expect(ts[1]).toMatchObject({ lat: 48.86, lng: 2.34, closed: true });
  });

  it("rattache par enseigne, ou par proximité immédiate", () => {
    const [vl, vg] = at(0, 0);
    const [wl, wg] = at(40, 0);
    const venues: Venue[] = [
      { id: "node/1", name: "Le Comptoir", kind: "bar", lat: vl, lng: vg, outdoorSeating: null },
      { id: "node/2", name: "Chez Paul", kind: "restaurant", lat: wl, lng: wg, outdoorSeating: null },
    ];
    const [t1l, t1g] = at(30, -6); // plus proche de Chez Paul mais enseigne « Comptoir »
    const [t2l, t2g] = at(42, -5); // sans enseigne, à 5 m de Chez Paul
    const m = matchTerraces(
      parseRecords([
        { typologie: "TERRASSE OUVERTE", nom_enseigne: "LE COMPTOIR", longueur: 6, largeur: 2, geo_point_2d: { lat: t1l, lon: t1g } },
        { typologie: "TERRASSE OUVERTE", longueur: 6, largeur: 2, geo_point_2d: { lat: t2l, lon: t2g } },
      ]),
      venues,
    );
    expect(m.get("node/1")).toHaveLength(1);
    expect(m.get("node/2")).toHaveLength(1);
  });
});

describe("géométrie de terrasse", () => {
  it("aligne le rectangle sur la façade la plus proche et le place côté rue", () => {
    // Façade horizontale (est-ouest) au nord de la terrasse : y = 0, bâtiment au-dessus
    const e = new ShadowEngine([rect("b", -30, 0, 30, 15, 20)], O);
    const [tl, tg] = at(0, -2);
    const sh = e.terraceShape(tl, tg, 10, 2);
    const pts = sh.ring.map(([la, ln]) => project(la, ln, O.lat, O.lng));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(10, 0); // longueur le long de la façade
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(2, 0);
    expect(sh.samples).toHaveLength(6);
  });

  it("part au soleil : terrasse côté sud d'un immeuble, au soleil à midi en juin", () => {
    const e = new ShadowEngine([rect("b", -30, 0, 30, 15, 20)], O);
    const [tl, tg] = at(0, -2);
    const sh = e.terraceShape(tl, tg, 10, 2);
    const r = e.shareAt(sh.samples, new Date(Date.UTC(2026, 5, 21, 11, 50)));
    expect(r.state).toBe("sun");
    expect(r.share).toBe(1);
    // Terrasse au pied de la façade nord d'un immeuble : à l'ombre en décembre
    const e2 = new ShadowEngine([rect("b", -30, -15, 30, 0, 20)], O);
    const [ul, ug] = at(0, 2);
    const sh2 = e2.terraceShape(ul, ug, 10, 2);
    expect(e2.shareAt(sh2.samples, new Date(Date.UTC(2026, 11, 8, 11, 45))).state).toBe("shade");
  });
});
