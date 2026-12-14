import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { BBox } from "./overpass";
import type { Venue } from "./types";
import type { Observation } from "./validation";

/**
 * Backend optionnel (Supabase). Sans VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY dans .env.local,
 * l'app reste 100 % locale. Voir docs/BACKEND.md.
 */
const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

let client: SupabaseClient | null = null;
export function backend(): SupabaseClient | null {
  if (!URL_ || !KEY) return null;
  if (!client) client = createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  return client;
}
export const backendConfigured = () => !!URL_ && !!KEY;

/** Connexion anonyme (un compte invisible par navigateur), créée au premier lancement. */
export async function ensureSession(): Promise<string | null> {
  const sb = backend();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  if (data.session) return data.session.user.id;
  const { data: d2, error } = await sb.auth.signInAnonymously();
  if (error) throw new Error(`Connexion : ${error.message}`);
  return d2.user?.id ?? null;
}

export interface CommunityPrice {
  pint50: number;
  happy50: number | null;
  n: number;
  last: string;
}

export async function fetchCommunityPrices(b: BBox): Promise<Map<string, CommunityPrice>> {
  const sb = backend();
  const out = new Map<string, CommunityPrice>();
  if (!sb) return out;
  const { data, error } = await sb
    .from("venue_prices")
    .select("venue_id,pint_50cl,happy_hour_50cl,n_reports,last_report")
    .gte("lat", b.south)
    .lte("lat", b.north)
    .gte("lng", b.west)
    .lte("lng", b.east)
    .limit(5000);
  if (error) throw new Error(error.message);
  for (const r of data ?? [])
    out.set(r.venue_id, {
      pint50: Number(r.pint_50cl),
      happy50: r.happy_hour_50cl == null ? null : Number(r.happy_hour_50cl),
      n: Number(r.n_reports),
      last: r.last_report,
    });
  return out;
}

export async function submitPrice(v: Venue, pint: number, happyHour: number | undefined, volumeCl: number) {
  const sb = backend();
  if (!sb) return;
  const { error } = await sb.from("beer_prices").insert({
    venue_id: v.id,
    venue_name: v.name,
    lat: v.lat,
    lng: v.lng,
    pint,
    happy_hour: happyHour ?? null,
    volume_cl: volumeCl,
  });
  if (error) throw new Error(error.message);
}

export interface CommunityMenu {
  lunch: number | null;
  dinner: number | null;
  n: number;
  last: string;
}

export async function fetchCommunityMenus(b: BBox): Promise<Map<string, CommunityMenu>> {
  const sb = backend();
  const out = new Map<string, CommunityMenu>();
  if (!sb) return out;
  const { data, error } = await sb
    .from("venue_menus")
    .select("venue_id,lunch,dinner,n_reports,last_report")
    .gte("lat", b.south)
    .lte("lat", b.north)
    .gte("lng", b.west)
    .lte("lng", b.east)
    .limit(5000);
  if (error) throw new Error(error.message);
  for (const r of data ?? [])
    out.set(r.venue_id, {
      lunch: r.lunch == null ? null : Number(r.lunch),
      dinner: r.dinner == null ? null : Number(r.dinner),
      n: Number(r.n_reports),
      last: r.last_report,
    });
  return out;
}

export async function submitMenu(v: Venue, lunch: number | undefined, dinner: number | undefined) {
  const sb = backend();
  if (!sb) return;
  const { error } = await sb.from("menu_prices").insert({
    venue_id: v.id,
    venue_name: v.name,
    lat: v.lat,
    lng: v.lng,
    lunch: lunch ?? null,
    dinner: dinner ?? null,
  });
  // Table absente : la migration 002_menu_prices.sql n'a pas encore été lancée.
  if (error?.code === "PGRST205" || error?.code === "42P01") throw new Error("le partage des menus n'est pas encore activé.");
  if (error) throw new Error(error.message);
}

export async function pullFavorites(): Promise<string[]> {
  const sb = backend();
  if (!sb) return [];
  const { data, error } = await sb.from("favorites").select("venue_id");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.venue_id);
}

export async function pushFavorite(v: Pick<Venue, "id" | "name" | "lat" | "lng">, on: boolean) {
  const sb = backend();
  if (!sb) return;
  const { error } = on
    ? await sb.from("favorites").upsert({ venue_id: v.id, venue_name: v.name, lat: v.lat, lng: v.lng })
    : await sb.from("favorites").delete().eq("venue_id", v.id);
  if (error) throw new Error(error.message);
}

export async function pushObservation(o: Observation) {
  const sb = backend();
  if (!sb) return;
  const { error } = await sb.from("observations").upsert({
    id: o.id,
    venue_id: o.venueId,
    venue_name: o.venueName,
    lat: o.lat,
    lng: o.lng,
    observed_at: o.observedAt,
    predicted: o.predicted,
    sun_share: o.sunShare ?? null,
    observed: o.observed,
    cloud: o.cloud ?? null,
    height_source: o.heightSource,
    terrace_source: o.terraceSource,
    default_height: o.defaultHeight,
    note: o.note ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function deleteObservation(id: string) {
  const sb = backend();
  if (!sb) return;
  await sb.from("observations").delete().eq("id", id);
}
