import { useEffect, useRef, useState } from "react";
import maplibregl, { GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Building, Kind, SavedListItem, SunInfo, Venue } from "../lib/types";
import type { BBox } from "../lib/overpass";

export interface MapMove {
  bbox: BBox;
  center: { lat: number; lng: number };
  zoom: number;
}

interface Props {
  venues: Venue[];
  sun: Map<string, SunInfo>;
  favorites: Set<string>;
  inList: Set<string>;
  selectedId: string | null;
  shadows: [number, number][][];
  terraces: { ring: [number, number][]; state: string }[];
  externalPins: SavedListItem[];
  cloudy: boolean;
  time: Date;
  defaultHeight: number;
  flyTo: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  /** Incrémenté pour remettre le nord en haut. */
  northNonce: number;
  onSelect: (id: string) => void;
  onRotate: (bearing: number) => void;
  onMove: (m: MapMove) => void;
  onBuildings: (b: Building[]) => void;
  onVenues: (v: Venue[]) => void;
}

/** Style vectoriel gratuit, sans clé : OpenFreeMap « Positron » (gris clair, épuré ; schéma OpenMapTiles). */
const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
/** Zoom minimal pour lire les bâtiments des tuiles (la couche building existe dès z13, complète à z14). */
export const BUILDINGS_MIN_ZOOM = 14;
/** OpenMapTiles met 5 m quand OSM ne donne ni hauteur ni étages : on remplace par notre hauteur par défaut. */
const OMT_DEFAULT_HEIGHT = 5;

/** Correspondance des sous-classes POI OpenMapTiles vers nos catégories. */
const POI_KIND: Record<string, Kind> = {
  bar: "bar",
  pub: "pub",
  restaurant: "restaurant",
  cafe: "cafe",
  fast_food: "fast_food",
  biergarten: "biergarten",
  food_court: "fast_food",
};

/** Identifiant stable sans id OSM : nom + position arrondie (~10 m). */
export function poiId(name: string, lat: number, lng: number) {
  return `poi/${name.toLowerCase().replace(/\s+/g, " ").trim()}@${lat.toFixed(4)},${lng.toFixed(4)}`;
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** Bbox de chargement, bornée autour du centre. */
function loadBBox(m: maplibregl.Map): BBox {
  const b = m.getBounds();
  const c = m.getCenter();
  const dLat = 0.009;
  const dLng = 0.013;
  return {
    south: Math.max(b.getSouth(), c.lat - dLat),
    north: Math.min(b.getNorth(), c.lat + dLat),
    west: Math.max(b.getWest(), c.lng - dLng),
    east: Math.min(b.getEast(), c.lng + dLng),
  };
}

export default function MapView(p: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  const [isReady, setReady] = useState(false);
  const vectorSource = useRef<string | null>(null);
  const lastSig = useRef("");
  const cb = useRef(p);
  cb.current = p;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = new maplibregl.Map({
      container: el.current,
      style: STYLE_URL,
      center: [2.3522, 48.8566],
      zoom: 16,
      pitch: 0,
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    // Rotation à deux doigts (active par défaut) ; MapLibre recale sur le nord à moins de 7°.
    m.on("rotate", () => cb.current.onRotate(m.getBearing()));
    map.current = m;

    const emit = () => {
      const c = m.getCenter();
      cb.current.onMove({ bbox: loadBBox(m), center: { lat: c.lat, lng: c.lng }, zoom: m.getZoom() });
    };

    const readBuildings = () => {
      const src = vectorSource.current;
      if (!src || m.getZoom() < BUILDINGS_MIN_ZOOM) return;
      const feats = m.querySourceFeatures(src, { sourceLayer: "building" });
      let sig = String(feats.length);
      if (feats.length) {
        const g = feats[0].geometry as GeoJSON.Polygon;
        const h = feats[feats.length - 1].geometry as GeoJSON.Polygon;
        sig += `|${g.coordinates?.[0]?.[0]}|${h.coordinates?.[0]?.[0]}`;
      }
      if (sig === lastSig.current) return;
      lastSig.current = sig;
      const dh = cb.current.defaultHeight;
      const out: Building[] = [];
      const seen = new Set<string>();
      feats.forEach((f, idx) => {
        const props = f.properties as Record<string, unknown>;
        const rh = typeof props.render_height === "number" ? props.render_height : undefined;
        const tagged = rh != null && rh !== OMT_DEFAULT_HEIGHT;
        const height = tagged ? rh! : dh;
        const polys: GeoJSON.Position[][][] =
          f.geometry.type === "Polygon"
            ? [(f.geometry as GeoJSON.Polygon).coordinates]
            : f.geometry.type === "MultiPolygon"
              ? (f.geometry as GeoJSON.MultiPolygon).coordinates
              : [];
        polys.forEach((poly, k) => {
          const outer = poly[0];
          if (!outer || outer.length < 4) return;
          const key = `${outer[0][0].toFixed(6)},${outer[0][1].toFixed(6)},${outer.length}`;
          if (seen.has(key)) return; // même bâtiment présent dans deux tuiles
          seen.add(key);
          out.push({
            id: `t${idx}-${k}`,
            ring: outer.map(([lng, lat]) => [lat, lng] as [number, number]),
            height,
            heightSource: tagged ? "height" : "default",
          });
        });
      });
      cb.current.onBuildings(out);
    };

    const readVenues = () => {
      const src = vectorSource.current;
      if (!src || m.getZoom() < BUILDINGS_MIN_ZOOM) return;
      const out: Venue[] = [];
      for (const f of m.querySourceFeatures(src, { sourceLayer: "poi" })) {
        if (f.geometry.type !== "Point") continue;
        const pr = f.properties as Record<string, unknown>;
        const kind = POI_KIND[String(pr.subclass ?? "")] ?? POI_KIND[String(pr.class ?? "")];
        const name = (pr["name:fr"] ?? pr.name ?? pr["name:latin"]) as string | undefined;
        if (!kind || !name) continue;
        const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
        out.push({ id: poiId(name, lat, lng), name, kind, lat, lng, outdoorSeating: null });
      }
      if (out.length) cb.current.onVenues(out);
    };

    m.on("load", () => {
      const style = m.getStyle();
      vectorSource.current = Object.entries(style.sources).find(([, s]) => s.type === "vector")?.[0] ?? null;
      // On remplace les bâtiments 3D du style par les nôtres (même hauteur que le moteur d'ombres).
      for (const l of style.layers) if (l.type === "fill-extrusion") m.removeLayer(l.id);
      // Fond Positron réchauffé : terre crème, eau bleue, parcs verts, routes blanches.
      for (const l of m.getStyle().layers) {
        const id = l.id.toLowerCase();
        try {
          if (l.type === "background") m.setPaintProperty(l.id, "background-color", "#f7f1e6");
          else if (l.type === "fill" && /water/.test(id)) m.setPaintProperty(l.id, "fill-color", "#a9d4f2");
          else if (l.type === "line" && /waterway/.test(id)) m.setPaintProperty(l.id, "line-color", "#a9d4f2");
          else if (l.type === "fill" && /park|wood|grass|forest|landcover|cemetery|pitch/.test(id)) {
            m.setPaintProperty(l.id, "fill-color", "#cfe8b8");
            m.setPaintProperty(l.id, "fill-opacity", 0.9);
          } else if (l.type === "fill" && /residential|landuse/.test(id)) m.setPaintProperty(l.id, "fill-color", "#f3ebdd");
          else if (l.type === "line" && /highway|road|street|tunnel|bridge/.test(id) && !/casing|path|rail/.test(id))
            m.setPaintProperty(l.id, "line-color", "#ffffff");
          else if (l.type === "symbol" && /water/.test(id)) m.setPaintProperty(l.id, "text-color", "#3b7fb8");
        } catch {
          /* couche sans cette propriété : on garde le style d'origine */
        }
      }
  

      m.addSource("shadows", { type: "geojson", data: EMPTY });
      if (vectorSource.current) {
        // Empreintes au sol (2D). Indispensable aussi pour que les tuiles décodent la couche « building ».
        m.addLayer(
          {
            id: "buildings-flat",
            type: "fill",
            source: vectorSource.current,
            "source-layer": "building",
            minzoom: 14,
            paint: { "fill-color": "#ece0cd", "fill-outline-color": "#ddcdb4", "fill-opacity": 1 },
          },
        );
      }
      // Ombres portées au sol : au-dessus de tout le fond de carte (routes, bâtiments du style),
      // juste sous nos emprises de bâtiments, pour qu'elles se lisent sur la chaussée et les trottoirs.
      m.addLayer(
        { id: "shadows", type: "fill", source: "shadows", paint: { "fill-color": "#3a3f8f", "fill-opacity": 0.22 } },
        m.getLayer("buildings-flat") ? "buildings-flat" : undefined,
      );
      m.addSource("terraces", { type: "geojson", data: EMPTY });
      m.addLayer({
        id: "terraces",
        type: "fill",
        source: "terraces",
        paint: {
          "fill-color": ["match", ["get", "state"], "sun", "#ffa600", "partial", "#ffd23f", "overcast", "#a9b8cc", "shade", "#4b5bb0", "night", "#1f2547", "#a9b8cc"],
          "fill-opacity": 0.85,
          "fill-outline-color": "#ffffff",
        },
      });
      m.addSource("pins", { type: "geojson", data: EMPTY });
      m.addLayer({
        id: "pins",
        type: "circle",
        source: "pins",
        paint: { "circle-radius": 6, "circle-color": "#7a3cff", "circle-opacity": 0.25, "circle-stroke-color": "#7a3cff", "circle-stroke-width": 2 },
      });
      m.addSource("venues", { type: "geojson", data: EMPTY });
      m.addLayer({
        id: "venues",
        type: "circle",
        source: "venues",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, ["case", ["get", "sel"], 8, 4], 17, ["case", ["get", "sel"], 12, 8]],
          "circle-color": [
            "match",
            ["get", "state"],
            "sun", "#ffa600",
            "partial", "#ffd23f",
            "overcast", "#a9b8cc",
            "shade", "#4b5bb0",
            "night", "#1f2547",
            "#a9b8cc",
          ],
          "circle-stroke-color": ["case", ["get", "sel"], "#111318", ["get", "fav"], "#e5484d", ["get", "listed"], "#7a3cff", "#ffffff"],
          "circle-stroke-width": ["case", ["get", "sel"], 3.5, ["any", ["get", "fav"], ["get", "listed"]], 2.5, 2],
          "circle-pitch-alignment": "viewport",
        },
      });
      m.addLayer({
        id: "venue-labels",
        type: "symbol",
        source: "venues",
        minzoom: 16.5,
        layout: {
          "text-field": ["get", "name"],
          "text-size": 12,
          "text-offset": [0, 1.2],
          "text-anchor": "top",
          "text-font": ["Noto Sans Regular"],
          "text-optional": true,
        },
        paint: { "text-color": "#3a2a14", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
      });
      m.on("click", "venues", (e) => {
        const id = e.features?.[0]?.properties?.id;
        if (id) cb.current.onSelect(String(id));
      });
      m.on("mouseenter", "venues", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "venues", () => (m.getCanvas().style.cursor = ""));
      ready.current = true;
      setReady(true);
      emit();
      readBuildings();
      readVenues();
    });
    // Le panneau recouvre une partie de la carte : on décale le centre utile en conséquence.
    const pad = () =>
      m.setPadding(
        window.matchMedia("(max-width: 760px)").matches
          ? { top: 0, left: 0, right: 0, bottom: Math.round(window.innerHeight * 0.45) }
          : { top: 0, left: 424, right: 0, bottom: 0 },
      );
    pad();
    window.addEventListener("resize", pad);
    m.on("moveend", emit);
    m.on("idle", () => {
      readBuildings();
      readVenues();
    });
    return () => {
      window.removeEventListener("resize", pad);
      m.remove();
      map.current = null;
      ready.current = false;
    };
  }, []);

  useEffect(() => {
    lastSig.current = ""; // relire les bâtiments avec la nouvelle hauteur par défaut
  }, [p.defaultHeight]);

  useEffect(() => {
    if (p.flyTo && map.current) map.current.flyTo({ center: [p.flyTo.lng, p.flyTo.lat], zoom: p.flyTo.zoom ?? Math.max(map.current.getZoom(), 16.5) });
  }, [p.flyTo]);

  useEffect(() => {
    if (p.northNonce) map.current?.easeTo({ bearing: 0 });
  }, [p.northNonce]);

  useEffect(() => {
    if (!ready.current) return;
    const src = map.current?.getSource("shadows") as GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: p.shadows.map((ring) => ({
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates: [[...ring.map(([la, ln]) => [ln, la]), [ring[0][1], ring[0][0]]]] },
      })),
    });
  }, [p.shadows, isReady]);

  useEffect(() => {
    if (!ready.current) return;
    const src = map.current?.getSource("terraces") as GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: p.terraces.map((t) => ({
        type: "Feature",
        properties: { state: t.state },
        geometry: { type: "Polygon", coordinates: [[...t.ring.map(([la, ln]) => [ln, la]), [t.ring[0][1], t.ring[0][0]]]] },
      })),
    });
  }, [p.terraces, isReady]);

  useEffect(() => {
    if (!ready.current) return;
    const src = map.current?.getSource("pins") as GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: p.externalPins
        .filter((it) => it.lat != null && it.lng != null)
        .map((it) => ({ type: "Feature", properties: { title: it.title }, geometry: { type: "Point", coordinates: [it.lng!, it.lat!] } })),
    });
  }, [p.externalPins, isReady]);

  useEffect(() => {
    if (!ready.current) return;
    const src = map.current?.getSource("venues") as GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: p.venues.map((v) => ({
        type: "Feature",
        properties: {
          id: v.id,
          name: v.name,
          state: p.sun.get(v.id)?.exposure ?? p.sun.get(v.id)?.state ?? "unknown",
          cloudy: p.cloudy,
          fav: p.favorites.has(v.id),
          listed: p.inList.has(v.id),
          sel: v.id === p.selectedId,
        },
        geometry: { type: "Point", coordinates: [v.lng, v.lat] },
      })),
    });
  }, [p.venues, p.sun, p.favorites, p.inList, p.selectedId, p.cloudy, isReady]);

  return <div ref={el} className="map" />;
}

