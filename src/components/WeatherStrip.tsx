import type { Weather } from "../lib/weather";
import { conditionsAt, isWet, weatherLabel } from "../lib/weather";

interface Props {
  weather: Weather | null;
  time: Date;
  live: boolean;
  onPick: (d: Date) => void;
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

export default function WeatherStrip({ weather, time, live, onPick }: Props) {
  if (!weather) return <div className="wx small muted">Météo en cours de chargement…</div>;
  const c = conditionsAt(weather, time, live);
  const start = Date.now() - 60 * 60_000;
  const hours = weather.hourly.filter((h) => h.t >= start).slice(0, 14);
  const sel = time.getTime();

  return (
    <div className="wx">
      {c && (
        <div className="wx-now">
          <strong className="wx-temp">{Math.round(c.temp)}°</strong>
          <span>
            {weatherLabel(c.code)}
            <span className="small muted">
              {" "}
              · nuages {Math.round(c.cloud)} % · vent {Math.round(c.wind)} km/h
              {c.rainProb != null ? ` · pluie ${c.rainProb} %` : ""}
              {c.feels != null ? ` · ressenti ${Math.round(c.feels)}°` : ""}
            </span>
          </span>
          {live && <span className="live" title={`Mis à jour à ${hhmm(weather.fetchedAt)}`}>direct</span>}
        </div>
      )}
      <div className="wx-hours" role="list" aria-label="Prévisions heure par heure">
        {hours.map((h) => {
          const active = Math.abs(h.t - sel) < 30 * 60_000;
          const wet = isWet(h.code, h.rain);
          return (
            <button
              key={h.t}
              role="listitem"
              className={`wx-h${active ? " on" : ""}`}
              onClick={() => onPick(new Date(h.t))}
              title={weatherLabel(h.code)}
            >
              <span className="small">{new Date(h.t).getHours()}h</span>
              <strong>{Math.round(h.temp)}°</strong>
              <span className="wx-bar" aria-hidden>
                <span style={{ height: `${Math.max(4, h.cloud)}%` }} className={wet ? "wet" : ""} />
              </span>
              <span className="tiny muted">{h.rainProb != null ? `${h.rainProb}%` : "—"}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
