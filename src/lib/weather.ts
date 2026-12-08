/** Couverture nuageuse horaire via Open-Meteo (gratuit, sans clé, CORS ouvert). */
export interface CloudSeries {
  times: number[]; // epoch ms
  cover: number[]; // %
}

export async function fetchClouds(lat: number, lng: number, signal?: AbortSignal): Promise<CloudSeries> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}` +
    `&hourly=cloud_cover&forecast_days=3&timezone=UTC`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const j = await res.json();
  return {
    times: (j.hourly?.time ?? []).map((t: string) => Date.parse(t + "Z")),
    cover: j.hourly?.cloud_cover ?? [],
  };
}

export function cloudAt(series: CloudSeries | null, date: Date): number | null {
  if (!series || series.times.length === 0) return null;
  const t = date.getTime();
  let best = 0;
  for (let i = 0; i < series.times.length; i++) {
    if (Math.abs(series.times[i] - t) < Math.abs(series.times[best] - t)) best = i;
  }
  return Math.abs(series.times[best] - t) <= 90 * 60_000 ? series.cover[best] : null;
}
