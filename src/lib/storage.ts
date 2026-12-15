import type { BeerPrice, MenuPrice, SavedList } from "./types";
import type { Observation } from "./validation";
import { DEFAULT_BUILDING_HEIGHT, isAdmin } from "./admin";

/**
 * Persistance locale (MVP). Le schéma est volontairement plat pour migrer tel quel vers
 * une table Supabase/Postgres (cf. docs/ARCHITECTURE.md).
 */
export interface UserData {
  version: 1;
  favorites: string[];
  prices: Record<string, BeerPrice>;
  menus: Record<string, MenuPrice>;
  myRatings: Record<string, number>;
  lists: SavedList[];
  observations: Observation[];
  settings: {
    googleApiKey?: string;
    defaultBuildingHeight: number;
  };
}

const KEY = "terrasso:v1";

export const emptyUserData = (): UserData => ({
  version: 1,
  favorites: [],
  prices: {},
  menus: {},
  myRatings: {},
  lists: [],
  observations: [],
  settings: { defaultBuildingHeight: DEFAULT_BUILDING_HEIGHT },
});

export function loadUserData(): UserData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyUserData();
    const parsed = JSON.parse(raw);
    const base = emptyUserData();
    const settings = { ...base.settings, ...(parsed.settings ?? {}) };
    // Hors mode admin, la hauteur par défaut reste fixe, même si une ancienne valeur traîne.
    if (!isAdmin()) settings.defaultBuildingHeight = DEFAULT_BUILDING_HEIGHT;
    return { ...base, ...parsed, settings };
  } catch {
    return emptyUserData();
  }
}

export function saveUserData(d: UserData) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* quota ou mode privé : on ignore */
  }
}

export function exportUserData(d: UserData): string {
  const { settings, ...rest } = d;
  // La clé API n'est jamais exportée.
  return JSON.stringify({ ...rest, settings: { defaultBuildingHeight: settings.defaultBuildingHeight } }, null, 2);
}
