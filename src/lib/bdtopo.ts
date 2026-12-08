import type { Building } from "./types";
import type { BBox } from "./overpass";

/**
 * Bâtiments BD TOPO® V3 (IGN) via le WFS de la Géoplateforme : hauteur mesurée de chaque bâtiment en France.
 * Licence Ouverte Etalab 2.0, sans clé, limite de 30 requêtes/s par IP.
 */
const WFS = "https://data.geopf.fr/wfs/ows";
const TYPENAME = "BDTOPO_V3:batiment";
const PAGE = 5000;
const LEVEL_HEIGHT = 3;

/** France métropolitaine + Corse (approx.). */
export const FRANCE_BOUNDS: BBox = { south: 41.3, west: -5.3, north: 51.2, east: 9.7 };

export function inFrance(b: BBox) {
  const f = FRANCE_BOUNDS;
  return b.south >= f.south && b.north <= f.north && b.west >= f.west && b.east <= f.east;
}

function url(b: BBox, start: number, withProps: boolean) {
  const q = new URLSearchParams({
    SERVICE: "WFS",
    VERSION: "2.0.0",
    REQUEST: "GetFeature",
    TYPENAMES: TYPENAME,
    OUTPUTFORMAT: "application/json",
    SRSNAME: "EPSG:4326",
    // WFS 2.0 + EPSG:4326 (URN) : ordre latitude, longitude
    BBOX: `${b.south},${b.west},${b.north},${b.east},urn:ogc:def:crs:EPSG::4326`,
    COUNT: String(PAGE),
    STARTINDEX: String(start),
  });
  if (withProps) q.set("PROPERTYNAME", "geometrie,hauteur,nombre_d_etages");
  return `${WFS}?${q}`;
}

/** Selon le serveur, les coordonnées GeoJSON arrivent en [lng, lat] ou [lat, lng] : en France, lat > lng toujours. */
function toLatLng(c: number[]): [number, number] {
  return c[0] > c[1] ? [c[0], c[1]] : [c[1], c[0]];
}

export function heightFrom(props: Record<string, unknown>, fallback: number): { height: number; source: Building["heightSource"] } {
  const h = Number(props.hauteur);
  if (Number.isFinite(h) && h > 0.5 && h < 350) return { height: h, source: "bdtopo" };
  const n = Number(props.nombre_d_etages);
  if (Number.isFinite(n) && n > 0 && n < 100) return { height: n * LEVEL_HEIGHT + 1, source: "levels" };
  return { height: fallback, source: "default" };
}

export function parseFeatures(features: any[], fallback: number, prefix = "bd"): Building[] {
  const out: Building[] = [];
  features.forEach((f, i) => {
    const g = f.geometry;
    if (!g) return;
    const polys: number[][][][] = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    const { height, source } = heightFrom(f.properties ?? {}, fallback);
    polys.forEach((poly, k) => {
      const outer = poly[0];
      if (!outer || outer.length < 4) return;
      out.push({ id: `${prefix}:${f.id ?? i}#${k}`, ring: outer.map(toLatLng), height, heightSource: source });
    });
  });
  return out;
}

async function getJSON(u: string, signal?: AbortSignal) {
  const res = await fetch(u, { signal });
  const text = await res.text();
  if (!res.ok) throw new Error(`IGN HTTP ${res.status}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("IGN : réponse non JSON");
  }
}

export async function fetchBdTopo(b: BBox, fallbackHeight: number, signal?: AbortSignal): Promise<Building[]> {
  const out: Building[] = [];
  let withProps = true;
  for (let start = 0; start < PAGE * 10; start += PAGE) {
    let json: any;
    try {
      json = await getJSON(url(b, start, withProps), signal);
    } catch (e) {
      if ((e as Error).name === "AbortError" || !withProps) throw e;
      withProps = false; // nom de propriété refusé : on redemande tout
      json = await getJSON(url(b, start, false), signal);
    }
    const feats: any[] = json.features ?? [];
    out.push(...parseFeatures(feats, fallbackHeight, `bd${start}`));
    if (feats.length < PAGE) break;
  }
  return out;
}
