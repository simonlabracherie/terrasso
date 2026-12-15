import { useState } from "react";
import type { BeerPrice, GoogleRating, MenuPrice, SavedList, SunInfo, Terrace, Venue } from "../lib/types";
import { KIND_LABEL } from "../lib/overpass";
import { googleMapsSearchUrl } from "../lib/google";
import { fmtPrice, sunLabel } from "./format";
import { BackIcon, ExposureIcon, HeartIcon, StarIcon } from "./Icons";
import MenuPriceForm from "./MenuPriceForm";
import PhotoGallery from "./PhotoGallery";
import type { CommunityMenu, CommunityPrice } from "../lib/backend";
import type { Observation } from "../lib/validation";
import { OBS_LABEL } from "../lib/validation";

interface Props {
  venue: Venue;
  sun?: SunInfo;
  cloud: number | null;
  verdict?: string | null;
  terraces: { t: Terrace; share?: number }[];
  isFavorite: boolean;
  price?: BeerPrice;
  community?: CommunityPrice;
  menu?: MenuPrice;
  communityMenu?: CommunityMenu;
  syncOn: boolean;
  isAdmin: boolean;
  myRating?: number;
  google?: GoogleRating;
  googleEnabled: boolean;
  lists: SavedList[];
  onClose: () => void;
  onToggleFavorite: () => void;
  onSetPrice: (p: BeerPrice | null) => Promise<void>;
  onSetMenu: (m: MenuPrice | null) => Promise<void>;
  onSetMyRating: (r: number | null) => void;
  onFetchGoogle: () => Promise<void>;
  canObserve: boolean;
  observationCount: number;
  onObserve: (o: Observation["observed"]) => Observation;
}

export default function VenueDetail(p: Props) {
  const v = p.venue;
  const [pint, setPint] = useState(p.price?.pint?.toString() ?? "");
  const [hh, setHh] = useState(p.price?.happyHour?.toString() ?? "");
  const [vol, setVol] = useState(p.price?.volumeCl ?? 50);
  const [priceMsg, setPriceMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [lastObs, setLastObs] = useState<Observation | null>(null);

  const savePrice = async () => {
    const n = parseFloat(pint.replace(",", "."));
    const h = parseFloat(hh.replace(",", "."));
    setPriceMsg(null);
    if (!Number.isFinite(n) || n <= 0) {
      await p.onSetPrice(null);
      setPriceMsg("Prix effacé.");
      return;
    }
    try {
      await p.onSetPrice({
        pint: n,
        happyHour: Number.isFinite(h) && h > 0 ? h : undefined,
        volumeCl: vol,
        updatedAt: new Date().toISOString(),
      });
      setPriceMsg(p.syncOn ? "Merci, prix partagé avec la communauté." : "Enregistré sur cet appareil.");
    } catch (e) {
      setPriceMsg(`Enregistré ici, mais pas partagé : ${(e as Error).message}`);
    }
  };

  return (
    <div className="detail">
      <div className="detail-head">
        <button className="icon-btn" onClick={p.onClose} aria-label="Retour à la liste">
          <BackIcon />
        </button>
        <div className="dh-title">
          <h2>{v.name}</h2>
          <p className="sub">
            {KIND_LABEL[v.kind]}
            {v.cuisine ? ` · ${v.cuisine.replace(/;/g, ", ").replace(/_/g, " ")}` : ""}
            {v.address ? ` · ${v.address}` : ""}
          </p>
        </div>
        <button
          className={p.isFavorite ? "icon-btn fav on" : "icon-btn fav"}
          onClick={p.onToggleFavorite}
          aria-pressed={p.isFavorite}
          aria-label={p.isFavorite ? "Retirer des favoris" : "Ajouter aux favoris"}
        >
          <HeartIcon filled={p.isFavorite} />
        </button>
      </div>

      <div className={`hero ${p.sun?.exposure ?? p.sun?.state ?? "unknown"}`}>
        <span className="hero-badge">
          <ExposureIcon state={p.sun?.exposure ?? p.sun?.state} size={24} />
        </span>
        <div className="hero-text">
          <strong className="hero-title">{p.sun ? sunLabel(p.sun) : "Calcul du soleil en cours…"}</strong>
          {p.sun && p.sun.state !== "night" && (
            <div className="facts">
              <span>
                {p.sun.state === "sun" ? `Terrasse dégagée à ${Math.round((p.sun.sunShare ?? 1) * 100)} %` : "Masquée par les immeubles"}
              </span>
              <span>
                {p.sun.pSun != null
                  ? `Soleil ${Math.round(p.sun.pSun * 100)} % de l'heure`
                  : p.cloud != null
                    ? `Nuages ${Math.round(p.cloud)} %`
                    : "Météo inconnue"}
              </span>
            </div>
          )}
          {p.verdict && <div className="verdict">{p.verdict}</div>}
          {p.terraces.length === 0 && (
            <div className="facts">
              <span>Terrasse {v.outdoorSeating === true ? "signalée (OSM)" : v.outdoorSeating === false ? "absente (OSM)" : "non confirmée"}</span>
            </div>
          )}
        </div>
      </div>


      {p.terraces.length > 0 && (
        <section>
          <h3>Terrasses autorisées (Ville de Paris)</h3>
          <ul className="terr">
            {p.terraces.map(({ t, share }) => (
              <li key={t.id}>
                <span className="cap">{t.typ.toLowerCase()}</span>
                <span className="small muted">
                  {" "}
                  · {t.length.toLocaleString("fr-FR")} × {t.width.toLocaleString("fr-FR")} m
                  {t.period ? ` · ${t.period}` : ""}
                  {t.closed ? " · fermée, non concernée par le soleil" : share != null ? ` · ${Math.round(share * 100)} % au soleil` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <PhotoGallery venue={v} syncOn={p.syncOn} isAdmin={p.isAdmin} />

      {v.kind === "restaurant" && (
        <MenuPriceForm menu={p.menu} community={p.communityMenu} syncOn={p.syncOn} onSave={p.onSetMenu} />
      )}

      <section>
        <h3>Prix de la pinte</h3>
        <div className="row">
          <label>
            Normal (€)
            <input inputMode="decimal" value={pint} onChange={(e) => setPint(e.target.value)} placeholder="ex. 7,5" />
          </label>
          <label>
            Happy hour (€)
            <input inputMode="decimal" value={hh} onChange={(e) => setHh(e.target.value)} placeholder="ex. 5" />
          </label>
        </div>
        <div className="row wrap">
          <label className="inline-l">
            Verre
            <select value={vol} onChange={(e) => setVol(Number(e.target.value))}>
              <option value={25}>25 cl (demi)</option>
              <option value={33}>33 cl</option>
              <option value={50}>50 cl (pinte)</option>
              <option value={56}>56,8 cl (pinte UK)</option>
            </select>
          </label>
          <button onClick={savePrice}>{p.syncOn ? "Enregistrer et partager" : "Enregistrer"}</button>
        </div>
        {priceMsg && <p className="small">{priceMsg}</p>}
        {p.community && (
          <p className="small">
            Communauté : <strong>{fmtPrice(p.community.pint50)}</strong> la pinte
            {p.community.happy50 != null ? `, ${fmtPrice(p.community.happy50)} en happy hour` : ""} · médiane de{" "}
            {p.community.n} prix ramenés à 50 cl · dernier le {new Date(p.community.last).toLocaleDateString("fr-FR")}
          </p>
        )}
        {p.price && <p className="small muted">Ta saisie du {new Date(p.price.updatedAt).toLocaleDateString("fr-FR")}</p>}
      </section>

      <section>
        <h3>Notes</h3>
        <div className="row wrap">
          <span className="label">Ma note</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              className={p.myRating && n <= p.myRating ? "star on" : "star"}
              onClick={() => p.onSetMyRating(p.myRating === n ? null : n)}
              aria-label={`${n} sur 5`}
            >
              <StarIcon size={22} filled={!!p.myRating && n <= p.myRating} />
            </button>
          ))}
        </div>
        <div className="row wrap">
          {p.google?.rating != null ? (
            <span>
              Google : <strong>{p.google.rating.toFixed(1)}</strong> ({p.google.count ?? 0} avis)
            </span>
          ) : p.google ? (
            <span className="muted">Pas de note Google trouvée</span>
          ) : p.googleEnabled ? (
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setErr(null);
                try {
                  await p.onFetchGoogle();
                } catch (e) {
                  setErr((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Recherche…" : "Récupérer la note Google"}
            </button>
          ) : (
            <span className="small muted">Ajoute une clé Google dans Réglages pour afficher les notes Google.</span>
          )}
        </div>
        {err && <p className="error">{err}</p>}
      </section>

      {p.lists.length > 0 && (
        <section>
          <h3>Dans tes listes</h3>
          <p>{p.lists.map((l) => l.name).join(", ")}</p>
        </section>
      )}

      <section className="verify">
        <h3>Vérifier sur place</h3>
        {p.sun?.state === "night" ? (
          <p className="small muted">Le soleil est couché : rien à vérifier pour l'instant.</p>
        ) : p.canObserve ? (
          <>
            <p className="small muted">Tu es devant la terrasse ? Dis ce que tu vois, ça mesure la précision de l'app.</p>
            <div className="row wrap">
              {(["sun", "partial", "shade"] as const).map((k) => (
                <button key={k} className={`obs-btn ${k}`} onClick={() => setLastObs(p.onObserve(k))}>
                  {OBS_LABEL[k]}
                </button>
              ))}
            </div>
            {lastObs && (
              <p className="small">
                Enregistré : vu {OBS_LABEL[lastObs.observed].toLowerCase()}, l'app prédisait{" "}
                {lastObs.predicted === "sun" ? "du soleil" : lastObs.predicted === "shade" ? "de l'ombre" : "la nuit ou rien"}
                {lastObs.predicted === lastObs.observed ? " ✓" : ""}.
                {lastObs.pSun != null && lastObs.pSun < 0.2 && " Ciel couvert : on ne voit pas les ombres, cette observation ne compte pas dans la précision."}
              </p>
            )}
            {p.observationCount > 0 && !lastObs && <p className="small muted">{p.observationCount} observation(s) déjà faites ici.</p>}
          </>
        ) : (
          <p className="small muted">Repasse en mode « Maintenant » pour enregistrer une observation.</p>
        )}
      </section>

      <section className="links">
        <a href={p.google?.mapsUrl ?? googleMapsSearchUrl(v, p.google?.placeId)} target="_blank" rel="noreferrer">
          Ouvrir dans Google Maps
        </a>
        <a
          href={
            /^(node|way|relation)\//.test(v.id)
              ? `https://www.openstreetmap.org/${v.id}`
              : `https://www.openstreetmap.org/?mlat=${v.lat}&mlon=${v.lng}#map=19/${v.lat}/${v.lng}`
          }
          target="_blank"
          rel="noreferrer"
        >
          Fiche OSM
        </a>
        {v.website && (
          <a href={v.website} target="_blank" rel="noreferrer">
            Site web
          </a>
        )}
      </section>
      {v.openingHours && <p className="small muted">Horaires OSM : {v.openingHours}</p>}
    </div>
  );
}
