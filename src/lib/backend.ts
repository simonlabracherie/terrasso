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

/* ---------- administrateur ---------- */

/** Vrai si la session actuelle figure dans la table admins (vérifié par la base, pas par l'app). */
export async function checkAdmin(): Promise<boolean> {
  const sb = backend();
  if (!sb) return false;
  const { data, error } = await sb.rpc("is_admin");
  if (error) return false; // migration 003 pas encore lancée
  return data === true;
}

export async function adminSignIn(email: string, password: string): Promise<boolean> {
  const sb = backend();
  if (!sb) throw new Error("backend non configuré");
  const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.message === "Invalid login credentials" ? "e-mail ou mot de passe incorrect" : error.message);
  return checkAdmin();
}

/** Déconnexion du compte admin, puis retour à une session anonyme. */
export async function adminSignOut() {
  const sb = backend();
  if (!sb) return;
  await sb.auth.signOut();
  await ensureSession();
}

export async function currentEmail(): Promise<string | null> {
  const sb = backend();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session?.user.email ?? null;
}

/* ---------- photos ---------- */

export interface Photo {
  id: string;
  venueId: string;
  venueName: string;
  path: string;
  status: "pending" | "approved";
  mine: boolean;
  createdAt: string;
  url: string;
}

const PUBLIC_BUCKET = "photos";
const PENDING_BUCKET = "photos-pending";
const tableMissing = (code?: string) => code === "PGRST205" || code === "42P01";

type PhotoRow = { id: string; venue_id: string; venue_name: string; path: string; status: "pending" | "approved"; user_id: string; created_at: string };

async function withUrls(sb: SupabaseClient, rows: PhotoRow[]): Promise<Photo[]> {
  const { data: s } = await sb.auth.getSession();
  const uid = s.session?.user.id;
  const pending = rows.filter((r) => r.status === "pending").map((r) => r.path);
  const signed = new Map<string, string>();
  if (pending.length) {
    const { data } = await sb.storage.from(PENDING_BUCKET).createSignedUrls(pending, 3600);
    for (const d of data ?? []) if (d.signedUrl && d.path) signed.set(d.path, d.signedUrl);
  }
  return rows
    .map((r) => ({
      id: r.id,
      venueId: r.venue_id,
      venueName: r.venue_name,
      path: r.path,
      status: r.status,
      mine: r.user_id === uid,
      createdAt: r.created_at,
      url: r.status === "approved" ? sb.storage.from(PUBLIC_BUCKET).getPublicUrl(r.path).data.publicUrl : signed.get(r.path) ?? "",
    }))
    .filter((p) => p.url);
}

const PHOTO_COLS = "id,venue_id,venue_name,path,status,user_id,created_at";

/** Photos d'un lieu : publiées, plus les siennes en attente (et toutes en attente pour l'admin). */
export async function fetchPhotos(venueId: string): Promise<Photo[]> {
  const sb = backend();
  if (!sb) return [];
  const { data, error } = await sb.from("photos").select(PHOTO_COLS).eq("venue_id", venueId).order("created_at", { ascending: false }).limit(30);
  if (tableMissing(error?.code)) return [];
  if (error) throw new Error(error.message);
  return withUrls(sb, (data ?? []) as PhotoRow[]);
}

export async function fetchPendingPhotos(): Promise<Photo[]> {
  const sb = backend();
  if (!sb) return [];
  const { data, error } = await sb.from("photos").select(PHOTO_COLS).eq("status", "pending").order("created_at").limit(50);
  if (tableMissing(error?.code)) return [];
  if (error) throw new Error(error.message);
  return withUrls(sb, (data ?? []) as PhotoRow[]);
}

/** Envoie une photo (déjà réduite en JPEG). Publiée tout de suite pour l'admin, en attente sinon. */
export async function submitPhoto(v: Pick<Venue, "id" | "name" | "lat" | "lng">, jpeg: Blob, admin: boolean) {
  const sb = backend();
  if (!sb) throw new Error("backend non configuré");
  const uid = await ensureSession();
  if (!uid) throw new Error("pas de session");
  const id = crypto.randomUUID();
  const path = `${uid}/${id}.jpg`;
  const status = admin ? "approved" : "pending";
  // La ligne d'abord : la base applique la limite de 5 par jour avant tout envoi de fichier.
  const { error } = await sb.from("photos").insert({ id, venue_id: v.id, venue_name: v.name, lat: v.lat, lng: v.lng, path, status });
  if (tableMissing(error?.code)) throw new Error("les photos ne sont pas encore activées.");
  if (error) throw new Error(error.message);
  const up = await sb.storage.from(admin ? PUBLIC_BUCKET : PENDING_BUCKET).upload(path, jpeg, { contentType: "image/jpeg", upsert: false });
  if (up.error) {
    await sb.from("photos").delete().eq("id", id);
    throw new Error(up.error.message);
  }
}

/** Admin : copie la photo dans l'espace public, la marque publiée, puis efface la copie en attente. */
export async function approvePhoto(p: Photo) {
  const sb = backend();
  if (!sb) return;
  const dl = await sb.storage.from(PENDING_BUCKET).download(p.path);
  if (dl.error) throw new Error(dl.error.message);
  const up = await sb.storage.from(PUBLIC_BUCKET).upload(p.path, dl.data, { contentType: "image/jpeg", upsert: false });
  if (up.error && !/exists/i.test(up.error.message)) throw new Error(up.error.message);
  const { error } = await sb.from("photos").update({ status: "approved", reviewed_at: new Date().toISOString() }).eq("id", p.id);
  if (error) throw new Error(error.message);
  await sb.storage.from(PENDING_BUCKET).remove([p.path]);
}

/** Refus (admin), retrait d'une photo en attente (auteur) ou suppression d'une photo publiée (admin). */
export async function deletePhoto(p: Photo) {
  const sb = backend();
  if (!sb) return;
  const { error } = await sb.from("photos").delete().eq("id", p.id);
  if (error) throw new Error(error.message);
  await sb.storage.from(p.status === "approved" ? PUBLIC_BUCKET : PENDING_BUCKET).remove([p.path]);
}
