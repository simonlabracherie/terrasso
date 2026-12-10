import type { GoogleRating, Venue } from "./types";

/**
 * Notes Google via Maps JavaScript API (bibliothèque Places, classe Place).
 * - Clé restreinte par référent HTTP côté Google Cloud.
 * - Le champ `rating` relève du SKU Enterprise : chaque appel est facturé.
 * - CGU Google Maps Platform : pas de stockage durable du contenu (note, avis). Seul le place_id
 *   peut être conservé. D'où un cache en mémoire uniquement.
 */

declare global {
  interface Window {
    google?: any;
    __terrassoGmapsInit?: () => void;
  }
}

let loader: Promise<any> | null = null;
const memoryCache = new Map<string, GoogleRating>();

function loadMaps(apiKey: string): Promise<any> {
  if (loader) return loader;
  loader = new Promise((resolve, reject) => {
    window.__terrassoGmapsInit = () => resolve(window.google);
    const s = document.createElement("script");
    s.src =
      `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}` +
      `&v=weekly&loading=async&callback=__terrassoGmapsInit`;
    s.async = true;
    s.onerror = () => {
      loader = null;
      reject(new Error("Chargement Google Maps JS impossible"));
    };
    document.head.appendChild(s);
  });
  return loader;
}

export function cachedRating(venueId: string): GoogleRating | undefined {
  return memoryCache.get(venueId);
}

/**
 * Plafond quotidien côté app : la clé n'existe que dans ce navigateur, donc compter ici suffit à borner
 * la facture, même si la console Google ne permet pas de modifier le quota.
 * 30 / jour × 31 jours = 930 < 1 000 requêtes Text Search Enterprise gratuites par mois.
 */
export const DAILY_GOOGLE_LIMIT = 30;

function quotaKey(d = new Date()) {
  return `terrasso:google-quota:${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function googleCallsToday(): number {
  try {
    return Number(localStorage.getItem(quotaKey()) ?? 0) || 0;
  } catch {
    return 0;
  }
}

function countGoogleCall() {
  try {
    localStorage.setItem(quotaKey(), String(googleCallsToday() + 1));
  } catch {
    /* stockage indisponible : on ne bloque pas */
  }
}

export async function fetchGoogleRating(apiKey: string, v: Venue): Promise<GoogleRating> {
  const hit = memoryCache.get(v.id);
  if (hit) return hit;
  if (googleCallsToday() >= DAILY_GOOGLE_LIMIT)
    throw new Error(`Limite de ${DAILY_GOOGLE_LIMIT} notes Google par jour atteinte (pour rester gratuit). Réessaie demain.`);
  countGoogleCall(); // compté avant l'appel : une requête partie est facturée même si elle échoue ensuite
  const google = await loadMaps(apiKey);
  const { Place } = await google.maps.importLibrary("places");
  const { places } = await Place.searchByText({
    textQuery: [v.name, v.address].filter(Boolean).join(" "),
    fields: ["id", "displayName", "rating", "userRatingCount", "googleMapsURI", "location"],
    locationBias: { center: { lat: v.lat, lng: v.lng }, radius: 150 },
    maxResultCount: 1,
  });
  const p = places?.[0];
  const r: GoogleRating = p
    ? { rating: p.rating ?? undefined, count: p.userRatingCount ?? undefined, placeId: p.id, mapsUrl: p.googleMapsURI }
    : {};
  memoryCache.set(v.id, r);
  return r;
}

export function googleMapsSearchUrl(v: Venue, placeId?: string) {
  const q = encodeURIComponent([v.name, v.address].filter(Boolean).join(" "));
  return `https://www.google.com/maps/search/?api=1&query=${q}${placeId ? `&query_place_id=${placeId}` : ""}`;
}
