import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapView, { MapMove } from "./components/MapView";
import VenueDetail from "./components/VenueDetail";
import ListsPanel from "./components/ListsPanel";
import { fmtDuration, fmtPrice, sunLabel } from "./components/format";
import { BBox, KIND_LABEL, expandBBox, fetchBuildings, fetchVenues } from "./lib/overpass";
import { ShadowEngine, sunTimes } from "./lib/sun";
import { CloudSeries, cloudAt, fetchClouds } from "./lib/weather";
import { cachedRating, fetchGoogleRating } from "./lib/google";
import { VenueMatcher } from "./lib/takeout";
import { distanceM } from "./lib/geo";
import { UserData, loadUserData, saveUserData } from "./lib/storage";
import type { Building, GoogleRating, Kind, SavedListItem, SortKey, SunInfo, Venue } from "./lib/types";

const CELL = 0.01; // établissements : ~1,1 km × 0,75 km à Paris
const BCELL = 0.003; // bâtiments : ~330 m × 220 m, petites requêtes pour ne pas saturer Overpass
const MIN_ZOOM_LOAD = 15;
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
  const loadedCells = useRef(new Set<string>());
  const loadedBCells = useRef(new Set<string>());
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

  const [clouds, setClouds] = useState<CloudSeries | null>(null);
  const cloudCenter = useRef<{ lat: number; lng: number } | null>(null);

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

  /* ---------- Chargement des données OSM par cellules ---------- */
  const loadView = useCallback(
    async (m: MapMove) => {
      if (m.zoom < MIN_ZOOM_LOAD) {
        setStatus("Zoome davantage pour charger les bars et restaurants.");
        return;
      }
      const missing = cellsFor(m.bbox).filter(({ i, j }) => !loadedCells.current.has(cellKey(i, j)));
      // Bâtiments : la vue + 150 m de marge (les ombres viennent aussi d'à côté), cellules les plus proches d'abord.
      const c = m.center;
      const bMissing = cellsFor(expandBBox(m.bbox, 150), BCELL)
        .filter(({ i, j }) => !loadedBCells.current.has(cellKey(i, j)))
        .sort((a, b) => Math.hypot((a.i + 0.5) * BCELL - c.lat, (a.j + 0.5) * BCELL - c.lng) - Math.hypot((b.i + 0.5) * BCELL - c.lat, (b.j + 0.5) * BCELL - c.lng));
      if (missing.length === 0 && bMissing.length === 0) return;

      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setLoading(true);
      try {
        if (missing.length) {
          setStatus("Chargement des établissements…");
          const box: BBox = {
            south: Math.min(...missing.map((x) => x.i)) * CELL,
            north: (Math.max(...missing.map((x) => x.i)) + 1) * CELL,
            west: Math.min(...missing.map((x) => x.j)) * CELL,
            east: (Math.max(...missing.map((x) => x.j)) + 1) * CELL,
          };
          const vs = await fetchVenues(box, ac.signal);
          setVenues((prev) => {
            const next = new Map(prev);
            vs.forEach((v) => next.set(v.id, v));
            return next;
          });
          missing.forEach(({ i, j }) => loadedCells.current.add(cellKey(i, j)));
        }
        let done = 0;
        for (const { i, j } of bMissing) {
          setStatus(`Bâtiments ${done + 1}/${bMissing.length}…`);
          const box: BBox = { south: i * BCELL, north: (i + 1) * BCELL, west: j * BCELL, east: (j + 1) * BCELL };
          const bs = await fetchBuildings(box, ac.signal, data.settings.defaultBuildingHeight);
          setBuildings((prev) => {
            const next = new Map(prev);
            bs.forEach((b) => next.set(b.id, b));
            return next;
          });
          loadedBCells.current.add(cellKey(i, j));
          done++;
        }
        setStatus("");
      } catch (e) {
        if ((e as Error).name !== "AbortError") setStatus(`Erreur Overpass : ${(e as Error).message}. Déplace la carte pour réessayer.`);
      } finally {
        if (abortRef.current === ac) setLoading(false);
      }
    },
    [data.settings.defaultBuildingHeight],
  );

  const onMove = useCallback(
    (m: MapMove) => {
      setView(m);
      loadView(m);
      const c = cloudCenter.current;
      if (!c || distanceM(c.lat, c.lng, m.center.lat, m.center.lng) > 5000) {
        cloudCenter.current = m.center;
        fetchClouds(m.center.lat, m.center.lng).then(setClouds).catch(() => setClouds(null));
      }
    },
    [loadView],
  );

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

  const sun = useMemo(() => {
    const out = new Map<string, SunInfo>();
    if (!engine || !view) return out;
    const c = view.center;
    const sorted = [...viewVenues]
      .sort((a, b) => distanceM(c.lat, c.lng, a.lat, a.lng) - distanceM(c.lat, c.lng, b.lat, b.lng))
      .slice(0, MAX_SUN_COMPUTE);
    for (const v of sorted) out.set(v.id, engine.info(v.lat, v.lng, time, 240, 10));
    return out;
  }, [engine, viewVenues, time, view]);

  const shadows = useMemo(() => {
    if (!engine || !view || !showShadows || view.zoom < 16) return [];
    const b = expandBBox(view.bbox, 100);
    return engine.shadowPolygons(time, (bd) => bd.ring.some(([la, ln]) => inBBox({ lat: la, lng: ln }, b)));
  }, [engine, view, showShadows, time]);

  const cloud = cloudAt(clouds, time);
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
      if (onlyTerrace && v.outdoorSeating !== true) return false;
      if (onlySun && sun.get(v.id)?.state !== "sun") return false;
      if (Number.isFinite(mp)) {
        const pr = data.prices[v.id];
        if (!pr || Math.min(pr.pint, pr.happyHour ?? Infinity) > mp) return false;
      }
      return true;
    });
  }, [allVenues, viewVenues, kinds, q, onlyFav, onlyTerrace, onlySun, maxPrice, activeListId, listMatches, favorites, sun, data.prices]);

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
            {cloud != null && <span className="small muted">nuages {Math.round(cloud)} %</span>}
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
            sun={sun.get(selected.id) ?? (engine ? engine.info(selected.lat, selected.lng, time, 240, 10) : undefined)}
            cloud={cloud}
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
                <button className={onlyTerrace ? "chip on" : "chip"} onClick={() => setOnlyTerrace((x) => !x)}>Terrasse (OSM)</button>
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

            <p className="small muted pad">{sorted.length} résultats · {venues.size} lieux et {buildings.size} bâtiments chargés</p>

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
              Ombres calculées sur les bâtiments OpenStreetMap ; hauteur par défaut {data.settings.defaultBuildingHeight} m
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
          externalPins={externalPins}
          cloudy={cloudy}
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
