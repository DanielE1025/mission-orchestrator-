/** External geo context from OpenStreetMap (Overpass API, free): hospitals and aerodromes near the target area and the
 *  route, for the emergency / divert picture. Cached per mission (Overpass asks for light use). */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, loadReference, type Airfield } from './reference.js';
const FILE = join(DATA_DIR, 'state', 'geo-cache.json');

export interface Poi { kind: 'hospital' | 'aerodrome'; name: string; lat: number; lon: number; distanceKm: number; near: string; osmId: string; military?: boolean }
let cache: { key: string; fetchedAt: string; pois: Poi[]; error?: string } | null = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null;
export const geoContext = () => cache;

const R = 6371;
export const distKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
};

export async function refreshGeo(force = false) {
  const pts = loadReference().airfields.filter(a => a.role === 'target_area' || a.role === 'waypoint');
  const key = pts.map(p => `${p.lat},${p.lon}`).join(';');
  if (!force && cache?.key === key && !cache.error) return cache;
  // One bounding box around the route and target (+0.4 deg) is far cheaper for Overpass than many around() filters.
  const lat = pts.map(p => p.lat), lon = pts.map(p => p.lon); const m = 0.4;
  const bb = `${Math.min(...lat) - m},${Math.min(...lon) - m},${Math.max(...lat) + m},${Math.max(...lon) + m}`;
  const q = `[out:json][timeout:25];(nwr["amenity"="hospital"](${bb});nwr["aeroway"="aerodrome"](${bb}););out center tags 120;`;
  try {
    // Public Overpass instances are busy at times: try the main one, then the mirrors.
    let r: Response | null = null; let last = '';
    for (const ep of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']) {
      try { r = await fetch(ep, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': 'mbc-console-demo (exercise)' }, signal: AbortSignal.timeout(12000) });
        if (r.ok) break; last = `${new URL(ep).host} ${r.status}`; r = null; } catch (e) { last = `${new URL(ep).host} ${(e as Error).message.slice(0, 40)}`; r = null; }
    }
    if (!r) throw new Error(`Overpass unavailable (${last})`);
    const d = await r.json() as { elements: { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[] };
    const pois: Poi[] = [];
    for (const e of d.elements) {
      const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon; if (lat == null || lon == null) continue;
      const tags = e.tags ?? {}; const kind = tags.amenity === 'hospital' ? 'hospital' : 'aerodrome';
      const name = tags['name:en'] ?? tags.name ?? (kind === 'hospital' ? 'Unnamed hospital' : 'Unnamed airfield');
      let best: Airfield = pts[0]; let dk = Infinity;
      for (const p of pts) { const k = distKm(p, { lat, lon }); if (k < dk) { dk = k; best = p; } }
      pois.push({ kind, name, lat, lon, distanceKm: dk, near: best.name, osmId: `${e.type}/${e.id}`, military: /military/.test(tags.aeroway ?? '') || tags.military != null || /military/i.test(tags.operator ?? '') });
    }
    const pick = (k: Poi['kind']) => pois.filter(p => p.kind === k).sort((a, b) => a.distanceKm - b.distanceKm).slice(0, 5);
    cache = { key, fetchedAt: new Date().toISOString(), pois: [...pick('hospital'), ...pick('aerodrome')] };
    mkdirSync(join(DATA_DIR, 'state'), { recursive: true }); writeFileSync(FILE, JSON.stringify(cache));
  } catch (e) {
    // Keep the last good result (from disk) only if it was fetched for the same points: after a route change the old
    // POIs and their "near" names are wrong. Otherwise record the error and retry in the background.
    const same = cache?.key === key;
    if (same && cache?.pois.length && !cache.error) return cache;
    cache = { key, fetchedAt: new Date().toISOString(), pois: same ? cache?.pois ?? [] : [], error: (e as Error).message.slice(0, 120) };
    scheduleRetry();
  }
  return cache;
}
/** Exponential backoff (Overpass asks for it when it is at capacity): 1, 2, 4 ... up to 16 minutes. */
let retryMs = 60000; let timer: NodeJS.Timeout | null = null;
function scheduleRetry() {
  if (timer || process.env.VITEST === 'true') return;
  timer = setTimeout(async () => { timer = null; const c = await refreshGeo(true); if (c?.error) retryMs = Math.min(retryMs * 2, 960000); else { retryMs = 60000; onGeoUpdate?.(); } }, retryMs);
  timer.unref();
}
let onGeoUpdate: (() => void) | null = null;
export const whenGeoUpdates = (f: () => void) => { onGeoUpdate = f; };

/** Short doc for the mission package (agent quotes it for "nearest hospital / where can we divert"). */
export function geoDocText() {
  const c = cache; if (!c?.pois.length) return '';
  const fmt = (p: Poi) => `${p.name}, ${p.distanceKm} kilometers from ${p.near}`;
  const h = c.pois.filter(p => p.kind === 'hospital').slice(0, 3).map(fmt).join('; ');
  const a = c.pois.filter(p => p.kind === 'aerodrome').slice(0, 3).map(fmt).join('; ');
  return `From OpenStreetMap (public map data, fetched ${c.fetchedAt.slice(11, 16)} UTC), not verified by the unit. Nearest hospitals to the route and target: ${h || 'none found'}. Nearest airfields: ${a || 'none found'}. The designated alternate in the unit's airfield list takes precedence.`;
}
