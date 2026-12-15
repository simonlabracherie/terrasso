import { describe, expect, it } from "vitest";
import { ShadowEngine } from "../src/lib/sun";
import { HORIZON, binAzimuths, horizonAt, quantize, sunSteps } from "../src/lib/horizon";
import { pointInPolygon, project, unproject } from "../src/lib/geo";
import {
  PARK_MAX_POINTS,
  PARK_MIN_POINTS,
  fmtDayHours,
  isOpenAt,
  parkQuantiles,
  parkShareAt,
  parkTimeline,
  parseDayHours,
  parseFreshSpaces,
  parseGreenSpaces,
  parsePeriod,
  polygonsArea,
  samplePolygons,
  shareFromQuantiles,
  simplifyRing,
  titleCase,
  type Polygon,
} from "../src/lib/parks";
import type { Building } from "../src/lib/types";

const O = { lat: 48.8566, lng: 2.3522 };
const at = (x: number, y: number) => unproject({ x, y }, O.lat, O.lng);
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)];
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Parcs synthétiques, dans des trous de la ville. */
const PARKS: { name: string; polys: Polygon[] }[] = [
  { name: "square 60 × 60", polys: [[rect(-30, -30, 30, 30)]] },
  { name: "jardin 160 × 110", polys: [[rect(150, -200, 310, -90)]] },
  { name: "promenade 25 × 320", polys: [[rect(-320, 120, -295, 440)]] },
  { name: "parc en L avec un trou", polys: [[[at(100, 100), at(300, 100), at(300, 180), at(180, 180), at(180, 330), at(100, 330), at(100, 100)], rect(120, 120, 160, 160)]] },
  { name: "petit square 18 × 14", polys: [[rect(-200, -250, -182, -236)]] },
];

// Ville aléatoire autour des parcs : îlots de 13-40 m, 12-35 m de haut.
const bs: Building[] = [];
for (let x = -500; x < 500; x += 55)
  for (let y = -500; y < 500; y += 48) {
    const w = 13 + rnd() * 27, d = 15 + rnd() * 18;
    const ring = [at(x, y), at(x + w, y), at(x + w, y + d), at(x, y + d)];
    const c = project(...at(x + w / 2, y + d / 2), O.lat, O.lng);
    const inPark = PARKS.some(({ polys }) =>
      polys.some((p) => [{ x, y }, { x: x + w, y }, { x, y: y + d }, { x: x + w, y: y + d }, c].some((q) => pointInPolygon(q, p[0].map(([la, ln]) => project(la, ln, O.lat, O.lng))))),
    );
    if (!inPark) bs.push({ id: `${x},${y}`, ring, height: 12 + rnd() * 23, heightSource: "bdtopo" });
  }
const engine = new ShadowEngine(bs, O);
const azs = binAzimuths();

function profiles(pts: [number, number][]) {
  const bytes = new Uint8Array(pts.length * HORIZON.bins);
  pts.forEach(([la, ln], k) => engine.horizonProfile(la, ln, azs).forEach((deg, i) => (bytes[k * HORIZON.bins + i] = quantize(deg))));
  return bytes;
}

describe("parcs : part au soleil par quantiles", () => {
  it("approche le calcul exact point par point à moins de 5 points de pourcentage en moyenne", () => {
    const days = [new Date(2026, 5, 21, 12), new Date(2026, 11, 8, 12), new Date(2026, 2, 20, 12), new Date(2026, 8, 15, 12)];
    let all = 0, n = 0;
    for (const park of PARKS) {
      const pts = samplePolygons(park.polys);
      const prof = profiles(pts);
      const hq = parkQuantiles(prof);
      let err = 0, m = 0, maxErr = 0;
      for (const day of days) {
        const steps = sunSteps(day, O.lat, O.lng);
        for (let i = 0; i < steps.alt.length; i++) {
          const alt = steps.alt[i], az = steps.az[i];
          if (alt <= 0) continue;
          let sun = 0;
          for (let s = 0; s < pts.length; s++) if (alt > horizonAt(prof, s * HORIZON.bins, az)) sun++;
          const exact = sun / pts.length;
          const e = Math.abs(parkShareAt(hq, az, alt) - exact);
          err += e;
          maxErr = Math.max(maxErr, e);
          m++;
        }
      }
      console.log(`${park.name} : ${pts.length} points, écart moyen ${((100 * err) / m).toFixed(2)} pts, max ${(100 * maxErr).toFixed(1)} pts`);
      expect(err / m).toBeLessThan(0.05);
      all += err;
      n += m;
    }
    expect(all / n).toBeLessThan(0.05);
  });

  it("journée : états et parts cohérents", () => {
    const pts = samplePolygons(PARKS[1].polys);
    const hq = parkQuantiles(profiles(pts));
    const steps = sunSteps(new Date(2026, 5, 21, 12), O.lat, O.lng);
    const tl = parkTimeline(hq, steps);
    expect(tl.states.length).toBe(steps.alt.length);
    for (let i = 0; i < tl.states.length; i++) {
      expect(tl.shares[i]).toBeGreaterThanOrEqual(0);
      expect(tl.shares[i]).toBeLessThanOrEqual(1);
      if (steps.alt[i] > 0) expect(tl.states[i]).toBe(tl.shares[i] >= 0.5 ? 2 : 1);
    }
  });

  it("terrain dégagé : soleil partout dès que le soleil est levé", () => {
    const hq = new Uint8Array(9 * HORIZON.bins); // tous les quantiles à 0°
    expect(shareFromQuantiles(hq, 30, 1)).toBe(1);
    expect(parkShareAt(hq, 180, 0)).toBe(0);
  });

  it("ex aequo : palier à la bonne hauteur", () => {
    const hq = new Uint8Array(9 * HORIZON.bins);
    // 50 % des points dégagés (0°), 50 % masqués jusqu'à 40° (octet 80)
    for (let q = 5; q < 9; q++) hq[q * HORIZON.bins + 20] = 80; // q10…q50 = 0°, q60…q90 = 40°
    expect(shareFromQuantiles(hq, 20, 20)).toBeGreaterThanOrEqual(0.5);
    expect(shareFromQuantiles(hq, 20, 20)).toBeLessThan(0.6);
    expect(shareFromQuantiles(hq, 20, 100)).toBe(1);
  });
});

describe("parcs : échantillonnage et emprises", () => {
  it("au moins 5 points, au plus 400, tous dans l'emprise et hors des trous", () => {
    const tiny = samplePolygons([[rect(0, 0, 9, 7)]]);
    expect(tiny.length).toBeGreaterThanOrEqual(PARK_MIN_POINTS);
    const huge = samplePolygons([[rect(0, 0, 900, 600)]]);
    expect(huge.length).toBe(PARK_MAX_POINTS);
    const L = PARKS[3].polys;
    const pts = samplePolygons(L);
    const outer = L[0][0].map(([la, ln]) => project(la, ln, O.lat, O.lng));
    const hole = L[0][1].map(([la, ln]) => project(la, ln, O.lat, O.lng));
    for (const [la, ln] of pts) {
      const p = project(la, ln, O.lat, O.lng);
      expect(pointInPolygon(p, outer)).toBe(true);
      expect(pointInPolygon(p, hole)).toBe(false);
    }
  });

  it("grille de 15 m : environ une case de 225 m² par point", () => {
    const pts = samplePolygons([[rect(0, 0, 150, 90)]]);
    expect(pts.length).toBeGreaterThanOrEqual(55);
    expect(pts.length).toBeLessThanOrEqual(66);
  });

  it("surface et simplification", () => {
    expect(polygonsArea([[rect(0, 0, 100, 50)]])).toBeCloseTo(5000, -1);
    expect(polygonsArea(PARKS[3].polys)).toBeCloseTo(200 * 80 + 80 * 150 - 40 * 40, -2);
    const wiggly = [at(0, 0), at(50, 0.2), at(100, 0), at(100, 100), at(50, 100.3), at(0, 100), at(0, 0)] as [number, number][];
    expect(simplifyRing(wiggly).length).toBe(5);
  });
});

describe("parcs : horaires", () => {
  it("lit les formats de la Ville", () => {
    expect(parseDayHours("08h00 - 17h45")).toEqual([[480, 1065]]);
    expect(parseDayHours("00:00 - 23:59")).toEqual([[0, 1440]]);
    expect(parseDayHours("08h00 - 12h00 / 14h00 - 17h30")).toEqual([[480, 720], [840, 1050]]);
    expect(parseDayHours("14h-19h00")).toEqual([[840, 1140]]);
    expect(parseDayHours("-")).toEqual([]);
    expect(parseDayHours(null)).toBeNull();
    expect(fmtDayHours("08h00 - 17h45")).toBe("8 h - 17 h 45");
    expect(fmtDayHours("00h00 - 23h59")).toBe("24 h/24");
  });

  it("ouvert ou fermé selon le jour et l'heure", () => {
    const week = ["08h00 - 17h00", "08h00 - 17h00", "08h00 - 17h00", "08h00 - 17h00", "08h00 - 17h00", "09h30 - 17h00", "-"];
    const h = { week };
    expect(isOpenAt(h, new Date(2026, 11, 14, 10, 0))).toBe(true); // lundi 10 h
    expect(isOpenAt(h, new Date(2026, 11, 14, 17, 0))).toBe(false); // lundi 17 h
    expect(isOpenAt(h, new Date(2026, 11, 19, 9, 0))).toBe(false); // samedi 9 h
    expect(isOpenAt(h, new Date(2026, 11, 20, 12, 0))).toBe(false); // dimanche « - »
    expect(isOpenAt({ open24: true }, new Date())).toBe(true);
    // Horaires d'une période passée : on ne sait pas
    const summer = { week: ["00h00 - 23h59", null, null, null, null, null, null], period: "du 01/05/26 au 31/08/26" };
    expect(isOpenAt(summer, new Date(2026, 6, 6, 12))).toBe(true); // lundi 6 juillet
    expect(isOpenAt(summer, new Date(2026, 11, 14, 12))).toBeNull(); // lundi 14 décembre
    expect(isOpenAt({ ...h, period: "du 25/10/26 au 28/02/27" }, new Date(2027, 1, 28, 10))).toBe(false); // dimanche 28 février, fin incluse
    expect(parsePeriod("à partir du 07/06/22")?.from).toEqual(new Date(2022, 5, 7));
    expect(parsePeriod("Accès libre")).toBeNull();
    expect(isOpenAt(undefined, new Date())).toBeNull();
    expect(isOpenAt({ week: [null, null, null, null, null, null, null] }, new Date())).toBeNull();
  });
});

describe("parcs : lecture des jeux Ville de Paris", () => {
  const geom = { type: "Feature", geometry: { type: "Polygon", coordinates: [[[2.37, 48.88], [2.371, 48.88], [2.371, 48.881], [2.37, 48.881], [2.37, 48.88]]] } };
  it("espaces_verts : garde les promenades ouvertes, écarte talus, jardinières, périphérique", () => {
    const rows = [
      { nsq_espace_vert: 655, nom_ev: "JARDIN LUC HOFFMANN", type_ev: "Promenades ouvertes", categorie: "Jardin", adresse_numero: 10, adresse_typevoie: "RUE DU", adresse_libellevoie: "MAROC", ouvert_ferme: "Non", geom },
      { nsq_espace_vert: 1, nom_ev: "TALUS X", type_ev: "Promenades ouvertes", categorie: "Talus", geom },
      { nsq_espace_vert: 2, nom_ev: "JARDINIERE Y", type_ev: "Végétalisation d'espace public", categorie: "Jardiniere", geom },
      { nsq_espace_vert: 3, nom_ev: "SQUARE DU PERIPHERIQUE", type_ev: "Promenades ouvertes", categorie: "Square", geom },
      { nsq_espace_vert: 4, nom_ev: "BOIS DE VINCENNES", type_ev: "Bois", categorie: "Bois", geom },
    ];
    const g = parseGreenSpaces(rows);
    expect(g.map((x) => x.name)).toEqual(["Jardin Luc Hoffmann"]);
    expect(g[0].address).toBe("10 Rue du Maroc");
    expect(g[0].polygons[0][0][0]).toEqual([48.88, 2.37]);
  });

  it("îlots de fraîcheur : horaires, 24 h/24, végétation haute", () => {
    const [f] = parseFreshSpaces([
      { identifiant: "ID1", nsq_espace_vert: "655", nom: "Jardin Luc Hoffmann", type: "Promenades ouvertes", ouvert_24h: "Non", horaires_periode: "du 25/10/26 au 28/02/27", horaires_lundi: "08h00 - 17h00", horaires_mardi: "null", indice_veget_sup8m_2024: 0.4, geo_shape: geom },
    ]);
    expect(f.nsq).toBe("655");
    expect(f.hours.week?.[0]).toBe("08h00 - 17h00");
    expect(f.hours.week?.[1]).toBeNull();
    expect(f.hours.open24).toBeUndefined();
    expect(f.vegHigh).toBe(0.4);
    expect(titleCase("JARDIN DE LA PLACE D'ITALIE")).toBe("Jardin de la Place d'Italie");
    expect(titleCase("JARDIN DE LA PLACE JEAN-PAUL II")).toBe("Jardin de la Place Jean-Paul II");
    expect(titleCase("SQUARE LOUIS XIV")).toBe("Square Louis XIV");
    expect(titleCase("SQUARE VIVIANI")).toBe("Square Viviani");
    expect(titleCase("PLACE DE L' HOTEL DE VILLE")).toBe("Place de l'Hotel de Ville");
  });
});
