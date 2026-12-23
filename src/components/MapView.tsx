import { useEffect, useRef, useState } from "react";
import maplibregl, { GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Building, Kind, SavedListItem, SunInfo, Venue } from "../lib/types";
import type { BBox } from "../lib/overpass";
import type { Polygon } from "../lib/parks";
import type { SpotKind } from "../lib/spots";
import { drawSunlit, imageCorners, type Sunlit } from "../lib/sunlit";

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
  /** Zones au sol éclairées par le soleil (null : couche masquée). */
  sunlit: Sunlit | null;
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
  /** Bancs ou fontaines du mode courant (vide en mode Terrasses). */
  outdoorSpots: { id: string; kind: MapSpotKind; lat: number; lng: number; state: string; off: boolean }[];
  /** Emprises des parcs du mode Parcs, couleur selon la part au soleil. */
  outdoorParks: { id: string; polygons: Polygon[]; color: string }[];
  outdoorSelected: string | null;
  onSelectOutdoor: (id: string) => void;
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
const BLANK_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** Couleurs d'état, identiques à l'interface ; « off » = fontaine indisponible. */
const STATE_FILL: Record<string, [string, string]> = {
  sun: ["#ffa600", "#ffffff"],
  partial: ["#ffd23f", "#6b4a00"],
  overcast: ["#a9b8cc", "#ffffff"],
  shade: ["#4b5bb0", "#ffffff"],
  night: ["#1f2547", "#cfd5e2"],
  unknown: ["#a9b8cc", "#ffffff"],
  off: ["#c9c4bb", "#ffffff"],
  // Toilettes : ouvertes ou fermées à l'heure choisie.
  open: ["#2f8f83", "#ffffff"],
  closed: ["#c9c4bb", "#ffffff"],
};
type MapSpotKind = SpotKind | "toilet";
const GLYPH: Record<MapSpotKind, string> = {
  bench: "M4 10h16M4 14h16M6 14v5M18 14v5M6 10V6M18 10V6M5 6h14",
  fountain: "M12 3s6 6.6 6 11a6 6 0 0 1-12 0c0-4.4 6-11 6-11Z",
  toilet: "M6 3h5v8H6zM4 11h16a8 8 0 0 1-8 7v3H8v-3.5A7 7 0 0 1 4 11Z",
};

/** Pictogrammes des bancs et fontaines : pastille de la couleur d'état, glyphe au trait, bord blanc. */
function addSpotImages(m: maplibregl.Map) {
  const px = 2; // haute densité
  const size = 30 * px;
  for (const kind of Object.keys(GLYPH) as MapSpotKind[])
    for (const [state, [fill, ink]] of Object.entries(STATE_FILL)) {
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const g = c.getContext("2d");
      if (!g) return;
      g.beginPath();
      g.arc(size / 2, size / 2, size / 2 - 2.5 * px, 0, Math.PI * 2);
      g.fillStyle = fill;
      g.shadowColor = "rgba(60, 40, 10, 0.35)";
      g.shadowBlur = 2 * px;
      g.fill();
      g.shadowColor = "transparent";
      g.lineWidth = 2 * px;
      g.strokeStyle = "#ffffff";
      g.stroke();
      const k = (size * 0.56) / 24;
      g.translate(size / 2 - 12 * k, size / 2 - 12 * k);
      g.scale(k, k);
      g.lineWidth = 2.2;
      g.lineCap = g.lineJoin = "round";
      g.strokeStyle = ink;
      g.stroke(new Path2D(GLYPH[kind]));
      m.addImage(`${kind}-${state}`, g.getImageData(0, 0, size, size), { pixelRatio: px });
    }
}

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
  const sunlitUrl = useRef<string | null>(null);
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
  

      // Image transparente de départ : la vraie image arrive avec les premières zones au soleil.
      m.addSource("sunlit", { type: "image", url: BLANK_PNG, coordinates: imageCorners({ south: 48.85, west: 2.34, north: 48.86, east: 2.35 }) });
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
      // Rayons du soleil au sol : au-dessus du fond de carte (routes, bâtiments du style),
      // juste sous nos emprises de bâtiments, pour qu'ils se lisent sur la chaussée et les trottoirs.
      m.addLayer(
        { id: "sunlit", type: "raster", source: "sunlit", paint: { "raster-opacity": 0.36, "raster-fade-duration": 0 } },
        m.getLayer("buildings-flat") ? "buildings-flat" : undefined,
      );
      m.addSource("parks", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "parks-fill", type: "fill", source: "parks", paint: { "fill-color": ["get", "color"], "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0.6, 17, 0.4, 19, 0.25] } }, "sunlit");
      m.addLayer(
        {
          id: "parks-line",
          type: "line",
          source: "parks",
          paint: { "line-color": ["case", ["get", "sel"], "#1d1a16", "#ffffff"], "line-width": ["case", ["get", "sel"], 2.5, 1.2] },
        },
        "sunlit",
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
      addSpotImages(m);
      m.addSource("spots", { type: "geojson", data: EMPTY });
      m.addLayer({
        id: "spots",
        type: "symbol",
        source: "spots",
        layout: {
          "icon-image": ["concat", ["get", "kind"], "-", ["get", "state"]],
          "icon-size": ["interpolate", ["linear"], ["zoom"], 14, ["case", ["get", "sel"], 0.95, 0.6], 17, ["case", ["get", "sel"], 1.35, 1]],
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "symbol-sort-key": ["case", ["get", "sel"], 2, 1],
        },
      });
      // Un banc dans un parc : le pictogramme passe avant l'emprise.
      m.on("click", (e) => {
        const layers = ["spots", "parks-fill"].filter((l) => m.getLayer(l));
        const f = m.queryRenderedFeatures(e.point, { layers }).sort((a, b) => layers.indexOf(a.layer.id) - layers.indexOf(b.layer.id))[0];
        const id = f?.properties?.id;
        if (id) cb.current.onSelectOutdoor(String(id));
      });
      for (const l of ["spots", "parks-fill"]) {
        m.on("mouseenter", l, () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", l, () => (m.getCanvas().style.cursor = ""));
      }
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
    const m = map.current;
    const src = m?.getSource("sunlit") as maplibregl.ImageSource | undefined;
    if (!m || !src) return;
    const s = p.sunlit;
    m.setLayoutProperty("sunlit", "visibility", s && s.sunUp ? "visible" : "none");
    if (!s || !s.sunUp) return;
    const canvas = document.createElement("canvas");
    drawSunlit(canvas, s);
    let cancelled = false;
    canvas.toBlob((blob) => {
      if (cancelled || !blob) return;
      const url = URL.createObjectURL(blob);
      src.updateImage({ url, coordinates: imageCorners(s.box) });
      if (sunlitUrl.current) URL.revokeObjectURL(sunlitUrl.current);
      sunlitUrl.current = url;
    });
    return () => {
      cancelled = true;
    };
  }, [p.sunlit, isReady]);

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

  useEffect(() => {
    if (!ready.current) return;
    const src = map.current?.getSource("spots") as GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: p.outdoorSpots.map((x) => ({
        type: "Feature",
        properties: { id: x.id, kind: x.kind, state: x.off ? "off" : x.state in STATE_FILL ? x.state : "unknown", sel: x.id === p.outdoorSelected },
        geometry: { type: "Point", coordinates: [x.lng, x.lat] },
      })),
    });
  }, [p.outdoorSpots, p.outdoorSelected, isReady]);

  useEffect(() => {
    if (!ready.current) return;
    const src = map.current?.getSource("parks") as GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: p.outdoorParks.map((x) => ({
        type: "Feature",
        properties: { id: x.id, color: x.color, sel: x.id === p.outdoorSelected },
        geometry: {
          type: "MultiPolygon",
          coordinates: x.polygons.map((poly) => poly.map((r) => r.map(([la, ln]) => [ln, la]))),
        },
      })),
    });
  }, [p.outdoorParks, p.outdoorSelected, isReady]);

  return <div ref={el} className="map" />;
}

