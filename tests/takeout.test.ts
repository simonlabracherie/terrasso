import { describe, expect, it } from "vitest";
import { VenueMatcher, coordsFromMapsUrl, parseCSV, parseTakeoutCSV, parseTakeoutJSON } from "../src/lib/takeout";
import type { Venue } from "../src/lib/types";

const venues: Venue[] = [
  { id: "node/1", name: "Le Comptoir Général", kind: "bar", lat: 48.8718, lng: 2.3653, outdoorSeating: true },
  { id: "node/2", name: "Café de Flore", kind: "cafe", lat: 48.8541, lng: 2.3326, outdoorSeating: true },
  { id: "node/3", name: "Les Deux Magots", kind: "cafe", lat: 48.854, lng: 2.3333, outdoorSeating: true },
];

describe("parseCSV", () => {
  it("gère guillemets, virgules et sauts de ligne", () => {
    const rows = parseCSV('Title,Note,URL\n"Bar, le vrai","dit ""top""\nsur 2 lignes",https://x\n');
    expect(rows).toEqual([
      ["Title", "Note", "URL"],
      ["Bar, le vrai", 'dit "top"\nsur 2 lignes', "https://x"],
    ]);
  });
});

describe("coordsFromMapsUrl", () => {
  it("extrait !3d!4d, @lat,lng et q=", () => {
    expect(coordsFromMapsUrl("https://www.google.com/maps/place/X/@48.85,2.33,17z/data=!3d48.8541!4d2.3326")).toEqual({ lat: 48.8541, lng: 2.3326 });
    expect(coordsFromMapsUrl("https://www.google.com/maps/@48.871,2.365,15z")).toEqual({ lat: 48.871, lng: 2.365 });
    expect(coordsFromMapsUrl("https://maps.google.com/?q=48.1,2.2")).toEqual({ lat: 48.1, lng: 2.2 });
    expect(coordsFromMapsUrl("https://www.google.com/maps/place/Foo/data=!4m2!3m1!1s0x47e6:0xabc")).toBeNull();
  });
});

describe("Takeout", () => {
  it("CSV de liste enregistrée", () => {
    const l = parseTakeoutCSV(
      "Saved/Terrasses à tester.csv",
      "Title,Note,URL,Tags,Comment\nCafé de Flore,,https://www.google.com/maps/place/Caf%C3%A9+de+Flore/data=!4m2!3m1!1s0x47e6,,\nComptoir Général,à faire,https://www.google.com/maps/place/x/data=!3d48.8719!4d2.3652,,\n",
    );
    expect(l.name).toBe("Terrasses à tester");
    expect(l.items).toHaveLength(2);
    expect(l.items[1]).toMatchObject({ title: "Comptoir Général", lat: 48.8719, lng: 2.3652, note: "à faire" });
  });

  it("Saved Places.json (GeoJSON)", () => {
    const l = parseTakeoutJSON(
      "Saved Places.json",
      JSON.stringify({
        type: "FeatureCollection",
        features: [
          { geometry: { coordinates: [2.3333, 48.854] }, properties: { location: { name: "Les Deux Magots", address: "6 Pl. Saint-Germain" } } },
          { geometry: { coordinates: [0, 0] }, properties: { location: { name: "Inconnu" }, google_maps_url: "http://maps.google.com/?cid=1" } },
        ],
      }),
    );
    expect(l.items[0]).toMatchObject({ title: "Les Deux Magots", lat: 48.854, lng: 2.3333 });
    expect(l.items[1].lat).toBeUndefined();
  });

  it("rapprochement par coordonnées puis par nom", () => {
    const m = new VenueMatcher(venues);
    expect(m.match({ title: "Comptoir Général", lat: 48.8719, lng: 2.3652 })?.id).toBe("node/1");
    expect(m.match({ title: "Café de Flore" })?.id).toBe("node/2");
    expect(m.match({ title: "Deux Magots" })?.id).toBe("node/3");
    expect(m.match({ title: "Nulle Part" })).toBeNull();
  });
});
