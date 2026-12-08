import { useEffect, useRef, useState } from "react";
import maplibregl, { GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Building, Kind, SavedListItem, SunInfo, Venue } from "../lib/types";
import type { BBox } from "../lib/overpass";
import { sunPosition } from "../lib/sun";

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
  pitch3d: boolean;
  defaultHeight: number;
  flyTo: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  onSelect: (id: string) => void;
  onMove: (m: MapMove) => void;
  onBuildings: (b: Building[]) => void;
  onVenues: (v: Venue[]) => void;
  bdBuildings: Building[];
  useBd: boolean;
}

/** Style vectoriel gratuit, sans clé : OpenFreeMap (schéma OpenMapTiles, couche "building" avec render_height). */
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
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

function heightExpr(defaultHeight: number): any {
  return [
    "case",
    ["any", ["!", ["has", "render_height"]], ["==", ["get", "render_height"], OMT_DEFAULT_HEIGHT]],
    defaultHeight,
    ["get", "render_height"],
  ];
}

/** Bbox de chargement : en vue inclinée, getBounds() remonte jusqu'à l'horizon, on la borne autour du centre. */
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
      pitch: 55,
      bearing: -20,
      maxPitch: 75,
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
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
      const firstSymbol = m.getStyle().layers.find((l) => l.type === "symbol")?.id;

      m.addSource("shadows", { type: "geojson", data: EMPTY });
      m.addLayer(
        { id: "shadows", type: "fill", source: "shadows", paint: { "fill-color": "#1b2440", "fill-opacity": 0.22 } },
        firstSymbol,
      );
      if (vectorSource.current) {
        m.addLayer(
          {
            id: "buildings-3d",
            type: "fill-extrusion",
            source: vectorSource.current,
            "source-layer": "building",
            minzoom: 14,
            paint: {
              "fill-extrusion-color": "#e9e3d6",
              "fill-extrusion-height": heightExpr(cb.current.defaultHeight),
              "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
              "fill-extrusion-opacity": 0.85,
            },
          },
          firstSymbol,
        );
      }
      m.addSource("bd", { type: "geojson", data: EMPTY });
      m.addLayer(
        {
          id: "bd-3d",
          type: "fill-extrusion",
          source: "bd",
          layout: { visibility: "none" },
          paint: {
            "fill-extrusion-color": "#e6dfd0",
            "fill-extrusion-height": ["get", "h"],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.85,
          },
        },
        firstSymbol,
      );
      m.addSource("terraces", { type: "geojson", data: EMPTY });
      m.addLayer({
        id: "terraces",
        type: "fill",
        source: "terraces",
        paint: {
          "fill-color": ["match", ["get", "state"], "sun", "#f2a900", "shade", "#6b7a8f", "night", "#2d3a5a", "#c8c2b4"],
          "fill-opacity": 0.75,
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
          "circle-radius": ["case", ["get", "sel"], 11, ["any", ["get", "fav"], ["get", "listed"]], 8, 6.5],
          "circle-color": [
            "match",
            ["get", "state"],
            "sun", ["case", ["get", "cloudy"], "#c9b37a", "#f2a900"],
            "shade", "#6b7a8f",
            "night", "#2d3a5a",
            "#9aa3ad",
          ],
          "circle-stroke-color": ["case", ["get", "sel"], "#111111", ["get", "fav"], "#d6336c", ["get", "listed"], "#7a3cff", "#ffffff"],
          "circle-stroke-width": ["case", ["any", ["get", "sel"], ["get", "fav"], ["get", "listed"]], 3, 1.5],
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
        paint: { "text-color": "#222", "text-halo-color": "#fff", "text-halo-width": 1.5 },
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
    m.on("moveend", emit);
    m.on("idle", () => {
      readBuildings();
      readVenues();
    });
    return () => {
      m.remove();
      map.current = null;
      ready.current = false;
    };
  }, []);

  /* Lumière des bâtiments 3D alignée sur le soleil */
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      const c = m.getCenter();
      const { altitude, bearing } = sunPosition(p.time, c.lat, c.lng);
      const alt = (altitude * 180) / Math.PI;
      const day = alt > 0;
      m.setLight({
        anchor: "map",
        position: [1.5, ((bearing * 180) / Math.PI + 360) % 360, day ? Math.min(89, 90 - alt) : 80],
        color: day ? "#fff4dc" : "#8a9bc4",
        intensity: day ? 0.55 : 0.25,
      });
    };
    if (ready.current) apply();
  }, [p.time, isReady]);

  useEffect(() => {
    const m = map.current;
    if (m && ready.current && m.getLayer("buildings-3d")) {
      m.setPaintProperty("buildings-3d", "fill-extrusion-height", heightExpr(p.defaultHeight));
      lastSig.current = "";
    }
  }, [p.defaultHeight]);

  useEffect(() => {
    map.current?.easeTo({ pitch: p.pitch3d ? 55 : 0, duration: 600 });
  }, [p.pitch3d]);

  useEffect(() => {
    if (p.flyTo && map.current) map.current.flyTo({ center: [p.flyTo.lng, p.flyTo.lat], zoom: p.flyTo.zoom ?? Math.max(map.current.getZoom(), 16.5) });
  }, [p.flyTo]);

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
    const m = map.current;
    if (!m || !ready.current || !m.getLayer("bd-3d")) return;
    (m.getSource("bd") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: p.bdBuildings.map((b) => ({
        type: "Feature",
        properties: { h: b.height },
        geometry: { type: "Polygon", coordinates: [[...b.ring.map(([la, ln]) => [ln, la]), [b.ring[0][1], b.ring[0][0]]]] },
      })),
    });
    m.setLayoutProperty("bd-3d", "visibility", p.useBd ? "visible" : "none");
    if (m.getLayer("buildings-3d")) m.setLayoutProperty("buildings-3d", "visibility", p.useBd ? "none" : "visible");
  }, [p.bdBuildings, p.useBd, isReady]);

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
          state: p.sun.get(v.id)?.state ?? "unknown",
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

