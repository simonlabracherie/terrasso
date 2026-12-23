/**
 * Toilettes publiques de la Ville de Paris (open data, jeu « sanisettesparis » : sanisettes, WC de parcs,
 * urinoirs). Chargées depuis l'API de la Ville à l'ouverture du mode, sans précalcul : le soleil
 * n'intéresse pas ici, seulement l'emplacement, les horaires et l'accessibilité.
 */
export const TOILETS_URL =
  "https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/sanisettesparis/exports/json" +
  "?select=type,statut,adresse,arrondissement,horaire,acces_pmr,relais_bebe,geo_point_2d";

export interface Toilet {
  id: string;
  lat: number;
  lng: number;
  /** Sanisette, WC, Urinoir… */
  type: string;
  address: string;
  /** Horaires tels que publiés (« 24/24h », « 06h00 - 22h00 », « Horaires du parc »). */
  hours: string;
  inService: boolean;
  pmr: boolean;
  baby: boolean;
}

const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Mots laissés en minuscules dans les adresses ; les autres prennent une majuscule. */
const LOWER = new Set(
  "de du des la le les l d et au aux face en sur rue bd boulevard av avenue quai place pl square sq allee allée cours impasse passage pont port porte villa cite cité parc jardin chemin rond-point".split(" "),
);
const ABBR: Record<string, string> = { qu: "quai", r: "rue", pl: "place", sq: "square" };

/** « 6 qu de gesvres », « 75004 » → « 6 quai de Gesvres, Paris 4e ». */
export function fmtAddress(a: string, arr: string): string {
  const s = a
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ABBR[w] ?? w)
    .map((w) => {
      if (LOWER.has(w) || /^\d/.test(w)) return w;
      // « d'italie » → « d'Italie » : l'élision reste en minuscules.
      const [, el = "", rest] = /^([dl]')?(.*)$/u.exec(w)!;
      return el + rest.replace(/(^|-)(\p{L})/gu, (_m, p: string, l: string) => p + l.toUpperCase());
    })
    .join(" ");
  const n = /^750(\d\d)$/.exec(arr);
  return n ? `${s}, Paris ${Number(n[1])}e` : s;
}

export function parseToilets(rows: unknown[]): Toilet[] {
  const out: Toilet[] = [];
  rows.forEach((raw, i) => {
    const r = raw as Record<string, unknown>;
    const g = r.geo_point_2d as { lat?: number; lon?: number } | undefined;
    if (!g || typeof g.lat !== "number" || typeof g.lon !== "number") return;
    out.push({
      id: `t${i}`,
      lat: g.lat,
      lng: g.lon,
      type: clean(r.type) || "Toilettes",
      address: fmtAddress(clean(r.adresse), clean(r.arrondissement)),
      hours: clean(r.horaire),
      inService: clean(r.statut).toLowerCase() !== "hors service",
      pmr: clean(r.acces_pmr).toLowerCase() === "oui",
      baby: clean(r.relais_bebe).toLowerCase() === "oui",
    });
  });
  return out;
}

const hm = (h: string, m: string) => Number(h) * 60 + Number(m);

/**
 * Ouvert à cette heure ? true, false, ou null si les horaires ne se lisent pas
 * (« Horaires du parc », plages de quelques minutes qui servent de valeur par défaut dans le jeu).
 */
export function toiletOpenAt(t: Pick<Toilet, "hours" | "inService">, d: Date): boolean | null {
  if (!t.inService) return false;
  const h = t.hours.toLowerCase().replace(/\s/g, "");
  if (h.startsWith("24/24")) return true;
  const m = /^(\d{1,2})h(\d{2})-(\d{1,2})h(\d{2})$/.exec(h);
  if (!m) return null;
  const a = hm(m[1], m[2]);
  let b = hm(m[3], m[4]);
  if (b === 23 * 60 + 59) b = 24 * 60;
  const span = (b - a + 24 * 60) % (24 * 60);
  if (span < 60) return null;
  const now = d.getHours() * 60 + d.getMinutes();
  return a < b ? now >= a && now < b : now >= a || now < b;
}

/** Horaires lisibles : « 24 h/24 », « 6 h à 22 h », sinon le texte publié. */
export function fmtToiletHours(hours: string): string {
  const h = hours.toLowerCase().replace(/\s/g, "");
  if (h.startsWith("24/24")) return "24 h/24";
  const m = /^(\d{1,2})h(\d{2})-(\d{1,2})h(\d{2})$/.exec(h);
  if (!m) return hours || "Horaires inconnus";
  const f = (hh: string, mm: string) => (mm === "00" ? `${Number(hh)} h` : `${Number(hh)} h ${mm}`);
  return m[3] === "23" && m[4] === "59" ? `${f(m[1], m[2])} à minuit` : `${f(m[1], m[2])} à ${f(m[3], m[4])}`;
}

export async function loadToilets(): Promise<Toilet[]> {
  const r = await fetch(TOILETS_URL);
  if (!r.ok) throw new Error(`toilettes : HTTP ${r.status}`);
  return parseToilets(await r.json());
}
