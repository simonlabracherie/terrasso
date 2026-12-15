import { describe, expect, it } from "vitest";
import { FOUNTAIN_LABEL, fountainGroup, fountainLabel, parseFountains, parseOsmBenches, spotsFromFile, SPOTS_VERSION, type SpotsFile } from "../src/lib/spots";
import { HORIZON } from "../src/lib/horizon";
import { parkColor } from "../src/lib/outdoor";

describe("bancs et fontaines", () => {
  it("fontaines Eau de Paris : type, disponibilité, motif", () => {
    const f = parseFountains([
      { type_objet: "FONTNE_WALLACE", dispo: "OUI", motif_ind: "null", voie: "PLACE DUPLEIX", geo_point_2d: { lon: 2.2954, lat: 48.8512 } },
      { type_objet: "FONTAINE_BOIS", dispo: "NON", motif_ind: "APP SANS EAU", voie: "PARC DE BELLEVILLE", geo_point_2d: { lon: 2.3857, lat: 48.8713 } },
      { type_objet: "FONTAINE_BOIS", dispo: "OUI" }, // sans position : ignorée
    ]);
    expect(f).toEqual([
      { lat: 48.8512, lng: 2.2954, type: "FONTNE_WALLACE", available: true, place: "PLACE DUPLEIX" },
      { lat: 48.8713, lng: 2.3857, type: "FONTAINE_BOIS", available: false, reason: "APP SANS EAU", place: "PARC DE BELLEVILLE" },
    ]);
    expect(fountainLabel("FONTNE_WALLACE")).toBe("Fontaine Wallace");
    expect(fountainLabel("INCONNU")).toBe("Fontaine à boire");
  });

  it("bancs OSM : nœuds et voies (centre)", () => {
    expect(
      parseOsmBenches([
        { type: "node", lat: 48.85, lon: 2.35 },
        { type: "way", center: { lat: 48.86, lon: 2.36 } },
        { type: "way" },
      ]),
    ).toEqual([{ lat: 48.85, lng: 2.35 }, { lat: 48.86, lng: 2.36 }]);
  });

  it("fichier compact : bancs puis fontaines, index des profils dans l'ordre", () => {
    const file: SpotsFile = {
      version: SPOTS_VERSION,
      generatedAt: "",
      horizon: { ...HORIZON, eyeHeight: 1.2, maxDistance: 400 },
      benches: [48.85, 2.35, 48.86, 2.36],
      fountains: [{ lat: 48.87, lng: 2.37, type: "FONTNE_WALLACE", available: true }],
      hz: "",
      stats: {},
    };
    const s = spotsFromFile(file);
    expect(s.map((x) => [x.kind, x.hzIndex])).toEqual([["bench", 0], ["bench", 1], ["fountain", 2]]);
    expect(s[2].fountain?.type).toBe("FONTNE_WALLACE");
  });
});

describe("groupes de fontaines", () => {
  it("range chaque type connu dans un groupe, les rares dans « Autres »", () => {
    expect(fountainGroup("FONTNE_WALLACE")).toBe("wallace");
    expect(fountainGroup("FTNE_PETILLANTE")).toBe("sparkling");
    expect(fountainGroup("FONTAINE_BOIS")).toBe("park");
    expect(fountainGroup("FONTAINE_ALBIEN")).toBe("other");
    expect(fountainGroup("TYPE_INCONNU")).toBe("other");
    const groups = new Set(Object.keys(FOUNTAIN_LABEL).map(fountainGroup));
    expect(groups.size).toBe(4);
  });
});

describe("couleur des parcs", () => {
  it("indigo à l'ombre, orange au soleil, sans brun au milieu", () => {
    expect(parkColor({ state: "shade", exposure: "shade", sunShare: 0, minutesUntilChange: null })).toBe("#4b5bb0");
    expect(parkColor({ state: "sun", exposure: "sun", sunShare: 1, minutesUntilChange: null })).toBe("#ffa600");
    expect(parkColor({ state: "night", minutesUntilChange: null })).toBe("#1f2547");
    const mid = parkColor({ state: "sun", exposure: "sun", sunShare: 0.5, minutesUntilChange: null });
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(mid.slice(i, i + 2), 16));
    // Ni brun (r > g > b, sombre) : luminosité élevée
    expect((r + g + b) / 3).toBeGreaterThan(150);
  });
});
