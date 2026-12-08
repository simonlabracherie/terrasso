import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { SavedListItem, SunInfo, Venue } from "../lib/types";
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
  externalPins: SavedListItem[];
  cloudy: boolean;
  flyTo: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  onSelect: (id: string) => void;
  onMove: (m: MapMove) => void;
}

const COLORS = {
  sun: "#f2a900",
  sunCloudy: "#c9b37a",
  shade: "#6b7a8f",
  night: "#2d3a5a",
  unknown: "#9aa3ad",
};

export default function MapView(p: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const venueLayer = useRef<L.LayerGroup | null>(null);
  const shadowLayer = useRef<L.LayerGroup | null>(null);
  const pinLayer = useRef<L.LayerGroup | null>(null);
  const onMoveRef = useRef(p.onMove);
  const onSelectRef = useRef(p.onSelect);
  onMoveRef.current = p.onMove;
  onSelectRef.current = p.onSelect;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { preferCanvas: true, zoomControl: false }).setView([48.8566, 2.3522], 16);
    L.control.zoom({ position: "bottomright" }).addTo(m);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
      maxZoom: 20,
      subdomains: "abcd",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>',
    }).addTo(m);
    shadowLayer.current = L.layerGroup().addTo(m);
    pinLayer.current = L.layerGroup().addTo(m);
    venueLayer.current = L.layerGroup().addTo(m);
    const emit = () => {
      const b = m.getBounds();
      const c = m.getCenter();
      onMoveRef.current({
        bbox: { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() },
        center: { lat: c.lat, lng: c.lng },
        zoom: m.getZoom(),
      });
    };
    m.on("moveend", emit);
    map.current = m;
    emit();
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    if (p.flyTo && map.current) map.current.flyTo([p.flyTo.lat, p.flyTo.lng], p.flyTo.zoom ?? Math.max(map.current.getZoom(), 17));
  }, [p.flyTo]);

  useEffect(() => {
    const layer = shadowLayer.current;
    if (!layer) return;
    layer.clearLayers();
    for (const poly of p.shadows) {
      L.polygon(poly, { stroke: false, fillColor: "#1e2a44", fillOpacity: 0.18, interactive: false }).addTo(layer);
    }
  }, [p.shadows]);

  useEffect(() => {
    const layer = pinLayer.current;
    if (!layer) return;
    layer.clearLayers();
    for (const it of p.externalPins) {
      if (it.lat == null || it.lng == null) continue;
      L.circleMarker([it.lat, it.lng], { radius: 5, color: "#7a3cff", weight: 2, fillOpacity: 0.2 })
        .bindTooltip(`${it.title} (liste Google, non trouvé dans OSM)`)
        .addTo(layer);
    }
  }, [p.externalPins]);

  useEffect(() => {
    const layer = venueLayer.current;
    if (!layer) return;
    layer.clearLayers();
    for (const v of p.venues) {
      const s = p.sun.get(v.id);
      const fill = !s ? COLORS.unknown : s.state === "sun" ? (p.cloudy ? COLORS.sunCloudy : COLORS.sun) : COLORS[s.state];
      const fav = p.favorites.has(v.id);
      const sel = v.id === p.selectedId;
      const listed = p.inList.has(v.id);
      L.circleMarker([v.lat, v.lng], {
        radius: sel ? 10 : fav || listed ? 8 : 6,
        color: sel ? "#111" : fav ? "#d6336c" : listed ? "#7a3cff" : "#ffffff",
        weight: sel || fav || listed ? 3 : 1.5,
        fillColor: fill,
        fillOpacity: 0.95,
      })
        .bindTooltip(v.name, { direction: "top", offset: [0, -6] })
        .on("click", () => onSelectRef.current(v.id))
        .addTo(layer);
    }
  }, [p.venues, p.sun, p.favorites, p.inList, p.selectedId, p.cloudy]);

  return <div ref={el} className="map" />;
}
