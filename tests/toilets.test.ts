import { describe, expect, it } from "vitest";
import { fmtAddress, fmtToiletHours, parseToilets, toiletOpenAt } from "../src/lib/toilets";

const at = (h: number, m = 0) => new Date(2026, 11, 23, h, m);

describe("toilettes publiques", () => {
  it("lit les enregistrements de la Ville", () => {
    const [t] = parseToilets([
      {
        type: "Sanisette",
        statut: "En service",
        adresse: "27 bd poissonniere",
        arrondissement: "75002",
        horaire: "24/24h",
        acces_pmr: "Oui",
        relais_bebe: "Non",
        geo_point_2d: { lat: 48.87, lon: 2.34 },
      },
      { type: "WC", geo_point_2d: null },
    ]);
    expect(t).toMatchObject({ type: "Sanisette", address: "27 bd Poissonniere, Paris 2e", inService: true, pmr: true, baby: false, lat: 48.87, lng: 2.34 });
  });

  it("met les adresses en forme", () => {
    expect(fmtAddress("6 qu de gesvres", "75004")).toBe("6 quai de Gesvres, Paris 4e");
    expect(fmtAddress("50 rue de rivoli", "75004")).toBe("50 rue de Rivoli, Paris 4e");
    expect(fmtAddress("1 rue saint-martin", "75004")).toBe("1 rue Saint-Martin, Paris 4e");
    expect(fmtAddress("face au 12 av d'italie", "75013")).toBe("face au 12 av d'Italie, Paris 13e");
  });

  it("dit si c'est ouvert à une heure donnée", () => {
    const base = { inService: true };
    expect(toiletOpenAt({ ...base, hours: "24/24h" }, at(3))).toBe(true);
    expect(toiletOpenAt({ ...base, hours: "06h00 - 22h00" }, at(21, 59))).toBe(true);
    expect(toiletOpenAt({ ...base, hours: "06h00 - 22h00" }, at(22))).toBe(false);
    expect(toiletOpenAt({ ...base, hours: "06h00 - 23h59" }, at(23, 59))).toBe(true);
    expect(toiletOpenAt({ ...base, hours: "22h00 - 02h00" }, at(1))).toBe(true);
    expect(toiletOpenAt({ ...base, hours: "Horaires du parc" }, at(12))).toBeNull();
    // Plages de quelques minutes : valeurs par défaut du jeu, illisibles.
    expect(toiletOpenAt({ ...base, hours: "23h57 - 23h58" }, at(12))).toBeNull();
    expect(toiletOpenAt({ inService: false, hours: "24/24h" }, at(12))).toBe(false);
  });

  it("met les horaires en forme", () => {
    expect(fmtToiletHours("24/24h")).toBe("24 h/24");
    expect(fmtToiletHours("06h00 - 22h00")).toBe("6 h à 22 h");
    expect(fmtToiletHours("06h00 - 23h59")).toBe("6 h à minuit");
    expect(fmtToiletHours("08h00 - 16h45")).toBe("8 h à 16 h 45");
    expect(fmtToiletHours("Horaires du parc")).toBe("Horaires du parc");
  });
});
