import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapView, { BUILDINGS_MIN_ZOOM, MapMove } from "./components/MapView";
import WeatherStrip from "./components/WeatherStrip";
import VenueDetail from "./components/VenueDetail";
import ListsPanel from "./components/ListsPanel";
import { fmtDuration, fmtPrice, sunLabel } from "./components/format";
import { BBox, KIND_LABEL, expandBBox } from "./lib/overpass";
import { ShadowEngine, sunTimes } from "./lib/sun";
import { Weather, conditionsAt, fetchWeather, terraceVerdict } from "./lib/weather";
import { cachedRating, fetchGoogleRating } from "./lib/google";
import { VenueMatcher } from "./lib/takeout";
import { fetchParisTerraces, matchTerraces } from "./lib/parisTerraces";
import { distanceM } from "./lib/geo";
import { UserData, loadUserData, saveUserData } from "./lib/storage";
import type { Building, GoogleRating, Kind, SavedListItem, SortKey, SunInfo, Terrace, TerraceShape, Venue } from "./lib/types";

const CELL = 0.01; // établissements : ~1,1 km × 0,75 km à Paris
const MIN_ZOOM_LOAD = BUILDINGS_MIN_ZOOM;
const MAX_SUN_COMPUTE = 400;
const ALL_KINDS: Kind[] = ["bar", "pub", "restaurant", "cafe", "biergarten", "fast_food"];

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
  const loadedCells = useRef(new Set<string>());
  const [view, setView] = useState<MapMove | null>(null);
  const [status, setStatus] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const [live, setLive] = useState(true);
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    if (!live) return;
    setTime(new Date());
    const id = setInterval(() => setTime(new Date()), 60_000);
    return () => clearInterval(id);
  }, [live]);

  const [weather, setWeather] = useState<Weather | null>(null);
  const weatherCenter = useRef<{ lat: number; lng: number } | null>(null);
  const [pitch3d, setPitch3d] = useState(true);

  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("sun");
  const [kinds, setKinds] = useState<Set<Kind>>(new Set(ALL_KINDS));
  const [onlySun, setOnlySun] = useState(false);
  const [onlyFav, setOnlyFav] = useState(false);
  const [onlyTerrace, setOnlyTerrace] = useState(false);
  const [maxPrice, setMaxPrice] = useState<string>("");
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [showShadows, setShowShadows] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState(false);
  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; zoom?: number; nonce: number } | null>(null);
  const [google, setGoogle] = useState<Record<string, GoogleRating>>({});

  /* ---------- Établissements et bâtiments : lus dans les tuiles vectorielles de la carte (aucune requête dédiée).
     Seules les terrasses Ville de Paris sont téléchargées, par cellules de 0,01°. ---------- */
  const loadView = useCallback(async (m: MapMove) => {
    if (m.zoom < MIN_ZOOM_LOAD) {
      setStatus("Zoome davantage pour afficher les bars et restaurants.");
      return;
    }
    const missing = cellsFor(m.bbox).filter(({ i, j }) => !loadedCells.current.has(cellKey(i, j)));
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

  const onVenues = useCallback((vs: Venue[]) => {
    setVenues((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const v of vs)
        if (!next.has(v.id)) {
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
      const c = weatherCenter.current;
      if (!c || distanceM(c.lat, c.lng, m.center.lat, m.center.lng) > 5000) {
        weatherCenter.current = m.center;
        fetchWeather(m.center.lat, m.center.lng).then(setWeather).catch(() => setWeather(null));
      }
    },
    [loadView],
  );

  useEffect(() => {
    const id = setInterval(() => {
      const c = weatherCenter.current;
      if (c) fetchWeather(c.lat, c.lng).then(setWeather).catch(() => undefined);
    }, 10 * 60_000);
    return () => clearInterval(id);
  }, []);

  /* ---------- Moteur d'ombres ---------- */
  const engine = useMemo(() => {
    if (buildings.size === 0) return null;
    const first = buildings.values().next().value as Building;
    return new ShadowEngine([...buildings.values()], { lat: first.ring[0][0], lng: first.ring[0][1] });
  }, [buildings]);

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

  /* ---------- Établissements dans la vue + soleil ---------- */
  const viewVenues = useMemo(() => {
    if (!view) return [];
    const b = expandBBox(view.bbox, 50);
    return allVenues.filter((v) => inBBox(v, b));
  }, [allVenues, view]);

  /* ---------- Terrasses Ville de Paris ---------- */
  const allTerraces = useMemo(() => [...terraces.values()], [terraces]);
  const terracesByVenue = useMemo(() => matchTerraces(allTerraces, allVenues), [allTerraces, allVenues]);

  // Rectangles reconstruits, mis en cache par moteur (ils dépendent des façades chargées).
  const shapeCache = useMemo(() => new Map<string, TerraceShape>(), [engine]);
  const shapeOf = useCallback(
    (t: Terrace): TerraceShape | null => {
      if (!engine) return null;
      let sh = shapeCache.get(t.id);
      if (!sh) {
        sh = engine.terraceShape(t.lat, t.lng, t.length, t.width);
        shapeCache.set(t.id, sh);
      }
      return sh;
    },
    [engine, shapeCache],
  );

  const sunFor = useCallback(
    (v: Venue): SunInfo | undefined => {
      if (!engine) return undefined;
      const ts = (terracesByVenue.get(v.id) ?? []).filter((t) => !t.closed);
      if (ts.length) {
        const samples = ts.flatMap((t) => shapeOf(t)?.samples ?? []);
        if (samples.length) return engine.infoShape(samples, time, 240, 10);
      }
      return engine.info(v.lat, v.lng, time, 240, 10);
    },
    [engine, terracesByVenue, shapeOf, time],
  );

  const sun = useMemo(() => {
    const out = new Map<string, SunInfo>();
    if (!engine || !view) return out;
    const c = view.center;
    const sorted = [...viewVenues]
      .sort((a, b) => distanceM(c.lat, c.lng, a.lat, a.lng) - distanceM(c.lat, c.lng, b.lat, b.lng))
      .slice(0, MAX_SUN_COMPUTE);
    for (const v of sorted) {
      const info = sunFor(v);
      if (info) out.set(v.id, info);
    }
    return out;
  }, [engine, viewVenues, view, sunFor]);

  const terraceShapes = useMemo(() => {
    if (!engine || !view || view.zoom < 15.5) return [];
    const b = expandBBox(view.bbox, 30);
    return allTerraces
      .filter((t) => inBBox(t, b))
      .slice(0, 1500)
      .map((t) => {
        const sh = shapeOf(t)!;
        const st = t.closed ? "closed" : engine.shareAt(sh.samples, time).state;
        return { ring: sh.ring, state: st };
      });
  }, [engine, view, allTerraces, shapeOf, time]);

  const shadows = useMemo(() => {
    if (!engine || !view || !showShadows || view.zoom < 15) return [];
    const b = expandBBox(view.bbox, 100);
    return engine.shadowPolygons(time, (bd) => bd.ring.some(([la, ln]) => inBBox({ lat: la, lng: ln }, b)));
  }, [engine, view, showShadows, time]);

  const wx = conditionsAt(weather, time, live);
  const cloud = wx ? wx.cloud : null;
  const cloudy = cloud != null && cloud >= 70;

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
      if (onlySun && sun.get(v.id)?.state !== "sun") return false;
      if (Number.isFinite(mp)) {
        const pr = data.prices[v.id];
        if (!pr || Math.min(pr.pint, pr.happyHour ?? Infinity) > mp) return false;
      }
      return true;
    });
  }, [allVenues, viewVenues, kinds, q, onlyFav, onlyTerrace, onlySun, maxPrice, activeListId, listMatches, favorites, sun, data.prices, terracesByVenue]);

  const sorted = useMemo(() => {
    const c = view?.center ?? { lat: 48.8566, lng: 2.3522 };
    const dist = (v: Venue) => distanceM(c.lat, c.lng, v.lat, v.lng);
    const rank = { sun: 0, shade: 1, night: 2 } as const;
    const arr = [...filtered];
    const cmp: Record<SortKey, (a: Venue, b: Venue) => number> = {
      sun: (a, b) => {
        const sa = sun.get(a.id), sb = sun.get(b.id);
        const ra = sa ? rank[sa.state] : 3, rb = sb ? rank[sb.state] : 3;
        if (ra !== rb) return ra - rb;
        const ma = sa?.minutesUntilChange ?? 9999, mb = sb?.minutesUntilChange ?? 9999;
        if (ra === 0 && ma !== mb) return mb - ma; // au soleil : le plus durable d'abord
        // à l'ombre : soleil le plus proche d'abord (ombre jusqu'au coucher = en dernier)
        const na = sa?.nextState === "sun" ? ma : 9999, nb = sb?.nextState === "sun" ? mb : 9999;
        if (ra === 1 && na !== nb) return na - nb;
        return dist(a) - dist(b);
      },
      beer: (a, b) => {
        const pa = data.prices[a.id], pb = data.prices[b.id];
        const xa = pa ? Math.min(pa.pint, pa.happyHour ?? Infinity) : Infinity;
        const xb = pb ? Math.min(pb.pint, pb.happyHour ?? Infinity) : Infinity;
        return xa !== xb ? xa - xb : dist(a) - dist(b);
      },
      rating: (a, b) => {
        const xa = ratingOf(a.id) ?? -1, xb = ratingOf(b.id) ?? -1;
        return xa !== xb ? xb - xa : dist(a) - dist(b);
      },
      distance: (a, b) => dist(a) - dist(b),
      name: (a, b) => a.name.localeCompare(b.name, "fr"),
    };
    return arr.sort(cmp[sort]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sort, sun, data.prices, data.myRatings, google, view]);

  /* ---------- Actions utilisateur ---------- */
  const update = (f: (d: UserData) => UserData) => setData((d) => f(d));
  const toggleFav = (id: string) =>
    update((d) => ({ ...d, favorites: d.favorites.includes(id) ? d.favorites.filter((x) => x !== id) : [...d.favorites, id] }));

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
      for (const v of sorted.slice(0, 20)) if (!cachedRating(v.id)) await fetchGoogle(v);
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
  const dayStart = new Date(time);
  dayStart.setHours(0, 0, 0, 0);
  const minutesOfDay = Math.round((time.getTime() - dayStart.getTime()) / 60_000);
  const setMinutes = (m: number) => {
    setLive(false);
    setTime(new Date(dayStart.getTime() + m * 60_000));
  };
  const setDay = (s: string) => {
    const [y, mo, d] = s.split("-").map(Number);
    if (!y) return;
    const t = new Date(time);
    t.setFullYear(y, mo - 1, d);
    setLive(false);
    setTime(t);
  };

  const activeList = data.lists.find((l) => l.id === activeListId) ?? null;
  const externalPins = activeList ? (listMatches.unmatched.get(activeList.id) ?? []).filter((it) => it.lat != null) : [];

  return (
    <div className="app">
      <aside className="side">
        <header className="brand">
          <h1>Terrasso</h1>
          <div className="row">
            <button onClick={() => setPanel(true)}>Listes et réglages</button>
            <button
              onClick={() =>
                navigator.geolocation?.getCurrentPosition(
                  (pos) => setFlyTo({ lat: pos.coords.latitude, lng: pos.coords.longitude, zoom: 17, nonce: Date.now() }),
                  () => setStatus("Géolocalisation refusée ou indisponible."),
                )
              }
            >
              Autour de moi
            </button>
          </div>
        </header>

        <div className="timebar">
          <div className="row wrap">
            <input type="date" value={localDateStr(time)} onChange={(e) => setDay(e.target.value)} aria-label="Jour" />
            <strong className="clock">{time.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</strong>
            <button className={live ? "chip on" : "chip"} onClick={() => setLive(true)}>Maintenant</button>
            <button className={pitch3d ? "chip on" : "chip"} onClick={() => setPitch3d((x) => !x)}>
              {pitch3d ? "3D" : "2D"}
            </button>
          </div>
          <input
            type="range"
            min={0}
            max={1439}
            step={15}
            value={minutesOfDay}
            onChange={(e) => setMinutes(Number(e.target.value))}
            aria-label="Heure"
          />
          <div className="small muted">
            Lever {st.sunrise.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} · coucher{" "}
            {st.sunset.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
          </div>
        </div>

        <WeatherStrip
          weather={weather}
          time={time}
          live={live}
          onPick={(d) => {
            setLive(false);
            setTime(d);
          }}
        />

        {(loading || status) && (
          <p className="status small">
            {loading && <span className="spinner" aria-hidden />}
            {status}
          </p>
        )}

        {selected ? (
          <VenueDetail
            key={selected.id}
            venue={selected}
            sun={sun.get(selected.id) ?? sunFor(selected)}
            terraces={(terracesByVenue.get(selected.id) ?? []).map((t) => {
              const sh = shapeOf(t);
              return { t, share: sh && engine && !t.closed ? engine.shareAt(sh.samples, time).share : undefined };
            })}
            cloud={cloud}
            verdict={terraceVerdict((sun.get(selected.id) ?? undefined)?.state, wx)}
            isFavorite={favorites.has(selected.id)}
            price={data.prices[selected.id]}
            myRating={data.myRatings[selected.id]}
            google={google[selected.id]}
            googleEnabled={!!data.settings.googleApiKey}
            lists={data.lists.filter((l) => listMatches.byList.get(l.id)?.has(selected.id))}
            onClose={() => setSelectedId(null)}
            onToggleFavorite={() => toggleFav(selected.id)}
            onSetPrice={(p) =>
              update((d) => {
                const prices = { ...d.prices };
                if (p) prices[selected.id] = p;
                else delete prices[selected.id];
                return { ...d, prices };
              })
            }
            onSetMyRating={(r) =>
              update((d) => {
                const myRatings = { ...d.myRatings };
                if (r) myRatings[selected.id] = r;
                else delete myRatings[selected.id];
                return { ...d, myRatings };
              })
            }
            onFetchGoogle={() => fetchGoogle(selected)}
          />
        ) : (
          <>
            <div className="controls">
              <input type="search" placeholder="Nom, cuisine…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
              <div className="row wrap">
                <label className="inline">
                  Trier par
                  <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                    <option value="sun">Soleil</option>
                    <option value="beer">Prix de la pinte</option>
                    <option value="rating">Note</option>
                    <option value="distance">Distance</option>
                    <option value="name">Nom</option>
                  </select>
                </label>
                <label className="inline">
                  Pinte max (€)
                  <input className="narrow" inputMode="decimal" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder="—" />
                </label>
              </div>
              <div className="row wrap">
                {ALL_KINDS.map((k) => (
                  <button
                    key={k}
                    className={kinds.has(k) ? "chip on" : "chip"}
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
              <div className="row wrap">
                <button className={onlySun ? "chip on" : "chip"} onClick={() => setOnlySun((x) => !x)}>Au soleil</button>
                <button className={onlyTerrace ? "chip on" : "chip"} onClick={() => setOnlyTerrace((x) => !x)}>Avec terrasse</button>
                <button className={onlyFav ? "chip on" : "chip"} onClick={() => setOnlyFav((x) => !x)}>Favoris ({data.favorites.length})</button>
                <button className={showShadows ? "chip on" : "chip"} onClick={() => setShowShadows((x) => !x)}>Ombres</button>
                {data.lists.length > 0 && (
                  <select value={activeListId ?? ""} onChange={(e) => setActiveListId(e.target.value || null)} aria-label="Liste Google">
                    <option value="">Toutes les listes</option>
                    {data.lists.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                )}
              </div>
              {sort === "rating" && data.settings.googleApiKey && (
                <button disabled={bulk} onClick={fetchGoogleBulk}>
                  {bulk ? "Récupération…" : "Notes Google des 20 premiers (facturé)"}
                </button>
              )}
            </div>

            <p className="small muted pad">{sorted.length} résultats · {venues.size} lieux · {buildings.size} bâtiments · {terracesByVenue.size} terrasses Ville de Paris rattachées</p>

            <ul className="results">
              {sorted.slice(0, 200).map((v) => {
                const s = sun.get(v.id);
                const pr = data.prices[v.id];
                const r = ratingOf(v.id);
                return (
                  <li key={v.id}>
                    <button
                      className="result"
                      onClick={() => {
                        setSelectedId(v.id);
                        setFlyTo({ lat: v.lat, lng: v.lng, nonce: Date.now() });
                      }}
                    >
                      <span className={`dot ${s?.state ?? "unknown"}${s?.state === "sun" && cloudy ? " cloudy" : ""}`} aria-hidden />
                      <span className="grow">
                        <span className="name">
                          {favorites.has(v.id) && <span className="heart">♥ </span>}
                          {v.name}
                        </span>
                        <span className="small muted">
                          {KIND_LABEL[v.kind]}
                          {s ? ` · ${sunLabel(s)}` : ""}
                        </span>
                      </span>
                      <span className="meta">
                        {pr && <span className="price">{fmtPrice(Math.min(pr.pint, pr.happyHour ?? Infinity))}</span>}
                        {r != null && <span className="small">★ {r.toFixed(1)}</span>}
                        {sort === "distance" && view && (
                          <span className="small muted">{Math.round(distanceM(view.center.lat, view.center.lng, v.lat, v.lng))} m</span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
              {sorted.length === 0 && !loading && (
                <li className="empty muted">
                  {onlyFav || activeListId
                    ? "Aucun lieu correspondant dans les zones chargées. Déplace la carte vers ces lieux pour les charger."
                    : "Aucun résultat dans cette zone."}
                </li>
              )}
            </ul>
            {activeList && (listMatches.unmatched.get(activeList.id)?.length ?? 0) > 0 && (
              <p className="small muted pad">
                {listMatches.unmatched.get(activeList.id)!.length} lieux de « {activeList.name} » pas encore rapprochés
                (zone non chargée ou absents d'OSM). Ceux qui ont des coordonnées apparaissent en violet sur la carte.
              </p>
            )}
            <p className="small muted pad">
              Ombres calculées sur les bâtiments OpenStreetMap (tuiles OpenFreeMap) ; hauteur par défaut {data.settings.defaultBuildingHeight} m
              si non renseignée. Les arbres et auvents ne sont pas pris en compte. Prochain changement calculé sur{" "}
              {fmtDuration(240)}.
            </p>
          </>
        )}
      </aside>

      <main className="mapwrap">
        <MapView
          venues={sorted}
          sun={sun}
          favorites={favorites}
          inList={listMatches.anyList}
          selectedId={selectedId}
          shadows={shadows}
          terraces={terraceShapes}
          externalPins={externalPins}
          cloudy={cloudy}
          time={time}
          pitch3d={pitch3d}
          defaultHeight={data.settings.defaultBuildingHeight}
          onBuildings={onBuildings}
          onVenues={onVenues}
          flyTo={flyTo}
          onSelect={setSelectedId}
          onMove={onMove}
        />
      </main>

      {panel && (
        <ListsPanel
          data={data}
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
