/** Météo en direct via Open-Meteo (gratuit, sans clé, CORS ouvert). Rafraîchie toutes les 10 min. */

export interface WeatherHour {
  t: number; // epoch ms (début de l'heure, UTC)
  temp: number;
  rainProb: number | null;
  rain: number; // mm
  cloud: number; // %
  wind: number; // km/h
  code: number; // WMO
  sunshine: number | null; // s d'ensoleillement dans l'heure précédente
}

export interface Weather {
  fetchedAt: number;
  current: {
    t: number;
    temp: number;
    feels: number;
    rain: number;
    cloud: number;
    wind: number;
    code: number;
    isDay: boolean;
    dni: number | null; // rayonnement direct normal, W/m²
  } | null;
  hourly: WeatherHour[];
}

export async function fetchWeather(lat: number, lng: number, signal?: AbortSignal): Promise<Weather> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}` +
    `&current=temperature_2m,apparent_temperature,precipitation,cloud_cover,wind_speed_10m,weather_code,is_day,direct_normal_irradiance` +
    `&hourly=temperature_2m,precipitation_probability,precipitation,cloud_cover,wind_speed_10m,weather_code,sunshine_duration` +
    `&forecast_days=3&timezone=UTC`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const j = await res.json();
  const h = j.hourly ?? {};
  const times: string[] = h.time ?? [];
  const c = j.current;
  return {
    fetchedAt: Date.now(),
    current: c
      ? {
          t: Date.parse(c.time + "Z"),
          temp: c.temperature_2m,
          feels: c.apparent_temperature,
          rain: c.precipitation ?? 0,
          cloud: c.cloud_cover ?? 0,
          wind: c.wind_speed_10m ?? 0,
          code: c.weather_code ?? 0,
          isDay: c.is_day === 1,
          dni: typeof c.direct_normal_irradiance === "number" ? c.direct_normal_irradiance : null,
        }
      : null,
    hourly: times.map((t, i) => ({
      t: Date.parse(t + "Z"),
      temp: h.temperature_2m?.[i],
      rainProb: h.precipitation_probability?.[i] ?? null,
      rain: h.precipitation?.[i] ?? 0,
      cloud: h.cloud_cover?.[i] ?? 0,
      wind: h.wind_speed_10m?.[i] ?? 0,
      code: h.weather_code?.[i] ?? 0,
      sunshine: typeof h.sunshine_duration?.[i] === "number" ? h.sunshine_duration[i] : null,
    })),
  };
}

/** Heure de prévision la plus proche (± 90 min). */
export function hourAt(w: Weather | null, date: Date): WeatherHour | null {
  if (!w || w.hourly.length === 0) return null;
  const t = date.getTime();
  let best = w.hourly[0];
  for (const h of w.hourly) if (Math.abs(h.t - t) < Math.abs(best.t - t)) best = h;
  return Math.abs(best.t - t) <= 90 * 60_000 ? best : null;
}

/** Conditions à l'instant choisi : mesure courante si on est « maintenant », prévision horaire sinon. */
export function conditionsAt(w: Weather | null, date: Date, live: boolean) {
  if (!w) return null;
  if (live && w.current) {
    const h = hourAt(w, date);
    return { ...w.current, rainProb: h?.rainProb ?? null };
  }
  const h = hourAt(w, date);
  return h ? { t: h.t, temp: h.temp, feels: null as number | null, rain: h.rain, cloud: h.cloud, wind: h.wind, code: h.code, rainProb: h.rainProb } : null;
}

const WMO: Record<number, string> = {
  0: "Ciel dégagé",
  1: "Plutôt dégagé",
  2: "Partiellement nuageux",
  3: "Couvert",
  45: "Brouillard",
  48: "Brouillard givrant",
  51: "Bruine légère",
  53: "Bruine",
  55: "Bruine forte",
  56: "Bruine verglaçante",
  57: "Bruine verglaçante",
  61: "Pluie faible",
  63: "Pluie",
  65: "Forte pluie",
  66: "Pluie verglaçante",
  67: "Pluie verglaçante",
  71: "Neige faible",
  73: "Neige",
  75: "Forte neige",
  77: "Grains de neige",
  80: "Averses faibles",
  81: "Averses",
  82: "Fortes averses",
  85: "Averses de neige",
  86: "Fortes averses de neige",
  95: "Orage",
  96: "Orage avec grêle",
  99: "Orage avec grêle",
};

export const weatherLabel = (code: number) => WMO[code] ?? "—";
export const isWet = (code: number, rain: number) => rain >= 0.2 || (code >= 51 && code <= 99 && code !== 77);

/** Verdict terrasse : combine soleil géométrique et météo. */
export function terraceVerdict(exposure: import("./types").Exposure | undefined, c: ReturnType<typeof conditionsAt>) {
  if (!c) return null;
  if (isWet(c.code, c.rain)) return "Pluie : terrasse couverte uniquement";
  if (exposure === "sun" && c.temp < 10) return "Au soleil mais frais, prévoir une veste";
  if (exposure === "sun") return "Bon plan terrasse";
  if (exposure === "partial") return "Éclaircies : le soleil va et vient";
  if (exposure === "overcast") return "Terrasse bien exposée, mais le ciel est couvert";
  return null;
}
