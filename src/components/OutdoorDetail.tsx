import type { Park } from "../lib/outdoor";
import { hourlyShares } from "../lib/outdoor";
import { fmtDayHours, hoursApply, isOpenAt } from "../lib/parks";
import { fountainLabel, type Spot } from "../lib/spots";
import { fmtToiletHours, toiletOpenAt, type Toilet } from "../lib/toilets";
import type { Timeline } from "../lib/sun";
import type { SunInfo } from "../lib/types";
import { parkLabel, sunLabel } from "./format";
import { BackIcon, ExposureIcon } from "./Icons";

const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
const osmUrl = (lat: number, lng: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=19/${lat}/${lng}`;

function Head({ title, sub, onClose }: { title: string; sub?: string; onClose: () => void }) {
  return (
    <div className="detail-head">
      <button className="icon-btn" onClick={onClose} aria-label="Retour à la liste">
        <BackIcon />
      </button>
      <div className="dh-title">
        <h2>{title}</h2>
        {sub && <p className="sub">{sub}</p>}
      </div>
    </div>
  );
}

const stateOf = (s?: SunInfo) => s?.exposure ?? s?.state ?? "unknown";

export function SpotDetail({ spot, sun, onClose }: { spot: Spot; sun?: SunInfo; onClose: () => void }) {
  const f = spot.fountain;
  const off = f && !f.available;
  const title = f ? fountainLabel(f.type) : "Banc";
  return (
    <div className="detail">
      <Head title={title} sub={f?.place ? f.place.toLowerCase().replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase()) : undefined} onClose={onClose} />
      <div className={`hero ${stateOf(sun)}`}>
        <span className="hero-badge">
          <ExposureIcon state={sun?.exposure ?? sun?.state} size={24} />
        </span>
        <div className="hero-text">
          <strong className="hero-title">{sun ? sunLabel(sun) : "Calcul du soleil…"}</strong>
          {sun && sun.state !== "night" && sun.pSun != null && (
            <div className="facts">
              <span>Soleil {Math.round(sun.pSun * 100)} % de l'heure</span>
            </div>
          )}
        </div>
      </div>
      {f && (
        <section>
          <h3>Fontaine</h3>
          <p className={off ? "error" : "small"}>
            {off ? `Indisponible${f.reason ? ` : ${f.reason.toLowerCase()}` : ""}` : "En service selon Eau de Paris"}
          </p>
        </section>
      )}
      <p className="small muted">Ombres des bâtiments seulement : les arbres ne sont pas pris en compte.</p>
      <section className="links">
        <a href={mapsUrl(spot.lat, spot.lng)} target="_blank" rel="noreferrer">
          Ouvrir dans Google Maps
        </a>
        <a href={osmUrl(spot.lat, spot.lng)} target="_blank" rel="noreferrer">
          Voir sur OSM
        </a>
      </section>
    </div>
  );
}

export function ParkDetail({ park, sun, timeline, time, onClose }: { park: Park; sun?: SunInfo; timeline?: Timeline; time: Date; onClose: () => void }) {
  const open = isOpenAt(park.hours, time);
  const hourly = timeline ? hourlyShares(timeline) : [];
  const today = (time.getDay() + 6) % 7;
  const h = park.hours;
  const fits = hoursApply(h, time);
  const sub = [park.category, park.address, park.area >= 10_000 ? `${(park.area / 10_000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ha` : `${park.area.toLocaleString("fr-FR")} m²`]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="detail">
      <Head title={park.name} sub={sub} onClose={onClose} />
      <div className={`hero ${stateOf(sun)}`}>
        <span className="hero-badge">
          <ExposureIcon state={sun?.exposure ?? sun?.state} size={24} />
        </span>
        <div className="hero-text">
          <strong className="hero-title">{parkLabel(sun)}</strong>
          <div className="facts">
            {open != null && <span>{open ? "Ouvert" : "Fermé"} à cette heure</span>}
            {sun && sun.state !== "night" && sun.pSun != null && <span>Soleil {Math.round(sun.pSun * 100)} % de l'heure</span>}
          </div>
        </div>
      </div>

      {hourly.length > 0 && (
        <section>
          <h3>Part du parc au soleil, heure par heure</h3>
          <div className="hourly" role="img" aria-label={hourly.map((x) => `${x.hour} h : ${Math.round(x.share * 100)} %`).join(", ")}>
            {hourly.map((x) => (
              <div key={x.hour} className={x.hour === time.getHours() ? "hb on" : "hb"}>
                <span className="hb-pct">{Math.round(x.share * 100)}</span>
                <span className="hb-bar">
                  <span style={{ height: `${Math.max(3, x.share * 100)}%` }} />
                </span>
                <span className="hb-h">{x.hour}h</span>
              </div>
            ))}
          </div>
          <p className="small muted">En %, sans les nuages. Ombre des bâtiments seulement.</p>
        </section>
      )}

      <section>
        <h3>Horaires</h3>
        {h?.week ? (
          <>
            <ul className="hours">
              {DAYS.map((d, i) => (
                <li key={d} className={i === today ? "on" : undefined}>
                  <span>{d}</span>
                  <span>{fmtDayHours(h.week![i])}</span>
                </li>
              ))}
            </ul>
            {h.period && <p className="small muted">{fits ? `Horaires valables ${h.period.replace(/^du/i, "du")}.` : `Horaires publiés pour une autre période (${h.period}) : vérifie sur place.`}</p>}
          </>
        ) : h?.open24 ? (
          <p className="small">Ouvert 24 h/24.</p>
        ) : (
          <p className="small muted">Horaires non communiqués.</p>
        )}
      </section>

      <section>
        <h3>Arbres</h3>
        <p className="small">
          {park.vegHigh != null ? (
            <>
              Indice de végétation haute : <strong>{park.vegHigh.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}</strong> (part de
              végétation de plus de 8 m, Ville de Paris).{" "}
            </>
          ) : (
            "Indice de végétation haute non publié. "
          )}
          <span className="muted">Ombre des arbres non calculée.</span>
        </p>
      </section>

      <section className="links">
        <a href={mapsUrl(park.lat, park.lng)} target="_blank" rel="noreferrer">
          Ouvrir dans Google Maps
        </a>
        <a href={osmUrl(park.lat, park.lng)} target="_blank" rel="noreferrer">
          Voir sur OSM
        </a>
      </section>
    </div>
  );
}

export function ToiletDetail({ toilet: t, time, onClose }: { toilet: Toilet; time: Date; onClose: () => void }) {
  const open = toiletOpenAt(t, time);
  return (
    <div className="detail">
      <Head title={t.type} sub={t.address} onClose={onClose} />
      <section>
        <h3>Accès</h3>
        <p className={t.inService ? "small" : "error"}>
          {!t.inService ? "Hors service selon la Ville de Paris" : open == null ? "Ouverture non précisée" : open ? "Ouvert à l'heure choisie" : "Fermé à l'heure choisie"}
        </p>
        <ul className="hours">
          <li>
            <span>Horaires</span>
            <span>{fmtToiletHours(t.hours)}</span>
          </li>
          <li>
            <span>Accès PMR</span>
            <span>{t.pmr ? "Oui" : "Non"}</span>
          </li>
          <li>
            <span>Table à langer</span>
            <span>{t.baby ? "Oui" : "Non"}</span>
          </li>
        </ul>
      </section>
      <section className="links">
        <a href={mapsUrl(t.lat, t.lng)} target="_blank" rel="noreferrer">
          Ouvrir dans Google Maps
        </a>
        <a href={osmUrl(t.lat, t.lng)} target="_blank" rel="noreferrer">
          Voir sur OSM
        </a>
      </section>
    </div>
  );
}
