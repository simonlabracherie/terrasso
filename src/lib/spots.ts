import type { HorizonSpec } from "./horizon";

/**
 * Bancs et fontaines à boire, précalculés par le serveur (scripts/build-paris.ts) dans data/paris/spots.json.
 *
 *  - Bancs : OpenStreetMap (amenity=bench). Le jeu « mobiliers urbains » de la Ville ne distingue pas
 *    les bancs des jardinières et des corbeilles (champ lib_classe vide), il n'est donc pas utilisé.
 *  - Fontaines : Eau de Paris, jeu « fontaines-a-boire » (type, disponibilité, motif d'indisponibilité).
 *
 * Profils d'horizon : un point par banc ou fontaine, HORIZON.bins octets chacun (angle × 2), concaténés
 * dans le champ hz (base64) : d'abord tous les bancs, puis toutes les fontaines, dans l'ordre des tableaux.
 */
export const SPOTS_VERSION = 1;

export type SpotKind = "bench" | "fountain";

export interface DatasetFountain {
  lat: number;
  lng: number;
  /** Type Eau de Paris, ex. FONTNE_WALLACE. */
  type: string;
  available: boolean;
  /** Motif d'indisponibilité, ex. « APP SANS EAU ». */
  reason?: string;
  /** Voie ou lieu, ex. « PARC DE BELLEVILLE ». */
  place?: string;
}

export interface SpotsFile {
  version: number;
  generatedAt: string;
  horizon: HorizonSpec & { eyeHeight: number; maxDistance: number };
  /** Bancs à plat : [lat0, lng0, lat1, lng1, …], 6 décimales. */
  benches: number[];
  fountains: DatasetFountain[];
  hz: string;
  stats: Record<string, number>;
}

/** Banc ou fontaine tel qu'utilisé par l'app. */
export interface Spot {
  id: string;
  kind: SpotKind;
  lat: number;
  lng: number;
  /** Index du profil d'horizon dans le blob hz. */
  hzIndex: number;
  fountain?: DatasetFountain;
}

export function spotsFromFile(f: SpotsFile): Spot[] {
  const out: Spot[] = [];
  let k = 0;
  for (let i = 0; i + 1 < f.benches.length; i += 2, k++)
    out.push({ id: `b${k}`, kind: "bench", lat: f.benches[i], lng: f.benches[i + 1], hzIndex: k });
  f.fountains.forEach((ft, i) => out.push({ id: `f${i}`, kind: "fountain", lat: ft.lat, lng: ft.lng, hzIndex: k + i, fountain: ft }));
  return out;
}

export const FOUNTAIN_LABEL: Record<string, string> = {
  FONTAINE_BOIS: "Fontaine de parc",
  FONTNE_WALLACE: "Fontaine Wallace",
  FONTAINE_2EN1: "Fontaine 2 en 1",
  FONTAINE_ARCEAU: "Fontaine Arceau",
  BORNE_FONTAINE: "Borne-fontaine",
  FTNE_PETILLANTE: "Fontaine pétillante",
  FONTAINE_TOTEM: "Fontaine Totem",
  FTNE_POING_EAU: "Point d'eau",
  FONTAINE_ALBIEN: "Fontaine d'eau de l'Albien",
  FTNE_MILLENAIRE: "Fontaine Millénaire",
};

export const fountainLabel = (t: string) => FOUNTAIN_LABEL[t] ?? "Fontaine à boire";

/** Regroupement des types pour le filtre : les petites catégories vont dans « Autres ». */
export type FountainGroup = "wallace" | "sparkling" | "park" | "other";
export const FOUNTAIN_GROUPS: FountainGroup[] = ["wallace", "sparkling", "park", "other"];
export const FOUNTAIN_GROUP_LABEL: Record<FountainGroup, string> = {
  wallace: "Wallace",
  sparkling: "Pétillante",
  park: "De parc",
  other: "Autres",
};
export function fountainGroup(t: string): FountainGroup {
  if (t === "FONTNE_WALLACE") return "wallace";
  if (t === "FTNE_PETILLANTE") return "sparkling";
  if (t === "FONTAINE_BOIS") return "park";
  return "other";
}

/* ---------- lecture des sources (script serveur) ---------- */

/** geo_point_2d : {lon, lat} (API v2.1) ou [lat, lon]. */
export function readPoint(g: any): { lat: number; lng: number } | null {
  if (!g) return null;
  if (typeof g.lat === "number" && typeof g.lon === "number") return { lat: g.lat, lng: g.lon };
  if (Array.isArray(g) && g.length === 2) return { lat: Number(g[0]), lng: Number(g[1]) };
  return null;
}

const clean = (x: unknown) => (x == null || x === "null" || String(x).trim() === "" ? undefined : String(x).trim());

/** Jeu Eau de Paris « fontaines-a-boire ». */
export function parseFountains(records: any[]): DatasetFountain[] {
  const out: DatasetFountain[] = [];
  for (const r of records) {
    const pt = readPoint(r.geo_point_2d);
    if (!pt) continue;
    const dispo = String(r.dispo ?? "").toUpperCase();
    const reason = clean(r.motif_ind);
    out.push({
      lat: pt.lat,
      lng: pt.lng,
      type: clean(r.type_objet) ?? "FONTAINE",
      available: dispo !== "NON",
      ...(dispo === "NON" && reason ? { reason } : {}),
      ...(clean(r.voie) ? { place: clean(r.voie) } : {}),
    });
  }
  return out;
}

/** Réponse Overpass « amenity=bench » (nœuds, et voies avec out center). */
export function parseOsmBenches(elements: any[]): { lat: number; lng: number }[] {
  const out: { lat: number; lng: number }[] = [];
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat === "number" && typeof lng === "number") out.push({ lat, lng });
  }
  return out;
}
