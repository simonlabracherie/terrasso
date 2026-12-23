import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapView, { BUILDINGS_MIN_ZOOM, MapMove } from "./components/MapView";
import WeatherStrip from "./components/WeatherStrip";
import VenueDetail from "./components/VenueDetail";
import ListsPanel from "./components/ListsPanel";
import { fmtPrice, sunLabel } from "./components/format";
import { CompassIcon, ExposureIcon, GearIcon, HeartIcon, LocateIcon, SearchIcon, StarIcon, SunIcon } from "./components/Icons";
import { BBox, KIND_LABEL, expandBBox } from "./lib/overpass";
import { ShadowEngine, Timeline, computeTimeline, infoFromTimeline, sunPosition, sunTimes } from "./lib/sun";
import type { Sunlit } from "./lib/sunlit";
import { Weather, conditionsAt, fetchWeather, terraceVerdict } from "./lib/weather";
import { cachedRating, fetchGoogleRating } from "./lib/google";
import { VenueMatcher } from "./lib/takeout";
import { PARIS_BOUNDS, fetchParisTerraces, matchTerraces } from "./lib/parisTerraces";
import { exposureInfo, sunProbability, sunScore } from "./lib/exposure";
import { DATASET_VERSION, base64ToBytes, samplesFromRing, type VenuesFile } from "./lib/dataset";
import { sunSteps, timelineFromHorizon } from "./lib/horizon";
import { dayLabel, dayStretches, midnightPct, offsetOf, timeAtOffset, trackGradient, WINDOW_MIN } from "./lib/timeWindow";
import { fetchBdTopo, inFrance } from "./lib/bdtopo";
import type { Observation } from "./lib/validation";
import {
  CommunityMenu,
  CommunityPrice,
  backendConfigured,
  deleteObservation,
  ensureSession,
  checkAdmin,
  fetchCommunityMenus,
  fetchCommunityPrices,
  pullFavorites,
  pushFavorite,
  pushObservation,
  submitMenu,
  submitPrice,
} from "./lib/backend";
import { distanceM } from "./lib/geo";
import {
  MODE_LABEL,
  boxesIntersect,
  isSunny,
  loadParks,
  loadSpots,
  parkColor,
  parkDayTimeline,
  rankOf,
  spotTimeline,
  type Mode,
  type ParksData,
  type SpotsData,
} from "./lib/outdoor";
import OutdoorList from "./components/OutdoorList";
import { ParkDetail, SpotDetail, ToiletDetail } from "./components/OutdoorDetail";
import { loadToilets, toiletOpenAt, type Toilet } from "./lib/toilets";
import { goldenHour, lastSun, seesSunset, sunsetNote } from "./lib/sunset";

/** Parc « au coucher du soleil » : au moins un quart de sa surface encore au soleil. */
const PARK_SUNSET_SHARE = 0.25;
import { FOUNTAIN_GROUP_LABEL, FOUNTAIN_GROUPS, fountainGroup, type FountainGroup } from "./lib/spots";
import { UserData, loadUserData, saveUserData } from "./lib/storage";
import type { Building, GoogleRating, Kind, SavedListItem, SortKey, SunInfo, Terrace, TerraceShape, Venue } from "./lib/types";

const CELL = 0.01; // établissements : ~1,1 km × 0,75 km à Paris
const MIN_ZOOM_LOAD = BUILDINGS_MIN_ZOOM;
const BDCELL = 0.005; // cellules BD TOPO : ~550 m × 370 m à Paris, une requête chacune
const BD_MIN_ZOOM = 15;
const BD_CONCURRENCY = 3;
const SHADOW_MIN_ZOOM = 15;
/** Données précalculées par le serveur nocturne (scripts/build-paris.ts), servies avec l'app. */
const DATA_BASE = `${import.meta.env.BASE_URL}data/paris/`;

interface StaticData {
  file: VenuesFile;
  ids: Set<string>;
  horizons: Map<string, Uint8Array>;
  terraces: Map<string, Terrace[]>;
  shapes: Map<string, TerraceShape>;
}
const MAX_SUN_COMPUTE = 400;
const ALL_KINDS: Kind[] = ["bar", "pub", "restaurant", "cafe", "biergarten", "fast_food", "other"];

const cellKey = (i: number, j: number) => `${i}:${j}`;

function cellsFor(b: BBox, size = CELL) {
  const out: { i: number; j: number }[] = [];
  for (let i = Math.floor(b.south / size); i <= Math.floor(b.north / size); i++)
    for (let j = Math.floor(b.west / size); j <= Math.floor(b.east / size); j++) out.push({ i, j });
  return out;
}

const inBBox = (v: { lat: number; lng: number }, b: BBox) =>
  v.lat >= b.south && v.lat <= b.north && v.lng >= b.west && v.lng <= b.east;

function localDateStr(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function App() {
  const [data, setData] = useState<UserData>(loadUserData);
  useEffect(() => saveUserData(data), [data]);

  const [venues, setVenues] = useState<Map<string, Venue>>(new Map());
  const [buildings, setBuildings] = useState<Map<string, Building>>(new Map());
  const [terraces, setTerraces] = useState<Map<string, Terrace>>(new Map());

  // Données du serveur nocturne : lieux, terrasses, et journées de soleil des prochains jours.
  const [staticData, setStaticData] = useState<StaticData | null>(null);
  const staticRef = useRef<StaticData | null>(null);
  useEffect(() => {
    fetch(`${DATA_BASE}venues.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((f: VenuesFile | null) => {
        if (!f || f.version !== DATASET_VERSION || !Array.isArray(f.venues)) return;
        const ids = new Set<string>();
        const horizons = new Map<string, Uint8Array>();
        const tmap = new Map<string, Terrace[]>();
        const shapes = new Map<string, TerraceShape>();
        const vs: Venue[] = [];
        for (const { terraces: ts, hz, ...v } of f.venues) {
          ids.add(v.id);
          if (hz) horizons.set(v.id, base64ToBytes(hz));
          vs.push(v);
          tmap.set(
            v.id,
            ts.map((t, k) => {
              const id = `${v.id}#${k}`;
              shapes.set(id, { ring: t.ring, samples: samplesFromRing(t.ring) });
              const lat = (t.ring[0][0] + t.ring[2][0]) / 2;
              const lng = (t.ring[0][1] + t.ring[2][1]) / 2;
              return { ...t, id, lat, lng };
            }),
          );
        }
        const sd = { file: f, ids, horizons, terraces: tmap, shapes };
        staticRef.current = sd;
        // Les lieux du serveur remplacent ceux lus dans les tuiles sur sa zone (identifiants OSM stables).
        setVenues((prev) => {
          const next = new Map<string, Venue>();
          for (const [id, v] of prev) if (!(id.startsWith("poi/") && inBBox(v, f.bounds))) next.set(id, v);
          for (const v of vs) next.set(v.id, v);
          return next;
        });
        setStaticData(sd);
      })
      .catch(() => undefined); // pas de données serveur : tout est calculé dans le navigateur
  }, []);
  // Bâtiments IGN BD TOPO (hauteurs mesurées) ; les tuiles servent de repli hors des cellules chargées.
  const [bdBuildings, setBdBuildings] = useState<Map<string, Building>>(new Map());
  const bdCells = useRef(new Set<string>());
  const bdInFlight = useRef(new Set<string>());
  const [bdVersion, setBdVersion] = useState(0);
  const [bdError, setBdError] = useState<string | null>(null);

  // Backend (Supabase) : prix communautaires, favoris et observations synchronisés.
  const [sync, setSync] = useState<"local" | "connecting" | "on" | "error">(backendConfigured() ? "connecting" : "local");
  const [syncError, setSyncError] = useState<string | null>(null);
  /** Compte administrateur reconnu par la base (table admins) : publie et valide les photos. */
  const [isAdmin, setIsAdmin] = useState(false);
  const [community, setCommunity] = useState<Map<string, CommunityPrice>>(new Map());
  const [communityMenus, setCommunityMenus] = useState<Map<string, CommunityMenu>>(new Map());
  const loadedCells = useRef(new Set<string>());
  const [view, setView] = useState<MapMove | null>(null);
  const [status, setStatus] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const [live, setLive] = useState(true);
  const [time, setTime] = useState(() => new Date());
  /** Heure réelle, rafraîchie chaque minute : début de la fenêtre du curseur (maintenant à + 24 h). */
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    // En direct, l'heure suit l'horloge ; une heure choisie qui devient passée repasse en direct.
    if (live) setTime(now);
    else if (time < now) setLive(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, now]);
  /** Choix d'une heure : bornée à la fenêtre ; maintenant ou avant, on repasse en direct. */
  const pickTime = (t: Date | null) => {
    const n = new Date();
    if (!t || t <= n) {
      setNow(n);
      setLive(true);
      return;
    }
    setLive(false);
    setTime(new Date(Math.min(t.getTime(), n.getTime() + WINDOW_MIN * 60_000)));
  };

  const [weather, setWeather] = useState<Weather | null>(null);
  const weatherCenter = useRef<{ lat: number; lng: number } | null>(null);

  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("sun");
  const [kinds, setKinds] = useState<Set<Kind>>(new Set<Kind>(["bar"]));
  const [onlySun, setOnlySun] = useState(false);
  /** « Coucher de soleil » : lieux au soleil jusqu'au coucher, du dernier rayon au premier. */
  const [sunsetOnly, setSunsetOnly] = useState(false);
  const [fountainGroups, setFountainGroups] = useState<Set<FountainGroup>>(new Set(FOUNTAIN_GROUPS));
  const [onlyFav, setOnlyFav] = useState(false);
  const onlyTerrace = false; // le tri par terrasse est désormais appliqué à la source (hasTerrace)
  const [maxPrice, setMaxPrice] = useState<string>("");
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [showShadows, setShowShadows] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Mode affiché : terrasses (par défaut), bancs, parcs ou fontaines. Un seul à la fois.
  const [mode, setMode] = useState<Mode>("terraces");
  const [outdoorSel, setOutdoorSel] = useState<string | null>(null);
  const [panel, setPanel] = useState(false);
  // Rotation de la carte : l'aiguille suit via une ref, pour ne pas recalculer toute l'app à chaque image.
  const needleRef = useRef<HTMLSpanElement>(null);
  const [rotated, setRotated] = useState(false);
  const [northNonce, setNorthNonce] = useState(0);
  const onRotate = (bearing: number) => {
    if (needleRef.current) needleRef.current.style.transform = `rotate(${-bearing}deg)`;
    setRotated(Math.abs(bearing) > 0.1);
  };
  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; zoom?: number; nonce: number } | null>(null);
  const [google, setGoogle] = useState<Record<string, GoogleRating>>({});

  /* ---------- Établissements et bâtiments : lus dans les tuiles vectorielles de la carte (aucune requête dédiée).
     Seules les terrasses Ville de Paris sont téléchargées, par cellules de 0,01°. ---------- */
  const loadView = useCallback(async (m: MapMove) => {
    if (m.zoom < MIN_ZOOM_LOAD) {
      setStatus("Zoome davantage pour afficher les bars et restaurants.");
      return;
    }
    const sd = staticRef.current;
    const missing = cellsFor(m.bbox).filter(
      ({ i, j }) =>
        !loadedCells.current.has(cellKey(i, j)) &&
        !(sd && inBBox({ lat: (i + 0.5) * CELL, lng: (j + 0.5) * CELL }, sd.file.bounds)),
    );
    if (missing.length === 0) {
      setStatus("");
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setLoading(true);
    setStatus("Chargement des terrasses Ville de Paris…");
    try {
      const box: BBox = {
        south: Math.min(...missing.map((x) => x.i)) * CELL,
        north: (Math.max(...missing.map((x) => x.i)) + 1) * CELL,
        west: Math.min(...missing.map((x) => x.j)) * CELL,
        east: (Math.max(...missing.map((x) => x.j)) + 1) * CELL,
      };
      const ts = await fetchParisTerraces(box, ac.signal);
      if (ts.length)
        setTerraces((prev) => {
          const next = new Map(prev);
          ts.forEach((t) => next.set(t.id, t));
          return next;
        });
      missing.forEach(({ i, j }) => loadedCells.current.add(cellKey(i, j)));
      setStatus("");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setStatus(`Terrasses Ville de Paris indisponibles (${(e as Error).message}).`);
    } finally {
      if (abortRef.current === ac) setLoading(false);
    }
  }, []);

  const onBuildings = useCallback((bs: Building[]) => {
    setBuildings(new Map(bs.map((b) => [b.id, b])));
  }, []);

  const loadBdTopo = useCallback(
    (m: MapMove) => {
      if (m.zoom < BD_MIN_ZOOM || bdError || !inFrance(m.bbox)) return;
      const sd = staticRef.current;
      if (sd && inBBox(m.center, sd.file.bounds)) return; // profils d'horizon déjà calculés avec l'IGN
      const want = cellsFor(expandBBox(m.bbox, 150), BDCELL)
        .filter(({ i, j }) => !bdCells.current.has(cellKey(i, j)) && !bdInFlight.current.has(cellKey(i, j)))
        .sort(
          (a, b) =>
            Math.hypot((a.i + 0.5) * BDCELL - m.center.lat, (a.j + 0.5) * BDCELL - m.center.lng) -
            Math.hypot((b.i + 0.5) * BDCELL - m.center.lat, (b.j + 0.5) * BDCELL - m.center.lng),
        );
      if (!want.length) return;
      want.forEach(({ i, j }) => bdInFlight.current.add(cellKey(i, j)));
      const queue = [...want];
      const worker = async () => {
        for (let c = queue.shift(); c; c = queue.shift()) {
          const k = cellKey(c.i, c.j);
          try {
            const box: BBox = { south: c.i * BDCELL, north: (c.i + 1) * BDCELL, west: c.j * BDCELL, east: (c.j + 1) * BDCELL };
            const bs = await fetchBdTopo(box, data.settings.defaultBuildingHeight);
            setBdBuildings((prev) => {
              const next = new Map(prev);
              bs.forEach((b) => next.set(b.id, b));
              return next;
            });
            bdCells.current.add(k);
            setBdVersion((v) => v + 1);
          } catch (e) {
            // Échec réseau ou CORS : hauteurs des tuiles en attendant, nouvel essai dans 1 min.
            setBdError((e as Error).message);
            queue.length = 0;
            setTimeout(() => setBdError(null), 60_000);
          } finally {
            bdInFlight.current.delete(k);
          }
        }
      };
      for (let w = 0; w < Math.min(BD_CONCURRENCY, want.length); w++) worker();
    },
    [bdError, data.settings.defaultBuildingHeight],
  );

  const bdCellOf = (lat: number, lng: number) => cellKey(Math.floor(lat / BDCELL), Math.floor(lng / BDCELL));

  const onVenues = useCallback((vs: Venue[]) => {
    const sd = staticRef.current;
    setVenues((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const v of vs)
        if (!next.has(v.id) && !(sd && inBBox(v, sd.file.bounds))) {
          next.set(v.id, v);
          changed = true;
        }
      return changed ? next : prev;
    });
  }, []);

  const onMove = useCallback(
    (m: MapMove) => {
      setView(m);
      loadView(m);
      loadBdTopo(m);
      const c = weatherCenter.current;
      if (!c || distanceM(c.lat, c.lng, m.center.lat, m.center.lng) > 5000) {
        weatherCenter.current = m.center;
        fetchWeather(m.center.lat, m.center.lng).then(setWeather).catch(() => setWeather(null));
      }
    },
    [loadView, loadBdTopo],
  );

  useEffect(() => {
    const id = setInterval(() => {
      const c = weatherCenter.current;
      if (c) fetchWeather(c.lat, c.lng).then(setWeather).catch(() => undefined);
    }, 10 * 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!backendConfigured()) return;
    (async () => {
      try {
        await ensureSession();
        const remote = await pullFavorites();
        setData((d) => {
          const local = new Set(d.favorites);
          // Les favoris locaux absents du serveur y sont envoyés une fois.
          d.favorites.filter((id) => !remote.includes(id)).forEach((id) => {
            const v = venues.get(id);
            pushFavorite(v ?? { id, name: "", lat: 0, lng: 0 }, true).catch(() => undefined);
          });
          return { ...d, favorites: [...new Set([...local, ...remote])] };
        });
        setSync("on");
        checkAdmin().then(setIsAdmin);
      } catch (e) {
        setSync("error");
        setSyncError((e as Error).message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshPrices = useCallback(
    (b: BBox) => {
      if (sync !== "on") return;
      fetchCommunityPrices(expandBBox(b, 200))
        .then((m) =>
          setCommunity((prev) => {
            const next = new Map(prev);
            m.forEach((v, k) => next.set(k, v));
            return next;
          }),
        )
        .catch((e) => setSyncError((e as Error).message));
      // Sans la migration 002, la vue des menus n'existe pas : le reste de l'app continue normalement.
      fetchCommunityMenus(expandBBox(b, 200))
        .then((m) => setCommunityMenus((prev) => new Map([...prev, ...m])))
        .catch(() => undefined);
    },
    [sync],
  );
  useEffect(() => {
    if (view && view.zoom >= MIN_ZOOM_LOAD) refreshPrices(view.bbox);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, sync]);

  /** Prix utilisé pour trier et filtrer : médiane communautaire (50 cl), sinon ma saisie. */
  const priceOf = useCallback(
    (id: string): { value: number; n: number } | null => {
      const c = community.get(id);
      if (c) return { value: Math.min(c.pint50, c.happy50 ?? Infinity), n: c.n };
      const own = data.prices[id];
      if (own) return { value: Math.min(own.pint, own.happyHour ?? Infinity) * (50 / (own.volumeCl ?? 50)), n: 0 };
      return null;
    },
    [community, data.prices],
  );

  /** Menu le moins cher d'un restaurant : médiane communautaire, sinon ma saisie. */
  const menuOf = (v: Venue): { value: number; n: number } | null => {
    if (v.kind !== "restaurant") return null;
    const c = communityMenus.get(v.id);
    const m = c ?? data.menus[v.id];
    const value = Math.min(m?.lunch ?? Infinity, m?.dinner ?? Infinity);
    return Number.isFinite(value) ? { value, n: c?.n ?? 0 } : null;
  };

  /* ---------- Moteur d'ombres ---------- */
  // Les bâtiments arrivent par vagues (tuiles, cellules IGN) : on regroupe les mises à jour pour ne
  // reconstruire le moteur (et recalculer les journées) qu'une fois la vague terminée.
  const [engineInput, setEngineInput] = useState<Building[]>([]);
  useEffect(() => {
    const id = setTimeout(
      () => {
        const out: Building[] = [...bdBuildings.values()];
        for (const b of buildings.values()) if (!bdCells.current.has(bdCellOf(b.ring[0][0], b.ring[0][1]))) out.push(b);
        setEngineInput(out);
      },
      bdInFlight.current.size > 0 ? 1500 : 300,
    );
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bdBuildings, buildings, bdVersion]);

  const engineId = useRef(0);
  const engine = useMemo(() => {
    if (engineInput.length === 0) return null;
    engineId.current++;
    const first = engineInput[0];
    return new ShadowEngine(engineInput, { lat: first.ring[0][0], lng: first.ring[0][1] });
  }, [engineInput]);

  const allVenues = useMemo(() => [...venues.values()], [venues]);
  const matcher = useMemo(() => new VenueMatcher(allVenues), [allVenues]);

  /* ---------- Listes Google : correspondances ---------- */
  const listMatches = useMemo(() => {
    const byList = new Map<string, Set<string>>();
    const unmatched = new Map<string, SavedListItem[]>();
    const anyList = new Set<string>();
    for (const l of data.lists) {
      const ids = new Set<string>();
      const miss: SavedListItem[] = [];
      for (const it of l.items) {
        const v = matcher.match(it);
        if (v) {
          ids.add(v.id);
          anyList.add(v.id);
        } else miss.push(it);
      }
      byList.set(l.id, ids);
      unmatched.set(l.id, miss);
    }
    return { byList, unmatched, anyList };
  }, [data.lists, matcher]);

  /* ---------- Terrasses Ville de Paris ---------- */
  const allTerraces = useMemo(() => [...terraces.values()], [terraces]);
  const terracesByVenue = useMemo(() => {
    const sd = staticData;
    const dyn = sd ? allTerraces.filter((t) => !inBBox(t, sd.file.bounds)) : allTerraces;
    const out = matchTerraces(dyn, sd ? allVenues.filter((v) => !sd.ids.has(v.id)) : allVenues);
    if (sd) for (const [id, ts] of sd.terraces) out.set(id, ts);
    return out;
  }, [allTerraces, allVenues, staticData]);
  const openTerraces = useCallback((id: string) => (terracesByVenue.get(id) ?? []).filter((t) => !t.closed), [terracesByVenue]);

  /**
   * Lieux retenus : à Paris, uniquement ceux qui ont une terrasse ouverte autorisée.
   * Hors Paris (pas de données de terrasses), tous les établissements.
   */
  const hasTerrace = useCallback(
    (v: Venue) => openTerraces(v.id).length > 0 || v.outdoorSeating === true || !inBBox(v, PARIS_BOUNDS),
    [openTerraces],
  );

  /* ---------- Établissements dans la vue + soleil ---------- */
  const viewVenues = useMemo(() => {
    if (!view) return [];
    const b = expandBBox(view.bbox, 50);
    return allVenues.filter((v) => inBBox(v, b) && hasTerrace(v));
  }, [allVenues, view, hasTerrace]);

  // Rectangles reconstruits, mis en cache par moteur (ils dépendent des façades chargées).
  const shapeCache = useMemo(() => new Map<string, TerraceShape>(), [engine]);
  const shapeOf = useCallback(
    (t: Terrace): TerraceShape | null => {
      const st = staticData?.shapes.get(t.id);
      if (st) return st;
      if (!engine) return null;
      let sh = shapeCache.get(t.id);
      if (!sh) {
        sh = engine.terraceShape(t.lat, t.lng, t.length, t.width);
        shapeCache.set(t.id, sh);
      }
      return sh;
    },
    [engine, shapeCache, staticData],
  );

  const samplesOf = useCallback(
    (v: Venue): [number, number][] => {
      const s = openTerraces(v.id).flatMap((t) => shapeOf(t)?.samples ?? []);
      return s.length ? s.slice(0, 9) : [[v.lat, v.lng]];
    },
    [openTerraces, shapeOf],
  );

  // Journées précalculées, par lieu : calcul en tâche de fond, par petits lots, les plus proches d'abord.
  const timelines = useRef(new Map<string, { key: string; tl: Timeline }>());
  const [tlVersion, setTlVersion] = useState(0);
  const dayKey = localDateStr(time);

  // Profils d'horizon du serveur : journée de n'importe quel jour, calculée à la demande (≈ 0,05 ms par lieu).
  const steps = useMemo(() => {
    if (!staticData) return null;
    const b = staticData.file.bounds;
    return sunSteps(time, (b.south + b.north) / 2, (b.west + b.east) / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staticData, dayKey]);
  const horizonCache = useMemo(() => new Map<string, Timeline>(), [steps]);
  const horizonTimeline = useCallback(
    (id: string): Timeline | undefined => {
      if (!steps) return undefined;
      let tl = horizonCache.get(id);
      if (!tl) {
        const prof = staticData?.horizons.get(id);
        if (!prof) return undefined;
        tl = timelineFromHorizon(prof, steps, staticData!.file.horizon);
        horizonCache.set(id, tl);
      }
      return tl;
    },
    [steps, horizonCache, staticData],
  );

  /** Journée d'un lieu : serveur si disponible, sinon calcul local (éventuellement d'un autre moteur, le temps du recalcul). */
  const timelineFor = (id: string): Timeline | undefined => horizonTimeline(id) ?? timelines.current.get(id)?.tl;
  const [computing, setComputing] = useState(0);
  useEffect(() => {
    if (!engine || !view) return;
    const eid = engineId.current;
    const c = view.center;
    const queue = viewVenues
      .filter((v) => !staticData?.horizons.has(v.id) && timelines.current.get(v.id)?.key !== `${eid}|${dayKey}`)
      .sort((a, b) => distanceM(c.lat, c.lng, a.lat, a.lng) - distanceM(c.lat, c.lng, b.lat, b.lng))
      .slice(0, MAX_SUN_COMPUTE);
    if (!queue.length) return;
    let cancelled = false;
    setComputing(queue.length);
    const day = new Date(time);
    const tick = () => {
      if (cancelled) return;
      const start = performance.now();
      while (queue.length && performance.now() - start < 14) {
        const v = queue.shift()!;
        timelines.current.set(v.id, { key: `${eid}|${dayKey}`, tl: computeTimeline(engine, samplesOf(v), day) });
      }
      setTlVersion((x) => x + 1);
      setComputing(queue.length);
      if (queue.length) setTimeout(tick, 0);
    };
    const id = setTimeout(tick, 0);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, viewVenues, dayKey, samplesOf, staticData]);

  // Météo heure par heure → probabilité que le soleil perce (durée d'ensoleillement / 3600).
  const prob = useMemo(() => sunProbability(weather, live), [weather, live]);

  const sunFor = useCallback(
    (v: Venue): SunInfo | undefined => {
      let tl = timelineFor(v.id);
      if (!tl) {
        if (!engine) return undefined;
        tl = computeTimeline(engine, samplesOf(v), time);
        timelines.current.set(v.id, { key: `${engineId.current}|${dayKey}`, tl });
      }
      return exposureInfo(tl, time, prob, infoFromTimeline(tl, time));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, samplesOf, time, dayKey, tlVersion, prob, horizonTimeline],
  );

  // Lecture des journées croisée avec la météo : instantané quand on bouge le curseur.
  const sun = useMemo(() => {
    const out = new Map<string, SunInfo>();
    for (const v of viewVenues) {
      const tl = timelineFor(v.id);
      if (tl) out.set(v.id, exposureInfo(tl, time, prob, infoFromTimeline(tl, time)));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewVenues, time, tlVersion, prob, horizonTimeline]);

  const terraceShapes = useMemo(() => {
    if (!engine || !view || view.zoom < 15.5) return [];
    const out: { ring: [number, number][]; state: string }[] = [];
    for (const v of viewVenues) {
      const st = sun.get(v.id)?.exposure ?? sun.get(v.id)?.state ?? "unknown";
      for (const t of openTerraces(v.id)) {
        const sh = shapeOf(t);
        if (sh) out.push({ ring: sh.ring, state: st });
      }
    }
    return out;
  }, [engine, view, viewVenues, openTerraces, shapeOf, sun]);

  // Ombres dessinées : coûteuses, on attend que le curseur s'arrête (150 ms) avant de les recalculer.
  const [shadowTime, setShadowTime] = useState(time);
  useEffect(() => {
    const id = setTimeout(() => setShadowTime(time), 150);
    return () => clearTimeout(id);
  }, [time]);
  // Rayons du soleil : la zone affichée moins les ombres portées (dessinées en négatif par MapView).
  const sunlit = useMemo<Sunlit | null>(() => {
    if (!engine || !view || !showShadows || view.zoom < SHADOW_MIN_ZOOM) return null;
    const b = expandBBox(view.bbox, 60);
    const sunUp = sunPosition(shadowTime, view.center.lat, view.center.lng).altitude > 0;
    // Les ombres viennent aussi des immeubles un peu hors champ.
    const src = expandBBox(b, 150);
    const shadows = sunUp ? engine.shadowPolygons(shadowTime, (bd) => inBBox({ lat: bd.ring[0][0], lng: bd.ring[0][1] }, src)) : [];
    return { box: b, shadows, sunUp };
  }, [engine, view, showShadows, shadowTime]);

  const wx = conditionsAt(weather, time, live);
  const cloud = wx ? wx.cloud : null;
  const cloudy = cloud != null && cloud >= 70;

  /* ---------- Bancs, fontaines, parcs : chargés seulement à l'ouverture du mode ---------- */
  const [spotsData, setSpotsData] = useState<SpotsData | null>(null);
  const [parksData, setParksData] = useState<ParksData | null>(null);
  const [outdoorStatus, setOutdoorStatus] = useState("");
  const outdoorLoading = useRef(new Set<string>());
  useEffect(() => {
    const want = mode === "parks" ? "parks" : mode === "benches" || mode === "fountains" ? "spots" : null;
    if (!want || (want === "parks" ? parksData : spotsData) || outdoorLoading.current.has(want)) return;
    outdoorLoading.current.add(want);
    setOutdoorStatus(want === "parks" ? "Chargement des parcs…" : "Chargement des bancs et fontaines…");
    const done = () => {
      outdoorLoading.current.delete(want);
      setOutdoorStatus("");
    };
    if (want === "parks")
      loadParks(DATA_BASE)
        .then((d) => (setParksData(d), done()))
        .catch(() => (done(), setOutdoorStatus("Parcs indisponibles pour l'instant.")));
    else
      loadSpots(DATA_BASE)
        .then((d) => (setSpotsData(d), done()))
        .catch(() => (done(), setOutdoorStatus("Bancs et fontaines indisponibles pour l'instant.")));
  }, [mode, parksData, spotsData]);

  // Toilettes : open data de la Ville, chargées à l'ouverture du mode WC.
  const [toilets, setToilets] = useState<Toilet[] | null>(null);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [onlyPmr, setOnlyPmr] = useState(false);
  useEffect(() => {
    if (mode !== "toilets" || toilets || outdoorLoading.current.has("toilets")) return;
    outdoorLoading.current.add("toilets");
    setOutdoorStatus("Chargement des toilettes…");
    loadToilets()
      .then((t) => (setToilets(t), setOutdoorStatus("")))
      .catch(() => setOutdoorStatus("Toilettes indisponibles pour l'instant."))
      .finally(() => outdoorLoading.current.delete("toilets"));
  }, [mode, toilets]);

  const pickMode = (m: Mode) => {
    setMode(m);
    setQ("");
    setSelectedId(null);
    setOutdoorSel(null);
  };

  // Course du soleil du jour, une fois pour tout Paris.
  const outSteps = useMemo(() => sunSteps(time, 48.8566, 2.3522), [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const outCache = useMemo(() => new Map<string, Timeline>(), [outSteps, spotsData, parksData]);
  const spotTl = (sp: SpotsData["spots"][number]) => {
    let tl = outCache.get(sp.id);
    if (!tl) outCache.set(sp.id, (tl = spotTimeline(spotsData!, sp, outSteps)));
    return tl;
  };
  const parkTl = (pk: ParksData["parks"][number]) => {
    let tl = outCache.get(pk.id);
    if (!tl) outCache.set(pk.id, (tl = parkDayTimeline(parksData!, pk, outSteps)));
    return tl;
  };

  const spotById = useMemo(() => new Map((spotsData?.spots ?? []).map((x) => [x.id, x])), [spotsData]);
  const parkById = useMemo(() => new Map((parksData?.parks ?? []).map((k) => [k.id, k])), [parksData]);
  const viewSpots = useMemo(() => {
    if (!spotsData || !view || (mode !== "benches" && mode !== "fountains")) return [];
    const kind = mode === "benches" ? "bench" : "fountain";
    const b = expandBBox(view.bbox, 50);
    return spotsData.spots.filter((x) => x.kind === kind && inBBox(x, b));
  }, [spotsData, view, mode]);
  const viewParks = useMemo(() => {
    if (!parksData || !view || mode !== "parks") return [];
    const b = expandBBox(view.bbox, 50);
    return parksData.parks.filter((k) => boxesIntersect(k.box, b));
  }, [parksData, view, mode]);

  const outdoorSun = useMemo(() => {
    const out = new Map<string, SunInfo>();
    for (const x of viewSpots) {
      const tl = spotTl(x);
      out.set(x.id, exposureInfo(tl, time, prob, infoFromTimeline(tl, time)));
    }
    const needle = q.trim().toLowerCase();
    const extra = needle && parksData && mode === "parks" ? parksData.parks.filter((k) => k.name.toLowerCase().includes(needle)) : [];
    for (const k of new Set([...viewParks, ...extra])) {
      const tl = parkTl(k);
      out.set(k.id, exposureInfo(tl, time, prob, infoFromTimeline(tl, time)));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewSpots, viewParks, parksData, mode, q, time, prob, outCache]);

  /** Triés par soleil (soleil, éclaircies, couvert, ombre, nuit) puis distance ; fontaines indisponibles en dernier. */
  const outdoorSorted = useMemo(() => {
    const c = view?.center ?? { lat: 48.8566, lng: 2.3522 };
    const dist = (x: { lat: number; lng: number }) => distanceM(c.lat, c.lng, x.lat, x.lng);
    const needle = q.trim().toLowerCase();
    const spots = viewSpots
      .filter((x) => !sunsetOnly || (x.fountain?.available !== false && seesSunset(spotTl(x))))
      .filter((x) => !onlySun || (isSunny(outdoorSun.get(x.id)) && x.fountain?.available !== false))
      .filter((x) => !x.fountain || fountainGroups.has(fountainGroup(x.fountain.type)))
      .filter((x) => !needle || (x.fountain?.place ?? "").toLowerCase().includes(needle))
      .sort(
        (a, b) =>
          Number(a.fountain?.available === false) - Number(b.fountain?.available === false) ||
          (sunsetOnly ? (lastSun(spotTl(b)) ?? 0) - (lastSun(spotTl(a)) ?? 0) : rankOf(outdoorSun.get(a.id)) - rankOf(outdoorSun.get(b.id))) ||
          dist(a) - dist(b),
      );
    // Recherche d'un parc par son nom : dans tout Paris, pas seulement la zone affichée.
    const parkBase = needle && parksData && mode === "parks" ? parksData.parks : viewParks;
    const parks = parkBase
      .filter((k) => !sunsetOnly || seesSunset(parkTl(k), PARK_SUNSET_SHARE))
      .filter((k) => !onlySun || isSunny(outdoorSun.get(k.id), true))
      .filter((k) => !needle || k.name.toLowerCase().includes(needle))
      .sort((a, b) => {
        const sa = outdoorSun.get(a.id), sb = outdoorSun.get(b.id);
        if (sunsetOnly) {
          const d = (lastSun(parkTl(b), PARK_SUNSET_SHARE) ?? 0) - (lastSun(parkTl(a), PARK_SUNSET_SHARE) ?? 0);
          if (d) return d;
        }
        // Parcs : au moins la moitié au soleil d'abord, puis la plus grande part, puis le plus proche.
        return rankOf(sa) - rankOf(sb) || (sb?.sunShare ?? 0) - (sa?.sunShare ?? 0) || dist(a) - dist(b);
      });
    return { spots, parks };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewSpots, viewParks, parksData, mode, outdoorSun, onlySun, sunsetOnly, fountainGroups, q, view]);

  /** Toilettes de la zone affichée (ou de tout Paris en recherche), triées par distance. */
  const toiletsSorted = useMemo(() => {
    if (mode !== "toilets" || !toilets || !view) return [];
    const c = view.center;
    const needle = q.trim().toLowerCase();
    const b = expandBBox(view.bbox, 50);
    return toilets
      .filter((t) => (needle ? t.address.toLowerCase().includes(needle) : inBBox(t, b)))
      .filter((t) => !onlyOpen || toiletOpenAt(t, time) === true)
      .filter((t) => !onlyPmr || t.pmr)
      .map((t) => ({ t, d: distanceM(c.lat, c.lng, t.lat, t.lng) }))
      .sort((a, b2) => Number(!a.t.inService) - Number(!b2.t.inService) || a.d - b2.d)
      .map((x) => x.t);
  }, [mode, toilets, view, q, onlyOpen, onlyPmr, time]);

  // Données de la carte, mémorisées : la carte ne se redessine que si elles changent.
  const mapSpots = useMemo(
    () =>
      mode === "toilets"
        ? toiletsSorted.map((t) => {
            const open = toiletOpenAt(t, time);
            return { id: t.id, kind: "toilet" as const, lat: t.lat, lng: t.lng, state: open === false ? "closed" : "open", off: !t.inService };
          })
        : outdoorSorted.spots.map((x) => ({
        id: x.id,
        kind: x.kind,
        lat: x.lat,
        lng: x.lng,
        state: outdoorSun.get(x.id)?.exposure ?? outdoorSun.get(x.id)?.state ?? "unknown",
        off: x.fountain?.available === false,
      })),
    [mode, toiletsSorted, time, outdoorSorted, outdoorSun],
  );
  const mapParks = useMemo(
    () => outdoorSorted.parks.map((k) => ({ id: k.id, polygons: k.polygons, color: parkColor(outdoorSun.get(k.id)) })),
    [outdoorSorted, outdoorSun],
  );

  const selectedSpot = outdoorSel && spotsData ? spotsData.spots.find((x) => x.id === outdoorSel) ?? null : null;
  const selectedToilet = mode === "toilets" && outdoorSel && toilets ? toilets.find((t) => t.id === outdoorSel) ?? null : null;
  const selectedPark = outdoorSel && parksData ? parksData.parks.find((k) => k.id === outdoorSel) ?? null : null;

  /* ---------- Filtres et tri ---------- */
  const favorites = useMemo(() => new Set(data.favorites), [data.favorites]);
  const ratingOf = (id: string) => google[id]?.rating ?? data.myRatings[id];

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const mp = parseFloat(maxPrice.replace(",", "."));
    const listIds = activeListId ? listMatches.byList.get(activeListId) : null;
    // Avec un filtre favoris ou liste, on garde aussi les lieux hors de la vue.
    const base = onlyFav || listIds ? allVenues : viewVenues;
    return base.filter((v) => {
      if (!kinds.has(v.kind)) return false;
      if (needle && !v.name.toLowerCase().includes(needle) && !(v.cuisine ?? "").toLowerCase().includes(needle)) return false;
      if (onlyFav && !favorites.has(v.id)) return false;
      if (listIds && !listIds.has(v.id)) return false;
      if (onlyTerrace && v.outdoorSeating !== true && !terracesByVenue.has(v.id)) return false;
      if (onlySun && !["sun", "partial"].includes(sun.get(v.id)?.exposure ?? "")) return false;
      if (sunsetOnly) {
        const tl = timelineFor(v.id);
        if (!tl || !seesSunset(tl)) return false;
      }
      if (Number.isFinite(mp)) {
        const pr = priceOf(v.id);
        if (!pr || pr.value > mp) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allVenues, viewVenues, kinds, q, onlyFav, onlyTerrace, onlySun, sunsetOnly, maxPrice, activeListId, listMatches, favorites, sun, priceOf, terracesByVenue]);

  const sorted = useMemo(() => {
    const c = view?.center ?? { lat: 48.8566, lng: 2.3522 };
    const dist = (v: Venue) => distanceM(c.lat, c.lng, v.lat, v.lng);
    const rank: Record<string, number> = { sun: 0, partial: 1, overcast: 2, shade: 3, night: 4 };
    const arr = [...filtered];
    const cmp: Record<SortKey, (a: Venue, b: Venue) => number> = {
      sun: (a, b) => {
        // Rang : soleil > éclaircies > exposé sous ciel couvert > ombre > nuit.
        const sa = sun.get(a.id), sb = sun.get(b.id);
        const ra = sa ? rank[sa.exposure ?? sa.state] : 5, rb = sb ? rank[sb.exposure ?? sb.state] : 5;
        if (ra !== rb) return ra - rb;
        const ma = sa?.exposureMinutes ?? 9999, mb = sb?.exposureMinutes ?? 9999;
        if (ra === 0 && ma !== mb) return mb - ma; // au soleil : le plus durable d'abord
        if (ra === 1 || ra === 2) {
          const d = sunScore({ ...sb!, state: "sun" }) - sunScore({ ...sa!, state: "sun" });
          if (Math.abs(d) > 0.05) return d; // meilleure probabilité de soleil d'abord
        }
        // à l'ombre : soleil le plus proche d'abord (ombre jusqu'au coucher = en dernier)
        const na = sa?.nextExposure === "sun" || sa?.nextExposure === "partial" ? ma : 9999;
        const nb = sb?.nextExposure === "sun" || sb?.nextExposure === "partial" ? mb : 9999;
        if (ra === 3 && na !== nb) return na - nb;
        return dist(a) - dist(b);
      },
      beer: (a, b) => {
        const xa = priceOf(a.id)?.value ?? Infinity;
        const xb = priceOf(b.id)?.value ?? Infinity;
        return xa !== xb ? xa - xb : dist(a) - dist(b);
      },
      rating: (a, b) => {
        const xa = ratingOf(a.id) ?? -1, xb = ratingOf(b.id) ?? -1;
        return xa !== xb ? xb - xa : dist(a) - dist(b);
      },
      distance: (a, b) => dist(a) - dist(b),
      name: (a, b) => a.name.localeCompare(b.name, "fr"),
    };
    if (sunsetOnly) {
      // Coucher de soleil : le dernier rayon le plus tardif d'abord.
      const last = (v: Venue) => {
        const tl = timelineFor(v.id);
        return tl ? lastSun(tl) ?? 0 : 0;
      };
      return arr.sort((a, b) => last(b) - last(a) || dist(a) - dist(b));
    }
    return arr.sort(cmp[sort]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sort, sunsetOnly, sun, priceOf, data.myRatings, google, view]);

  /* ---------- Actions utilisateur ---------- */
  const update = (f: (d: UserData) => UserData) => setData((d) => f(d));
  const toggleFav = (id: string) => {
    const on = !data.favorites.includes(id);
    update((d) => ({ ...d, favorites: on ? [...d.favorites, id] : d.favorites.filter((x) => x !== id) }));
    if (sync === "on") {
      const v = venues.get(id);
      pushFavorite(v ?? { id, name: "", lat: 0, lng: 0 }, on).catch((e) => setSyncError((e as Error).message));
    }
  };

  const addObservation = (v: Venue, observed: Observation["observed"]) => {
    const info = sunFor(v);
    const ts = (terracesByVenue.get(v.id) ?? []).filter((t) => !t.closed);
    const o: Observation = {
      id: Math.random().toString(36).slice(2, 10),
      venueId: v.id,
      venueName: v.name,
      lat: v.lat,
      lng: v.lng,
      observedAt: new Date().toISOString(),
      predicted: info?.state ?? "unknown",
      exposure: info?.exposure,
      pSun: info?.pSun,
      sunShare: info?.sunShare,
      observed,
      cloud: cloud ?? undefined,
      heightSource: staticData?.horizons.has(v.id) ? "server" : bdCells.current.has(bdCellOf(v.lat, v.lng)) ? "bdtopo" : engine ? "tiles" : "unknown",
      terraceSource: ts.length ? "paris" : "point",
      defaultHeight: data.settings.defaultBuildingHeight,
    };
    update((d) => ({ ...d, observations: [...d.observations, o] }));
    if (sync === "on") pushObservation(o).catch((e) => setSyncError((e as Error).message));
    return o;
  };

  const fetchGoogle = async (v: Venue) => {
    const key = data.settings.googleApiKey;
    if (!key) return;
    const r = await fetchGoogleRating(key, v);
    setGoogle((g) => ({ ...g, [v.id]: r }));
  };

  const [bulk, setBulk] = useState(false);
  const fetchGoogleBulk = async () => {
    setBulk(true);
    try {
      for (const v of sorted.slice(0, 10)) if (!cachedRating(v.id)) await fetchGoogle(v);
    } catch (e) {
      setStatus(`Google : ${(e as Error).message}`);
    } finally {
      setBulk(false);
    }
  };

  const selected = selectedId ? venues.get(selectedId) ?? null : null;

  /* ---------- Curseur temporel ---------- */
  const center = view?.center ?? { lat: 48.8566, lng: 2.3522 };
  const st = sunTimes(time, center.lat, center.lng);
  /** Bouton « Coucher de soleil » : filtre et place l'heure 30 min avant le coucher. */
  const toggleSunset = () => {
    if (sunsetOnly) return setSunsetOnly(false);
    setSunsetOnly(true);
    const n = new Date();
    const tomorrow = new Date(n.getTime() + 864e5);
    const g = goldenHour(n, sunTimes(n, center.lat, center.lng).sunset, sunTimes(tomorrow, center.lat, center.lng).sunset);
    if (g) pickTime(g);
    else pickTime(null);
  };
  const sunsetChip = (
    <button className={sunsetOnly ? "chip on" : "chip"} onClick={toggleSunset} aria-pressed={sunsetOnly}>
      Coucher de soleil
    </button>
  );
  const sliderOffset = live ? 0 : offsetOf(now, time);

  const activeList = data.lists.find((l) => l.id === activeListId) ?? null;
  const externalPins = activeList ? (listMatches.unmatched.get(activeList.id) ?? []).filter((it) => it.lat != null) : [];

  /* ---------- Panneau glissant (mobile) ---------- */
  const [sheet, setSheet] = useState<"peek" | "half" | "full">("half");
  const sheetRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; h: number; moved: boolean } | null>(null);
  const mobile = () => window.matchMedia("(max-width: 760px)").matches;
  const snaps = () => ({ peek: 228, half: Math.round(window.innerHeight * 0.5), full: window.innerHeight - 56 });
  const onGrabDown = (e: React.PointerEvent) => {
    const el = sheetRef.current;
    if (!el || !mobile()) return;
    drag.current = { y: e.clientY, h: el.getBoundingClientRect().height, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    el.style.transition = "none";
  };
  const onGrabMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const el = sheetRef.current;
    if (!d || !el) return;
    const dy = d.y - e.clientY;
    if (Math.abs(dy) > 4) d.moved = true;
    el.style.height = `${Math.max(120, Math.min(snaps().full, d.h + dy))}px`;
  };
  const onGrabUp = () => {
    const d = drag.current;
    const el = sheetRef.current;
    drag.current = null;
    if (!d || !el) return;
    const h = el.getBoundingClientRect().height;
    el.style.transition = "";
    el.style.height = "";
    if (!d.moved) {
      setSheet((x) => (x === "peek" ? "half" : x === "half" ? "full" : "peek"));
      return;
    }
    const s = snaps();
    const best = (Object.entries(s) as [typeof sheet, number][]).sort((a, b) => Math.abs(a[1] - h) - Math.abs(b[1] - h))[0][0];
    setSheet(best);
  };

  useEffect(() => {
    if (selectedId || outdoorSel) bodyRef.current?.querySelector(".detail")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [selectedId, outdoorSel]);

  const pickOutdoor = (id: string, lat?: number, lng?: number) => {
    setOutdoorSel(id);
    if (lat != null && lng != null) setFlyTo({ lat, lng, nonce: Date.now() });
    setSheet((x) => (x === "peek" ? "half" : x));
  };
  const outdoorCount = mode === "parks" ? outdoorSorted.parks.length : mode === "toilets" ? toiletsSorted.length : outdoorSorted.spots.length;
  const outdoorNoun =
    mode === "toilets" ? (outdoorCount > 1 ? "toilettes" : "toilette") : mode === "parks" ? (outdoorCount > 1 ? "parcs et jardins" : "parc ou jardin") : mode === "benches" ? (outdoorCount > 1 ? "bancs" : "banc") : outdoorCount > 1 ? "fontaines" : "fontaine";
  const outdoorReady = mode === "parks" ? !!parksData : mode === "toilets" ? !!toilets : !!spotsData;
  const outdoorPanel =
    mode === "terraces" ? null : selectedToilet ? (
      <ToiletDetail key={selectedToilet.id} toilet={selectedToilet} time={time} onClose={() => setOutdoorSel(null)} />
    ) : selectedPark ? (
      <ParkDetail
        key={selectedPark.id}
        park={selectedPark}
        sun={outdoorSun.get(selectedPark.id) ?? (() => { const tl = parkTl(selectedPark); return exposureInfo(tl, time, prob, infoFromTimeline(tl, time)); })()}
        timeline={parkTl(selectedPark)}
        time={time}
        onClose={() => setOutdoorSel(null)}
      />
    ) : selectedSpot ? (
      <SpotDetail
        key={selectedSpot.id}
        spot={selectedSpot}
        sun={outdoorSun.get(selectedSpot.id) ?? (() => { const tl = spotTl(selectedSpot); return exposureInfo(tl, time, prob, infoFromTimeline(tl, time)); })()}
        onClose={() => setOutdoorSel(null)}
      />
    ) : (
      <>
        <div className="filters" role="toolbar" aria-label="Filtres">
          {mode === "toilets" ? (
            <>
              <button className={onlyOpen ? "chip on" : "chip"} onClick={() => setOnlyOpen((x) => !x)} aria-pressed={onlyOpen}>
                Ouvert {live ? "maintenant" : `à ${time.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`}
              </button>
              <button className={onlyPmr ? "chip on" : "chip"} onClick={() => setOnlyPmr((x) => !x)} aria-pressed={onlyPmr}>
                Accès PMR
              </button>
            </>
          ) : (
            <>
              <button className={onlySun ? "chip on" : "chip"} onClick={() => setOnlySun((x) => !x)} aria-pressed={onlySun}>
                <SunIcon size={15} /> {mode === "parks" ? "Au soleil (≥ 50 %)" : "Au soleil"}
              </button>
              {sunsetChip}
            </>
          )}
          <button className={showShadows ? "chip on" : "chip"} onClick={() => setShowShadows((x) => !x)} aria-pressed={showShadows}>
            Rayons
          </button>
        </div>
        {mode === "fountains" && (
          <div className="filters kinds" role="toolbar" aria-label="Types de fontaine">
            {FOUNTAIN_GROUPS.map((g) => (
              <button
                key={g}
                className={fountainGroups.has(g) ? "chip soft on" : "chip soft"}
                aria-pressed={fountainGroups.has(g)}
                onClick={() =>
                  setFountainGroups((s) => {
                    const n = new Set(s);
                    n.has(g) ? n.delete(g) : n.add(g);
                    return n;
                  })
                }
              >
                {FOUNTAIN_GROUP_LABEL[g]}
              </button>
            ))}
          </div>
        )}
        {showShadows && view && view.zoom < SHADOW_MIN_ZOOM && <p className="hint">Zoome pour afficher les rayons du soleil au sol.</p>}
        {outdoorReady && (
          <div className="count">
            <strong>{outdoorCount}</strong> {outdoorNoun}
          </div>
        )}
        <ul className="results">
          {outdoorReady && (
            <OutdoorList
              mode={mode}
              toilets={toiletsSorted}
              note={sunsetOnly ? (id) => {
                const sp = spotById.get(id);
                if (sp) return sunsetNote(spotTl(sp), 0, st.sunset);
                const pk = parkById.get(id);
                return pk ? sunsetNote(parkTl(pk), PARK_SUNSET_SHARE, st.sunset) : undefined;
              } : undefined}
              spots={outdoorSorted.spots}
              parks={outdoorSorted.parks}
              sun={outdoorSun}
              center={view?.center ?? null}
              time={time}
              onPick={pickOutdoor}
            />
          )}
          {outdoorReady && outdoorCount === 0 && (
            <li className="empty">
              {view && view.zoom < MIN_ZOOM_LOAD
                ? "Zoome sur un quartier."
                : mode === "toilets"
                  ? "Aucune toilette publique dans cette zone avec ces filtres."
                  : onlySun
                  ? `Aucun ${mode === "parks" ? "parc" : mode === "benches" ? "banc" : "point d'eau"} au soleil dans cette zone.`
                  : mode === "parks"
                    ? "Aucun parc ni jardin public dans cette zone."
                    : mode === "benches"
                      ? "Aucun banc recensé dans cette zone."
                      : "Aucune fontaine dans cette zone."}
            </li>
          )}
        </ul>
        <p className="credits">
          {mode === "toilets"
            ? "Horaires et accessibilité : Ville de Paris, open data. "
            : mode === "parks"
            ? "Part au soleil calculée sur une grille de 15 m, ombres des bâtiments seulement (pas des arbres). Horaires et végétation : Ville de Paris. "
            : "Ombres des bâtiments seulement (pas des arbres). "}
          Données © {mode === "benches" ? "OpenStreetMap" : mode === "fountains" ? "Eau de Paris" : "Ville de Paris"} (ODbL){mode === "toilets" ? "." : ", IGN (Licence Ouverte), Open-Meteo."}
        </p>
      </>
    );

  // Piste : jour et nuit sur les 24 h à venir, avec un trait à minuit.
  const mid = midnightPct(now);
  const track = `linear-gradient(90deg, transparent calc(${mid}% - 1px), var(--ink-3) calc(${mid}% - 1px), var(--ink-3) calc(${mid}% + 1px), transparent calc(${mid}% + 1px)), ${trackGradient(dayStretches(now, (d) => sunTimes(d, center.lat, center.lng)))}`;
  const isDay = time >= st.sunrise && time < st.sunset; // pictogramme du curseur : soleil ou lune
  const fmtHM = (d: Date) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

  return (
    <div className="app">
      <aside ref={sheetRef} className={`sheet ${sheet}`} aria-label="Terrasses">
        <div
          className="grab"
          onPointerDown={onGrabDown}
          onPointerMove={onGrabMove}
          onPointerUp={onGrabUp}
          onPointerCancel={onGrabUp}
        >
          <span className="handle" aria-hidden />
        </div>

        <header className="top">
          <div className="brand">
            <span className="logo" aria-hidden><SunIcon size={16} /></span>
            <h1>Terrasso</h1>
            <span className={`sync ${sync}`} title={syncError ?? (sync === "on" ? "Prix et favoris synchronisés" : undefined)}>
              {sync === "on" ? "Synchro" : sync === "connecting" ? "Connexion…" : sync === "error" ? "Hors ligne" : "Local"}
            </span>
          </div>
          <div className="search">
            <SearchIcon size={18} />
            <input
              type="search"
              placeholder={
                mode === "parks" ? "Rechercher un parc, un square…" : mode === "fountains" || mode === "toilets" ? "Rechercher une rue, un lieu…" : mode === "benches" ? "Bancs de la zone affichée" : "Rechercher un bar, une cuisine…"
              }
              disabled={mode === "benches"}
              value={mode === "benches" ? "" : q}
              onChange={(e) => setQ(e.target.value)}
              onFocus={() => setSheet("full")}
              aria-label="Rechercher"
            />
          </div>
          <div className="seg" role="radiogroup" aria-label="Que chercher au soleil ?">
            {(Object.keys(MODE_LABEL) as Mode[]).map((m) => (
              <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "on" : undefined} onClick={() => pickMode(m)}>
                {MODE_LABEL[m]}
              </button>
            ))}
          </div>
        </header>

        <div className="body" ref={bodyRef}>
          <section className="timecard" aria-label="Heure">
            <div className="tc-top">
              <span className="date" title={time.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}>
                {dayLabel(now, time)}
              </span>
              <strong className="clock">{fmtHM(time)}</strong>
              <button className={live ? "now on" : "now"} onClick={() => pickTime(null)}>Maintenant</button>
            </div>
            <input
              className={isDay ? "slider day" : "slider night"}
              type="range"
              min={0}
              max={WINDOW_MIN}
              step={1}
              value={sliderOffset}
              style={{ background: track }}
              onChange={(e) => pickTime(timeAtOffset(now, Number(e.target.value)))}
              aria-label="Heure"
            />
            <div className="tc-foot">
              <span>Lever {fmtHM(st.sunrise)}</span>
              <span>Coucher {fmtHM(st.sunset)}</span>
            </div>
          </section>

          <WeatherStrip
            key={selected ? "detail" : "list"}
            defaultOpen={!selected && !window.matchMedia("(max-width: 760px)").matches}
            weather={weather}
            time={time}
            live={live}
            onPick={pickTime}
          />

          {mode === "terraces" && (loading || status) && (
            <p className="status">
              {loading && <span className="spinner" aria-hidden />}
              {status}
            </p>
          )}
          {mode !== "terraces" && outdoorStatus && (
            <p className="status">
              {outdoorLoading.current.size > 0 && <span className="spinner" aria-hidden />}
              {outdoorStatus}
            </p>
          )}

          {mode !== "terraces" ? (
            outdoorPanel
          ) : selected ? (
            <VenueDetail
              key={selected.id}
              venue={selected}
              sun={sun.get(selected.id) ?? sunFor(selected)}
              terraces={(terracesByVenue.get(selected.id) ?? []).map((t) => {
                const sh = shapeOf(t);
                return { t, share: sh && engine && !t.closed ? engine.shareAt(sh.samples, time).share : undefined };
              })}
              cloud={cloud}
              verdict={terraceVerdict((sun.get(selected.id) ?? sunFor(selected))?.exposure, wx)}
              isFavorite={favorites.has(selected.id)}
              price={data.prices[selected.id]}
              community={community.get(selected.id)}
              menu={data.menus[selected.id]}
              communityMenu={communityMenus.get(selected.id)}
              syncOn={sync === "on"}
              isAdmin={isAdmin}
              myRating={data.myRatings[selected.id]}
              google={google[selected.id]}
              googleEnabled={!!data.settings.googleApiKey}
              lists={data.lists.filter((l) => listMatches.byList.get(l.id)?.has(selected.id))}
              onClose={() => setSelectedId(null)}
              onToggleFavorite={() => toggleFav(selected.id)}
              onSetPrice={async (p) => {
                update((d) => {
                  const prices = { ...d.prices };
                  if (p) prices[selected.id] = p;
                  else delete prices[selected.id];
                  return { ...d, prices };
                });
                if (p && sync === "on") {
                  await submitPrice(selected, p.pint, p.happyHour, p.volumeCl ?? 50);
                  if (view) refreshPrices(view.bbox);
                }
              }}
              onSetMenu={async (m) => {
                update((d) => {
                  const menus = { ...d.menus };
                  if (m) menus[selected.id] = m;
                  else delete menus[selected.id];
                  return { ...d, menus };
                });
                if (m && sync === "on") {
                  await submitMenu(selected, m.lunch, m.dinner);
                  if (view) refreshPrices(view.bbox);
                }
              }}
              onSetMyRating={(r) =>
                update((d) => {
                  const myRatings = { ...d.myRatings };
                  if (r) myRatings[selected.id] = r;
                  else delete myRatings[selected.id];
                  return { ...d, myRatings };
                })
              }
              onFetchGoogle={() => fetchGoogle(selected)}
              canObserve={live}
              observationCount={data.observations.filter((o) => o.venueId === selected.id).length}
              onObserve={(obs) => addObservation(selected, obs)}
            />
          ) : (
            <>
              <div className="filters" role="toolbar" aria-label="Filtres">
                <label className="chip select">
                  <span className="sr">Trier par</span>
                  <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                    <option value="sun">Trier : soleil</option>
                    <option value="beer">Trier : prix</option>
                    <option value="rating">Trier : note</option>
                    <option value="distance">Trier : distance</option>
                    <option value="name">Trier : nom</option>
                  </select>
                </label>
                <button className={onlySun ? "chip on" : "chip"} onClick={() => setOnlySun((x) => !x)} aria-pressed={onlySun}>
                  <SunIcon size={15} /> Au soleil
                </button>
                {sunsetChip}
                <button className={onlyFav ? "chip on" : "chip"} onClick={() => setOnlyFav((x) => !x)} aria-pressed={onlyFav}>
                  <HeartIcon size={15} filled={onlyFav} /> Favoris{data.favorites.length ? ` ${data.favorites.length}` : ""}
                </button>
                <label className={maxPrice ? "chip on price-chip" : "chip price-chip"}>
                  Pinte ≤
                  <input inputMode="decimal" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder="—" aria-label="Prix maximum de la pinte" />
                  €
                </label>
                <button className={showShadows ? "chip on" : "chip"} onClick={() => setShowShadows((x) => !x)} aria-pressed={showShadows}>
                  Rayons
                </button>
                {data.lists.length > 0 && (
                  <label className={activeListId ? "chip select on" : "chip select"}>
                    <span className="sr">Liste Google</span>
                    <select value={activeListId ?? ""} onChange={(e) => setActiveListId(e.target.value || null)}>
                      <option value="">Toutes les listes</option>
                      {data.lists.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <div className="filters kinds" role="toolbar" aria-label="Types d'établissement">
                {ALL_KINDS.map((k) => (
                  <button
                    key={k}
                    className={kinds.has(k) ? "chip soft on" : "chip soft"}
                    aria-pressed={kinds.has(k)}
                    onClick={() =>
                      setKinds((s) => {
                        const n = new Set(s);
                        n.has(k) ? n.delete(k) : n.add(k);
                        return n;
                      })
                    }
                  >
                    {KIND_LABEL[k]}
                  </button>
                ))}
              </div>
              {showShadows && view && view.zoom < SHADOW_MIN_ZOOM && <p className="hint">Zoome pour afficher les rayons du soleil au sol.</p>}
              {sort === "rating" && data.settings.googleApiKey && (
                <button className="btn ghost wide" disabled={bulk} onClick={fetchGoogleBulk}>
                  {bulk ? "Récupération…" : "Notes Google des 10 premiers"}
                </button>
              )}

              <div className="count">
                <strong>{sorted.length}</strong> terrasses
                {computing > 0 && <span className="muted"> · calcul du soleil…</span>}
              </div>

              <ul className="results">
                {sorted.slice(0, 200).map((v) => {
                  const s = sun.get(v.id);
                  const st2 = s?.exposure ?? s?.state ?? "unknown";
                  const pr = priceOf(v.id);
                  const menu = sort === "beer" ? null : menuOf(v); // trié par pinte : on montre la pinte
                  const r = ratingOf(v.id);
                  return (
                    <li key={v.id}>
                      <button
                        className="result"
                        onClick={() => {
                          setSelectedId(v.id);
                          setFlyTo({ lat: v.lat, lng: v.lng, nonce: Date.now() });
                          setSheet((x) => (x === "peek" ? "half" : x));
                        }}
                      >
                        <span className={`badge ${st2}`}>
                          <ExposureIcon state={st2} />
                        </span>
                        <span className="mid">
                          <span className="name">
                            {v.name}
                            {favorites.has(v.id) && <HeartIcon size={13} filled className="fav-mark" />}
                          </span>
                          <span className="sub">{sunsetOnly ? sunsetNote(timelineFor(v.id), 0, st.sunset) ?? KIND_LABEL[v.kind] : s ? sunLabel(s) : KIND_LABEL[v.kind]}</span>
                        </span>
                        <span className="right">
                          {menu ? (
                            <span className="price" title={menu.n ? `Menu le moins cher, médiane de ${menu.n} saisie(s)` : "Ta saisie"}>
                              <span className="kind">Menu</span> {fmtPrice(menu.value)}
                            </span>
                          ) : pr ? (
                            <span className="price" title={pr.n ? `Médiane de ${pr.n} prix, ramenée à 50 cl` : "Ton prix"}>
                              {fmtPrice(Math.round(pr.value * 100) / 100)}
                            </span>
                          ) : (
                            <span className="kind">{KIND_LABEL[v.kind]}</span>
                          )}
                          {r != null ? (
                            <span className="rating">
                              <StarIcon size={12} filled /> {r.toFixed(1)}
                            </span>
                          ) : sort === "distance" && view ? (
                            <span className="dist">{Math.round(distanceM(view.center.lat, view.center.lng, v.lat, v.lng))} m</span>
                          ) : !menu && pr?.n ? (
                            <span className="dist">{pr.n} avis</span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
                {sorted.length === 0 && !loading && (
                  <li className="empty">
                    {onlyFav || activeListId
                      ? "Aucun lieu correspondant ici. Déplace la carte vers ces lieux."
                      : view && view.zoom < MIN_ZOOM_LOAD
                        ? "Zoome sur un quartier pour voir ses terrasses."
                        : "Aucune terrasse dans cette zone."}
                  </li>
                )}
              </ul>
              {activeList && (listMatches.unmatched.get(activeList.id)?.length ?? 0) > 0 && (
                <p className="hint">
                  {listMatches.unmatched.get(activeList.id)!.length} lieux de « {activeList.name} » pas encore rapprochés (zone non chargée ou
                  absents d'OSM). Ceux qui ont des coordonnées apparaissent en violet sur la carte.
                </p>
              )}
              <p className="credits">
                {view && staticData && inBBox(view.center, staticData.file.bounds)
                  ? `Profils d'horizon IGN BD TOPO du ${new Date(staticData.file.generatedAt).toLocaleDateString("fr-FR")}. `
                  : `${engineInput.length} bâtiments, hauteurs ${bdBuildings.size ? "IGN BD TOPO" : bdError ? "des tuiles (IGN indisponible)" : "des tuiles"}. `}
                Arbres et auvents non pris en compte. Données © OpenStreetMap, Ville de Paris (ODbL), IGN (Licence Ouverte), Open-Meteo.
              </p>
            </>
          )}
        </div>
      </aside>

      <div className="map-tools">
        <button className="fab" onClick={() => setPanel(true)} aria-label="Listes et réglages" title="Listes et réglages">
          <GearIcon />
        </button>
        <button
          className="fab"
          aria-label="Autour de moi"
          title="Autour de moi"
          onClick={() =>
            navigator.geolocation?.getCurrentPosition(
              (pos) => setFlyTo({ lat: pos.coords.latitude, lng: pos.coords.longitude, zoom: 17, nonce: Date.now() }),
              () => {
                setStatus("Géolocalisation refusée ou indisponible.");
                setOutdoorStatus("Géolocalisation refusée ou indisponible.");
              },
            )
          }
        >
          <LocateIcon />
        </button>
        <button className="fab" hidden={!rotated} onClick={() => setNorthNonce((n) => n + 1)} aria-label="Remettre le nord en haut" title="Remettre le nord en haut">
          <span ref={needleRef} className="needle"><CompassIcon /></span>
        </button>
      </div>

      <main className="mapwrap">
        <MapView
          venues={mode === "terraces" ? sorted : []}
          sun={sun}
          favorites={favorites}
          inList={listMatches.anyList}
          selectedId={selectedId}
          sunlit={sunlit}
          terraces={mode === "terraces" ? terraceShapes : []}
          externalPins={mode === "terraces" ? externalPins : []}
          outdoorSpots={mapSpots}
          outdoorParks={mapParks}
          outdoorSelected={outdoorSel}
          onSelectOutdoor={(id) => pickOutdoor(id)}
          cloudy={cloudy}
          time={time}
          defaultHeight={data.settings.defaultBuildingHeight}
          onBuildings={onBuildings}
          onVenues={onVenues}
          flyTo={flyTo}
          northNonce={northNonce}
          onRotate={onRotate}
          onSelect={(id) => {
            setSelectedId(id);
            setSheet((x) => (x === "peek" ? "half" : x));
          }}
          onMove={onMove}
        />
      </main>

      {panel && (
        <ListsPanel
          data={data}
          onDeleteObservation={(id) => {
            update((d) => ({ ...d, observations: d.observations.filter((o) => o.id !== id) }));
            if (sync === "on") deleteObservation(id).catch(() => undefined);
          }}
          sync={sync}
          syncError={syncError}
          isAdmin={isAdmin}
          onAdminChange={setIsAdmin}
          venues={allVenues}
          activeListId={activeListId}
          onClose={() => setPanel(false)}
          onAddLists={(ls) => update((d) => ({ ...d, lists: [...d.lists, ...ls] }))}
          onRemoveList={(id) => {
            if (activeListId === id) setActiveListId(null);
            update((d) => ({ ...d, lists: d.lists.filter((l) => l.id !== id) }));
          }}
          onActivate={(id) => {
            setActiveListId(id);
            setPanel(false);
          }}
          onSettings={(s) => update((d) => ({ ...d, settings: { ...d.settings, ...s } }))}
          onLocate={(lat, lng) => {
            setPanel(false);
            setFlyTo({ lat, lng, zoom: 16, nonce: Date.now() });
          }}
        />
      )}
    </div>
  );
}
