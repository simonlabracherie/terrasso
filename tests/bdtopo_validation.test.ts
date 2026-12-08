import { describe, expect, it } from "vitest";
import { heightFrom, inFrance, parseFeatures } from "../src/lib/bdtopo";
import { observationsCSV, validationStats, type Observation } from "../src/lib/validation";

describe("BD TOPO", () => {
  it("hauteur mesurée, sinon étages, sinon défaut", () => {
    expect(heightFrom({ hauteur: 21.4 }, 18)).toEqual({ height: 21.4, source: "bdtopo" });
    expect(heightFrom({ hauteur: null, nombre_d_etages: 5 }, 18)).toEqual({ height: 16, source: "levels" });
    expect(heightFrom({}, 18)).toEqual({ height: 18, source: "default" });
  });

  it("lit MultiPolygon et corrige l'ordre des axes", () => {
    const ring = [[2.35, 48.85], [2.351, 48.85], [2.351, 48.851], [2.35, 48.85]];
    const swapped = ring.map(([a, b]) => [b, a]);
    const bs = parseFeatures(
      [
        { id: "batiment.1", geometry: { type: "MultiPolygon", coordinates: [[ring]] }, properties: { hauteur: 20 } },
        { id: "batiment.2", geometry: { type: "Polygon", coordinates: [swapped] }, properties: { hauteur: 12 } },
      ],
      18,
    );
    expect(bs).toHaveLength(2);
    expect(bs[0].ring[0]).toEqual([48.85, 2.35]);
    expect(bs[1].ring[0]).toEqual([48.85, 2.35]);
    expect(bs[0].heightSource).toBe("bdtopo");
  });

  it("France métropolitaine", () => {
    expect(inFrance({ south: 48.85, west: 2.34, north: 48.86, east: 2.36 })).toBe(true);
    expect(inFrance({ south: 51.5, west: -0.1, north: 51.51, east: 0 })).toBe(false);
  });
});

describe("validation terrain", () => {
  const base = { venueId: "v", venueName: "Bar, \"le\" test", lat: 48.85, lng: 2.35, observedAt: "2026-12-08T12:00:00Z", heightSource: "bdtopo", terraceSource: "paris", defaultHeight: 18 } as const;
  const obs: Observation[] = [
    { ...base, id: "1", predicted: "sun", observed: "sun" },
    { ...base, id: "2", predicted: "sun", observed: "shade" },
    { ...base, id: "3", predicted: "shade", observed: "shade" },
    { ...base, id: "4", predicted: "shade", observed: "shade", heightSource: "tiles" },
    { ...base, id: "5", predicted: "sun", observed: "partial", sunShare: 0.5 },
    { ...base, id: "6", predicted: "night", observed: "shade" },
  ];

  it("matrice de confusion et précision", () => {
    const s = validationStats(obs);
    expect(s.n).toBe(4);
    expect(s.accuracy).toBe(0.75);
    expect(s.cm).toEqual({ sunSun: 1, sunShade: 1, shadeSun: 0, shadeShade: 2 });
    expect(s.partial).toBe(1);
    expect(s.partialOk).toBe(1);
    expect(s.byHeightSource.find((g) => g.k === "tiles")).toEqual({ k: "tiles", n: 1, acc: 1 });
  });

  it("CSV échappé", () => {
    const csv = observationsCSV(obs.slice(0, 1));
    expect(csv.split("\n")[1]).toContain('"Bar, ""le"" test"');
  });
});
