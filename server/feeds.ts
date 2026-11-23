/** More built-in live feeds (free, no key), fused with the uploaded mission documents:
 *  - aviationweather.gov (NOAA): real METAR/TAF from the reporting stations nearest the home base
 *  - Open-Meteo Elevation: terrain height at the target and waypoints -> clearance at the descent altitude from the route document
 *  - NOAA SWPC: planetary Kp forecast -> GPS / HF radio degradation risk */
import { loadReference } from './reference.js';
import { distKm } from './geo.js';

export interface Metar { station: string; name: string; distanceKm: number; raw: string; obsTime: string | null; windDir?: number | 'VRB'; windKt?: number; gustKt?: number; visibility?: string; taf?: string }
export interface Terrain { id: string; name: string; elevationFt: number }
export interface Feeds { fetchedAt: string | null; metars: Metar[]; terrain: Terrain[]; kp: { maxKp: number; window: string; scale: string | null } | null; errors: string[] }
let feeds: Feeds = { fetchedAt: null, metars: [], terrain: [], kp: null, errors: [] };
export const feedState = () => feeds;

const get = async (url: string) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'mbc-console-demo/1.0 (exercise)' } });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return r.json();
};

export async function refreshFeeds() {
  const ref = loadReference(); const home = ref.airfields.find(a => a.role === 'home'); const errors: string[] = [];
  const next: Feeds = { fetchedAt: new Date().toISOString(), metars: [], terrain: [], kp: null, errors };
  await Promise.all([
    (async () => {
      if (!home) return;
      const m = 1.6; const bb = `${home.lat - m},${home.lon - m},${home.lat + m},${home.lon + m}`;
      const obs = await get(`https://aviationweather.gov/api/data/metar?bbox=${bb}&format=json&hours=3`) as { icaoId: string; name: string; lat: number; lon: number; rawOb: string; obsTime?: number; reportTime?: string; wdir?: number | string; wspd?: number; wgst?: number; visib?: string | number }[];
      const latest = new Map<string, typeof obs[number]>(); for (const o of obs) if (!latest.has(o.icaoId)) latest.set(o.icaoId, o);
      const near = [...latest.values()].map(o => ({ o, d: distKm(home, o) })).sort((a, b) => a.d - b.d).slice(0, 2);
      const tafs = near.length ? await get(`https://aviationweather.gov/api/data/taf?ids=${near.map(n => n.o.icaoId).join(',')}&format=json`).catch(() => []) as { icaoId: string; rawTAF: string }[] : [];
      next.metars = near.map(({ o, d }) => ({ station: o.icaoId, name: o.name, distanceKm: Math.round(d), raw: o.rawOb, obsTime: o.reportTime ?? (o.obsTime ? new Date(o.obsTime * 1000).toISOString() : null),
        windDir: o.wdir === 'VRB' ? 'VRB' : typeof o.wdir === 'number' ? o.wdir : undefined, windKt: o.wspd, gustKt: o.wgst, visibility: o.visib != null ? String(o.visib) : undefined,
        taf: tafs.find(t => t.icaoId === o.icaoId)?.rawTAF }));
    })().catch(e => errors.push(`METAR/TAF: ${(e as Error).message}`)),
    (async () => {
      const pts = ref.airfields.filter(a => a.role === 'target_area' || a.role === 'waypoint');
      if (!pts.length) return;
      const d = await get(`https://api.open-meteo.com/v1/elevation?latitude=${pts.map(p => p.lat).join(',')}&longitude=${pts.map(p => p.lon).join(',')}`) as { elevation: number[] };
      next.terrain = pts.map((p, i) => ({ id: p.id, name: p.name, elevationFt: Math.round(d.elevation[i] * 3.281) }));
    })().catch(e => errors.push(`Elevation: ${(e as Error).message}`)),
    (async () => {
      const k = await get('https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json') as { time_tag: string; kp: number; observed: string; noaa_scale: string | null }[];
      const now = Date.now(); const win = k.filter(x => { const t = Date.parse(`${x.time_tag}Z`); return t >= now - 3 * 3600000 && t <= now + 24 * 3600000; });
      if (win.length) { const top = win.reduce((a, b) => (b.kp > a.kp ? b : a)); next.kp = { maxKp: Math.round(top.kp * 10) / 10, window: `${win[0].time_tag.slice(0, 16)}Z to ${win[win.length - 1].time_tag.slice(0, 16)}Z`, scale: top.noaa_scale }; }
    })().catch(e => errors.push(`Space weather: ${(e as Error).message}`)),
  ]);
  feeds = next; return feeds;
}

/** Descent altitude from the uploaded route document ("descends to 5,000 ft"), if present. */
export function descentFt(routeText: string | undefined) {
  const m = routeText?.match(/descend(?:s|ing)?\s+to\s+([0-9][0-9,]*)\s*ft/i); return m ? +m[1].replace(/,/g, '') : null;
}

/** Spoken-friendly paragraph for the mission package. */
export function feedsDocText(descent: number | null) {
  const f = feeds; const parts: string[] = [];
  for (const m of f.metars) parts.push(`Latest real observation from ${m.name} (${m.station}), ${m.distanceKm} kilometers from the home base: ${m.raw}.${m.taf ? ` Forecast (TAF): ${m.taf}.` : ''}`);
  const tgt = f.terrain.find(t => loadReference().airfields.find(a => a.id === t.id)?.role === 'target_area');
  if (tgt) parts.push(`Terrain at ${tgt.name} is about ${tgt.elevationFt} feet${descent ? `, so the ${descent.toLocaleString('en-US')}-foot descent in the route document leaves about ${(descent - tgt.elevationFt).toLocaleString('en-US')} feet of terrain clearance` : ''}.`);
  for (const t of f.terrain.filter(t => t !== tgt)) parts.push(`Terrain at ${t.name}: about ${t.elevationFt} feet.`);
  if (f.kp) parts.push(`Space weather: planetary Kp index forecast peaks at ${f.kp.maxKp} in the next 24 hours${f.kp.maxKp >= 5 ? ', a geomagnetic storm: expect degraded GPS accuracy and HF radio' : ', quiet: no GPS or HF impact expected'}.`);
  return parts.length ? `Built-in live feeds (NOAA aviation weather, Open-Meteo elevation, NOAA space weather). Real-world data near the exercise area, for awareness only. ${parts.join(' ')}` : '';
}
