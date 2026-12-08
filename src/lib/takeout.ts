import type { SavedList, SavedListItem, Venue } from "./types";
import { distanceM, normalizeName, normalizedSimilarity } from "./geo";

/** Parseur CSV RFC 4180 minimal (guillemets, virgules et retours ligne échappés). */
export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  return rows;
}

/** Extrait des coordonnées d'une URL Google Maps quand elles y figurent. */
export function coordsFromMapsUrl(url?: string): { lat: number; lng: number } | null {
  if (!url) return null;
  const pats = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /@(-?\d+\.\d+),(-?\d+\.\d+)/,
    /[?&](?:q|query|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/,
  ];
  for (const p of pats) {
    const m = decodeURIComponent(url).match(p);
    if (m) {
      const lat = parseFloat(m[1]);
      const lng = parseFloat(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) return { lat, lng };
    }
  }
  return null;
}

const uid = () => Math.random().toString(36).slice(2, 10);

/** Liste Takeout : dossier "Saved/<Nom de la liste>.csv" (colonnes Title, Note, URL, ...). */
export function parseTakeoutCSV(fileName: string, text: string): SavedList {
  const rows = parseCSV(text);
  if (rows.length === 0) return { id: uid(), name: listName(fileName), source: "takeout-csv", items: [] };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const iTitle = col("title", "titre", "name", "nom");
  const iNote = col("note", "notes", "comment");
  const iUrl = col("url", "link", "lien");
  const items: SavedListItem[] = [];
  for (const r of rows.slice(1)) {
    const title = (r[iTitle >= 0 ? iTitle : 0] ?? "").trim();
    if (!title) continue;
    const url = iUrl >= 0 ? r[iUrl]?.trim() : undefined;
    const c = coordsFromMapsUrl(url);
    items.push({ title, url, note: iNote >= 0 ? r[iNote]?.trim() || undefined : undefined, ...(c ?? {}) });
  }
  return { id: uid(), name: listName(fileName), source: "takeout-csv", items };
}

/** "Maps (your places)/Saved Places.json" : GeoJSON avec coordonnées. */
export function parseTakeoutJSON(fileName: string, text: string): SavedList {
  const json = JSON.parse(text);
  const feats: any[] = json.features ?? [];
  const items: SavedListItem[] = [];
  for (const f of feats) {
    const p = f.properties ?? {};
    const loc = p.location ?? p.Location ?? {};
    const title = loc.name ?? loc["Business Name"] ?? p.Title ?? p.name;
    if (!title) continue;
    const url = p.google_maps_url ?? p["Google Maps URL"];
    let lat: number | undefined;
    let lng: number | undefined;
    const coords = f.geometry?.coordinates;
    if (Array.isArray(coords) && !(coords[0] === 0 && coords[1] === 0)) {
      lng = coords[0];
      lat = coords[1];
    } else {
      const c = coordsFromMapsUrl(url);
      if (c) ({ lat, lng } = c);
    }
    items.push({ title, url, lat, lng, note: loc.address ?? loc.Address });
  }
  return { id: uid(), name: listName(fileName), source: "takeout-json", items };
}

function listName(fileName: string) {
  return fileName.replace(/^.*[\\/]/, "").replace(/\.(csv|json|geojson)$/i, "");
}

/**
 * Rapproche les éléments de listes Google des établissements OSM chargés.
 * Avec coordonnées : plus proche à < 80 m avec nom compatible, ou < 20 m sans condition de nom.
 * Sans coordonnées : meilleur nom (≥ 0,75) s'il est unique.
 */
export class VenueMatcher {
  private norm: { v: Venue; n: string }[];
  constructor(venues: Venue[]) {
    this.norm = venues.map((v) => ({ v, n: normalizeName(v.name) }));
  }

  match(item: SavedListItem): Venue | null {
    const ni = normalizeName(item.title);
    if (item.lat != null && item.lng != null) {
      let best: Venue | null = null;
      let bestScore = -Infinity;
      for (const { v, n } of this.norm) {
        if (Math.abs(v.lat - item.lat) > 0.001 || Math.abs(v.lng - item.lng) > 0.0015) continue;
        const d = distanceM(item.lat, item.lng, v.lat, v.lng);
        if (d > 80) continue;
        const sim = normalizedSimilarity(ni, n);
        if (sim < 0.5 && d > 20) continue;
        const score = sim * 2 - d / 40;
        if (score > bestScore) {
          bestScore = score;
          best = v;
        }
      }
      return best;
    }
    let best: Venue | null = null;
    let bestSim = 0;
    let tie = false;
    for (const { v, n } of this.norm) {
      const s = normalizedSimilarity(ni, n);
      if (s < 0.75) continue;
      if (s > bestSim) {
        bestSim = s;
        best = v;
        tie = false;
      } else if (s === bestSim) tie = true; // ambigu (chaînes, homonymes)
    }
    return tie ? null : best;
  }
}

export function matchItem(item: SavedListItem, venues: Venue[]): Venue | null {
  return new VenueMatcher(venues).match(item);
}
