/** Live weather from Open-Meteo (free, no key). Location and time come from the mission order. */
export interface Weather { ok: boolean; source: 'Open-Meteo'; fetchedAt: string; location: string; validFor: string | null; summary: string;
  tempC?: number; windKt?: number; windDirDeg?: number; gustKt?: number; visibilityKm?: number; cloudPct?: number; precipMm?: number; error?: string }

const WMO: Record<number, string> = { 0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog', 51: 'light drizzle',
  53: 'drizzle', 55: 'heavy drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 80: 'rain showers',
  81: 'rain showers', 82: 'violent rain showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with heavy hail' };
const compass = (d: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];

let last: Weather | null = null;
export const lastWeather = () => last;

/** Forecast for the takeoff hour today (location's local time); falls back to the next hour when no takeoff is set. */
export async function fetchWeather(lat: number, lon: number, location: string, takeoff: string | null): Promise<Weather> {
  const fetchedAt = new Date().toISOString();
  try {
    const u = new URL('https://api.open-meteo.com/v1/forecast');
    u.search = new URLSearchParams({ latitude: String(lat), longitude: String(lon), timezone: 'auto', forecast_days: '2', wind_speed_unit: 'kn',
      hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,cloud_cover,precipitation,weather_code' }).toString();
    const r = await fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'mbc-console-demo' } });
    if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
    const d = await r.json() as { utc_offset_seconds: number; hourly: Record<string, number[]> & { time: string[] } };
    const local = new Date(Date.now() + d.utc_offset_seconds * 1000).toISOString().slice(0, 13); // "YYYY-MM-DDTHH" in local time
    const today = local.slice(0, 10);
    const want = takeoff && /^\d{1,2}:\d{2}/.test(takeoff) ? `${today}T${takeoff.slice(0, 2).padStart(2, '0')}` : local;
    let i = d.hourly.time.findIndex(t => t.slice(0, 13) === want);
    if (i < 0 || d.hourly.time[i].slice(0, 13) < local) { // takeoff already passed today -> tomorrow's takeoff hour
      const tmr = d.hourly.time.findIndex(t => t.slice(0, 13) > local && t.slice(11, 13) === want.slice(11, 13));
      i = tmr >= 0 ? tmr : d.hourly.time.findIndex(t => t.slice(0, 13) >= local);
    }
    const h = (k: string) => d.hourly[k]?.[i];
    const vis = h('visibility') !== undefined ? Math.round(h('visibility') / 100) / 10 : undefined;
    const w: Weather = { ok: true, source: 'Open-Meteo', fetchedAt, location, validFor: `${d.hourly.time[i].replace('T', ' ')} local`,
      summary: WMO[h('weather_code')] ?? 'conditions unavailable', tempC: Math.round(h('temperature_2m')), windKt: Math.round(h('wind_speed_10m')),
      windDirDeg: Math.round(h('wind_direction_10m')), gustKt: Math.round(h('wind_gusts_10m')), visibilityKm: vis, cloudPct: Math.round(h('cloud_cover')),
      precipMm: h('precipitation') };
    last = w; return w;
  } catch (e) {
    const w: Weather = { ok: false, source: 'Open-Meteo', fetchedAt, location, validFor: null, summary: 'Live weather unavailable', error: (e as Error).message.slice(0, 120) };
    last = w; return w;
  }
}
/** One spoken-friendly paragraph for the mission package (the agent must name the source). */
export function weatherDocText(w: Weather) {
  if (!w.ok) return '';
  const vis = w.visibilityKm === undefined ? '' : `, visibility ${w.visibilityKm >= 10 ? 'over 10' : w.visibilityKm} kilometers`;
  return `Automated forecast from Open-Meteo, fetched ${w.fetchedAt.slice(11, 16)} UTC, for ${w.location} at ${w.validFor}: ${w.summary}, ${w.tempC} degrees Celsius, ` +
    `wind ${w.windDirDeg} degrees (${compass(w.windDirDeg ?? 0)}) at ${w.windKt} knots gusting ${w.gustKt}${vis}, cloud cover ${w.cloudPct} percent, ` +
    `precipitation ${w.precipMm ?? 0} millimeters. This is a numerical model snapshot for situational awareness only; the weather officer's forecast is the official source and takes precedence.`;
}
