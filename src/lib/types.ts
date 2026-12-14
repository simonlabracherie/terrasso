/** "other" : établissement connu seulement par son autorisation de terrasse (enseigne Ville de Paris). */
export type Kind = "bar" | "pub" | "restaurant" | "cafe" | "biergarten" | "fast_food" | "other";

export interface Venue {
  /** Identifiant OSM stable, ex. "node/123456" */
  id: string;
  name: string;
  kind: Kind;
  lat: number;
  lng: number;
  outdoorSeating: boolean | null;
  cuisine?: string;
  website?: string;
  openingHours?: string;
  address?: string;
}

/** Terrasse autorisée (open data Ville de Paris). */
export interface Terrace {
  id: string;
  name?: string;
  typ: string;
  length: number; // m, le long de la façade
  width: number; // m, vers la chaussée
  lat: number;
  lng: number;
  address?: string;
  period?: string;
  closed: boolean;
  seasonal: boolean;
}

/** Rectangle reconstruit d'une terrasse et ses points d'échantillonnage. */
export interface TerraceShape {
  ring: [number, number][];
  samples: [number, number][];
}

/** Anneau extérieur d'un bâtiment, en [lat, lng], avec sa hauteur estimée (m). */
export interface Building {
  id: string;
  ring: [number, number][];
  height: number;
  heightSource: "height" | "levels" | "default" | "bdtopo";
}

export type SunState = "sun" | "shade" | "night";

/** Ensoleillement réel = géométrie × météo (voir lib/exposure.ts). */
export type Exposure = "sun" | "partial" | "overcast" | "shade" | "night";

export interface SunInfo {
  state: SunState;
  /** Minutes avant le prochain changement d'état (null si > horizon ou non calculé). */
  minutesUntilChange: number | null;
  /** État atteint au prochain changement. */
  nextState?: SunState;
  /** Part de la surface de terrasse au soleil (0-1), quand la géométrie de terrasse est connue. */
  sunShare?: number;
  /** État combiné géométrie × météo, minutes avant son prochain changement, et état suivant. */
  exposure?: Exposure;
  exposureMinutes?: number;
  nextExposure?: Exposure;
  /** Probabilité que le soleil perce (0-1), d'après la durée d'ensoleillement prévue. */
  pSun?: number;
}

export interface BeerPrice {
  pint: number;
  happyHour?: number;
  /** Volume du verre en cl (50 par défaut : pinte française). */
  volumeCl?: number;
  updatedAt: string;
}

/** Prix du menu d'un restaurant, midi et soir. */
export interface MenuPrice {
  lunch?: number;
  dinner?: number;
  updatedAt: string;
}

export interface SavedListItem {
  title: string;
  lat?: number;
  lng?: number;
  url?: string;
  note?: string;
}

export interface SavedList {
  id: string;
  name: string;
  source: "takeout-csv" | "takeout-json" | "manual";
  items: SavedListItem[];
}

export interface GoogleRating {
  rating?: number;
  count?: number;
  placeId?: string;
  mapsUrl?: string;
}

export type SortKey = "sun" | "beer" | "rating" | "distance" | "name";
