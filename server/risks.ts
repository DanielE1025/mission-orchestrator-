/** Mission risks: live weather (Open-Meteo) at the home base, target area and alternate, evaluated against the unit's
 *  operating limits, plus crew currency and aircraft status from the built-in reference. Exercise injects (SIM) can
 *  degrade the weather on purpose for training; they are always labelled as injected. */
import { loadReference, fullName, type Airfield, type Limit } from './reference.js';
import { feedState } from './feeds.js';

export type Phase = 'takeoff' | 'target' | 'landing';
export interface WxSample { airfield: string; name: string; role: string; phase: Phase; time: string; ok: boolean; summary: string; tempC?: number;
  windKt?: number; windDirDeg?: number; gustKt?: number; crosswindKt?: number; visibilityKm?: number; cloudPct?: number; precipMm?: number;
  thunderstorm?: boolean; dustUgm3?: number; sunset?: string; night?: boolean; injected?: string; error?: string }
export interface Risk { id: string; severity: 'info' | 'warning' | 'critical'; category: 'weather' | 'crew' | 'aircraft'; title: string; detail: string;
  source: string; injected?: boolean; audience: 'all' | 'commander' }
export type Inject = 'haze_target' | 'crosswind_home' | 'storm_alternate';
export const INJECTS: Record<Inject, string> = {
  haze_target: 'Haze over Alpha: visibility 3.5 km at target time',
  crosswind_home: 'Crosswind at Kestrel: wind 120° at 30 kt gusting 41 kt at landing',
  storm_alternate: 'Thunderstorm at South Air Base at landing time',
};

const WMO: Record<number, string> = { 0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog', 51: 'light drizzle',
  53: 'drizzle', 55: 'heavy drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 80: 'rain showers', 81: 'rain showers', 82: 'violent rain showers',
  95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with heavy hail' };

let samples: WxSample[] = []; let fetchedAt: string | null = null; let injects = new Set<Inject>();
export const weatherPoints = () => ({ fetchedAt, samples: samples.map(applyInjects), injects: [...injects] });
export function setInjects(list: Inject[]) { injects = new Set(list.filter(x => x in INJECTS)); }

const hhmm = (v?: string | null) => v?.match(/\b(\d{1,2}):(\d{2})\b/)?.[0] ?? null;
export interface Times { takeoff: string | null; target: string | null; landing: string | null }
export function missionTimes(extracted: Record<string, string>): Times {
  const pick = (re: RegExp) => hhmm(Object.entries(extracted).find(([k]) => re.test(k))?.[1]);
  return { takeoff: pick(/^takeoff$/i), target: pick(/^arrival at|target time|time on target/i), landing: pick(/landing/i) };
}

async function series(a: Airfield) {
  const u = new URL('https://api.open-meteo.com/v1/forecast');
  u.search = new URLSearchParams({ latitude: String(a.lat), longitude: String(a.lon), timezone: 'auto', forecast_days: '2', wind_speed_unit: 'kn',
    daily: 'sunset,sunrise', hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,cloud_cover,precipitation,weather_code' }).toString();
  const r = await fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'mbc-console-demo' } });
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
  return await r.json() as { utc_offset_seconds: number; hourly: Record<string, number[]> & { time: string[] }; daily?: { time: string[]; sunset: string[]; sunrise: string[] } };
}
/** Open-Meteo Air Quality (free, no key): desert dust at the target area. */
async function dustSeries(a: Airfield) {
  const u = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  u.search = new URLSearchParams({ latitude: String(a.lat), longitude: String(a.lon), timezone: 'auto', forecast_days: '2', hourly: 'dust' }).toString();
  const r = await fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'mbc-console-demo' } });
  if (!r.ok) throw new Error(`Open-Meteo air quality ${r.status}`);
  return await r.json() as { hourly: { time: string[]; dust: number[] } };
}
function sampleAt(d: Awaited<ReturnType<typeof series>>, a: Airfield, phase: Phase, time: string): WxSample {
  const local = new Date(Date.now() + d.utc_offset_seconds * 1000).toISOString().slice(0, 13);
  let want = `${local.slice(0, 10)}T${time.slice(0, 2).padStart(2, '0')}`;
  if (want < local) { const t = new Date(Date.parse(`${local.slice(0, 10)}T00:00:00Z`) + 86400000).toISOString().slice(0, 10); want = `${t}T${time.slice(0, 2).padStart(2, '0')}`; }
  const i = Math.max(0, d.hourly.time.findIndex(t => t.slice(0, 13) === want));
  const h = (k: string) => d.hourly[k]?.[i];
  const code = h('weather_code');
  const w: WxSample = { airfield: a.id, name: a.name, role: a.role, phase, time, ok: true, summary: WMO[code] ?? 'unspecified conditions',
    tempC: Math.round(h('temperature_2m')), windKt: Math.round(h('wind_speed_10m')), windDirDeg: Math.round(h('wind_direction_10m')),
    gustKt: Math.round(h('wind_gusts_10m')), visibilityKm: h('visibility') === undefined ? undefined : Math.round(h('visibility') / 100) / 10,
    cloudPct: Math.round(h('cloud_cover')), precipMm: h('precipitation'), thunderstorm: code >= 95 };
  const day = d.daily?.time.indexOf(d.hourly.time[i].slice(0, 10)) ?? -1;
  const ss = day >= 0 ? d.daily!.sunset[day]?.slice(11, 16) : undefined;
  if (ss) { w.sunset = ss; w.night = time >= ss; }
  return withCrosswind(w, a);
}
function withCrosswind(w: WxSample, a?: Airfield): WxSample {
  const rwy = a?.runwayHeadingDeg ?? loadReference().airfields.find(x => x.id === w.airfield)?.runwayHeadingDeg;
  if (rwy == null || w.windKt == null || w.windDirDeg == null) return w;
  return { ...w, crosswindKt: Math.round(Math.abs(w.windKt * Math.sin(((w.windDirDeg - rwy) * Math.PI) / 180))) };
}
function applyInjects(w: WxSample): WxSample {
  if (injects.has('haze_target') && w.role === 'target_area' && w.phase === 'target') return { ...w, summary: 'haze', visibilityKm: 3.5, injected: INJECTS.haze_target };
  if (injects.has('crosswind_home') && w.role === 'home' && w.phase === 'landing') return withCrosswind({ ...w, summary: 'strong wind', windDirDeg: 120, windKt: 30, gustKt: 41, injected: INJECTS.crosswind_home });
  if (injects.has('storm_alternate') && w.role === 'alternate' && w.phase === 'landing') return { ...w, summary: 'thunderstorm', thunderstorm: true, precipMm: 6, visibilityKm: 3, injected: INJECTS.storm_alternate };
  return w;
}

/** Fetches the live samples for the mission's phases (takeoff/landing at home, target, landing at the alternate). */
export async function refreshWeatherPoints(t: Times) {
  const ref = loadReference(); const out: WxSample[] = [];
  const plan: [string, Phase, string | null][] = [['home', 'takeoff', t.takeoff], ['target_area', 'target', t.target], ['home', 'landing', t.landing], ['alternate', 'landing', t.landing]];
  const cache = new Map<string, Promise<Awaited<ReturnType<typeof series>>>>();
  for (const [role, phase, time] of plan) {
    const a = ref.airfields.find(x => x.role === role); if (!a || !time) continue;
    try {
      if (!cache.has(a.id)) cache.set(a.id, series(a));
      const w = sampleAt(await cache.get(a.id)!, a, phase, time);
      if (role === 'target_area') try { const q = await dustSeries(a); const k = q.hourly.time.findIndex(x => x.slice(11, 13) === time.slice(0, 2).padStart(2, '0') && x.slice(0, 13) >= new Date().toISOString().slice(0, 10)); if (k >= 0) w.dustUgm3 = Math.round(q.hourly.dust[k]); } catch { /* dust is optional */ }
      out.push(w);
    }
    catch (e) { out.push({ airfield: a.id, name: a.name, role: a.role, phase, time, ok: false, summary: 'unavailable', error: (e as Error).message.slice(0, 100) }); }
  }
  samples = out; fetchedAt = new Date().toISOString();
  return weatherPoints();
}

const PHASE_TXT: Record<Phase, string> = { takeoff: 'takeoff', target: 'time on target', landing: 'landing' };
function weatherRisks(list: WxSample[], limits: Limit[]): Risk[] {
  const out: Risk[] = [];
  for (const w of list.filter(x => x.ok)) {
    for (const l of limits) {
      if (!l.appliesTo.includes(w.role) || !(l.phase.includes('any') || l.phase.includes(w.phase))) continue;
      const v = l.parameter === 'crosswind' ? w.crosswindKt : l.parameter === 'gust' ? w.gustKt : l.parameter === 'visibility' ? w.visibilityKm
        : l.parameter === 'cloud' ? w.cloudPct : l.parameter === 'dust' ? w.dustUgm3 : l.parameter === 'precipitation' ? w.precipMm : l.parameter === 'thunderstorm' ? (w.thunderstorm ? 1 : 0) : undefined;
      if (v == null) continue;
      const breach = l.parameter === 'visibility' ? v < l.threshold : v >= l.threshold && (l.parameter !== 'thunderstorm' || v === 1);
      if (!breach || (l.parameter !== 'thunderstorm' && l.parameter !== 'visibility' && v <= l.threshold)) continue;
      const val = l.parameter === 'thunderstorm' ? 'thunderstorm forecast' : `${v} ${l.unit}`;
      const what = l.parameter === 'thunderstorm' ? 'thunderstorm forecast' : `${l.parameter} ${val}`;
      out.push({ id: `${l.id}-${w.airfield}-${w.phase}`, severity: l.severity, category: 'weather', audience: 'all', injected: !!w.injected,
        title: `${w.name}, ${PHASE_TXT[w.phase]} ${w.time}: ${what}`,
        detail: `${l.text}. ${w.injected ? 'Exercise inject (SIM).' : 'Open-Meteo model forecast.'} Limit ${l.parameter === 'visibility' ? 'minimum' : 'maximum'} ${l.threshold} ${l.unit}.`,
        source: w.injected ? 'Exercise inject (SIM)' : 'Open-Meteo + unit operating limits' });
    }
  }
  return out;
}

export function computeRisks(crew: { serviceNo: string; aircraft?: string | null; position: string }[], t: Times, descent: number | null = null): Risk[] {
  const ref = loadReference(); const out = weatherRisks(weatherPoints().samples, ref.limits);
  const people = new Map(ref.people.map(p => [p.serviceNo, p]));
  const today = new Date(); const at = (hm: string | null) => { if (!hm) return null; const d = new Date(today); const [h, m] = hm.split(':').map(Number); d.setHours(h, m, 0, 0); return d; };
  const end = at(t.landing) ?? at(t.takeoff);
  for (const q of ref.qualifications) {
    const c = crew.find(x => x.serviceNo === q.serviceNo); const p = people.get(q.serviceNo); if (!c || !p || !q.expiresAt) continue;
    const exp = new Date(q.expiresAt); const local = exp.toTimeString().slice(0, 5);
    if (end && exp < end) out.push({ id: `CUR-${q.serviceNo}-${q.qualification}`, severity: 'critical', category: 'crew', audience: 'commander',
      title: `${fullName(p)}: ${q.qualification.toLowerCase()} lapses at ${local}, before planned landing ${t.landing ?? ''}`.trim(),
      detail: `${q.notes || 'Currency record from the unit training system (SIM).'} Needs a commander's waiver or a replacement before takeoff.`, source: 'Unit qualification records (built-in, SIM)' });
    else if (end && exp.getTime() - end.getTime() < 7 * 86400000) out.push({ id: `CUR-${q.serviceNo}-${q.qualification}`, severity: 'info', category: 'crew', audience: 'commander',
      title: `${fullName(p)}: ${q.qualification.toLowerCase()} expires ${exp.toISOString().slice(0, 10)}`, detail: 'Within 7 days.', source: 'Unit qualification records (built-in, SIM)' });
  }
  for (const tail of new Set(crew.map(c => c.aircraft).filter((x): x is string => !!x))) {
    const a = ref.aircraft.find(x => x.tail === tail);
    if (!a) { out.push({ id: `AC-${tail}`, severity: 'warning', category: 'aircraft', audience: 'all', title: `Aircraft ${tail} is not in the fleet register`, detail: 'Check the tail number in the crew assignment.', source: 'Fleet register (built-in)' }); continue; }
    if (!/^serviceable$/i.test(a.status)) out.push({ id: `AC-${tail}`, severity: /maintenance|unserviceable/i.test(a.status) ? 'critical' : 'warning', category: 'aircraft', audience: 'all',
      title: `Aircraft ${tail}: ${a.status}`, detail: a.deferredDefects && a.deferredDefects !== 'None' ? a.deferredDefects : 'See maintenance control.', source: 'Fleet register (built-in, SIM)' });
    if (a.nextInspectionDue && Date.parse(a.nextInspectionDue) < today.getTime()) out.push({ id: `ACI-${tail}`, severity: 'critical', category: 'aircraft', audience: 'all',
      title: `Aircraft ${tail}: inspection overdue since ${a.nextInspectionDue}`, detail: 'Not releasable until inspected.', source: 'Fleet register (built-in, SIM)' });
  }
  // Airspace / NOTAMs (internal) against the mission times.
  const mins = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
  for (const z of ref.airspace) {
    const from = mins(z.activeFrom), to = mins(z.activeTo);
    if (z.affects === 'target_area' && t.target) {
      const tt = mins(t.target);
      if (tt < from || tt + 4 > to) out.push({ id: `AS-${z.id}`, severity: 'critical', category: 'aircraft', audience: 'all', title: `Time on target ${t.target} is outside the ${z.name} booking ${z.activeFrom}-${z.activeTo}`, detail: z.notes, source: 'Airspace bookings and NOTAMs (built-in, SIM)' });
      else out.push({ id: `AS-${z.id}`, severity: 'info', category: 'aircraft', audience: 'all', title: `${z.name} booked ${z.activeFrom}-${z.activeTo}; time on target ${t.target} fits with ${to - tt - 4} min margin`, detail: z.notes, source: 'Airspace bookings and NOTAMs (built-in, SIM)' });
    }
    if (z.affects === 'alternate' && t.landing && mins(t.landing) >= from && mins(t.landing) <= to)
      out.push({ id: `AS-${z.id}`, severity: 'warning', category: 'aircraft', audience: 'all', title: `Alternate ${z.name}: ${z.type} ${z.activeFrom}-${z.activeTo}, during planned landing ${t.landing}`, detail: z.notes, source: 'Airspace bookings and NOTAMs (built-in, SIM)' });
    if (z.affects === 'route' && t.takeoff && t.target && from < mins(t.target) && to > mins(t.takeoff))
      out.push({ id: `AS-${z.id}`, severity: 'info', category: 'aircraft', audience: 'all', title: `${z.name}: ${z.type} ${z.activeFrom}-${z.activeTo} below ${z.ceilingFt} ft`, detail: z.notes, source: 'Airspace bookings and NOTAMs (built-in, SIM)' });
  }
  // Crew duty time at planned landing (internal).
  for (const dty of ref.duty) {
    const c = crew.find(x => x.serviceNo === dty.serviceNo); const p = people.get(dty.serviceNo);
    if (!c || !p || !dty.dutyStart || !end || c.position.startsWith('standby')) continue;
    const hours = Math.round(((end.getTime() - Date.parse(dty.dutyStart)) / 3600000) * 10) / 10;
    if (hours > dty.maxDutyHours) out.push({ id: `DUTY-${dty.serviceNo}`, severity: 'critical', category: 'crew', audience: 'commander',
      title: `${fullName(p)}: ${hours} h on duty at planned landing ${t.landing}, limit ${dty.maxDutyHours} h`, detail: `${dty.notes ? dty.notes + '. ' : ''}Duty started ${new Date(dty.dutyStart).toTimeString().slice(0, 5)}. Needs a waiver or a replacement.`, source: 'Crew duty and rest log (built-in, SIM)' });
  }
  // Cross-source: night landing (external sunset) x aircraft defects and crew night currency (internal).
  const land = weatherPoints().samples.find(w => w.role === 'home' && w.phase === 'landing');
  if (land?.night) {
    out.push({ id: 'NIGHT', severity: 'info', category: 'weather', audience: 'all', title: `Night landing: sunset at ${land.name} ${land.sunset}, planned landing ${land.time}`, detail: 'Night procedures and runway lighting apply.', source: 'Open-Meteo (sunset) + mission order' });
    for (const tail of new Set(crew.map(c => c.aircraft).filter((x): x is string => !!x))) {
      const a = ref.aircraft.find(x => x.tail === tail);
      if (a && /landing light/i.test(a.deferredDefects)) out.push({ id: `NIGHT-AC-${tail}`, severity: 'warning', category: 'aircraft', audience: 'all',
        title: `Aircraft ${tail} lands at night with a landing light inoperative`, detail: `${a.deferredDefects}. Kestrel runway lighting is required; check the alternate NOTAMs before relying on South Air Base.`, source: 'Fleet register x Open-Meteo sunset' });
    }
  }
  // Live feeds fused with the route document: terrain clearance at the descent altitude, space weather, real METAR at the nearest station.
  const f = feedState();
  const tgt = f.terrain.find(x => ref.airfields.find(a => a.id === x.id)?.role === 'target_area');
  if (tgt && descent) {
    const clr = descent - tgt.elevationFt;
    out.push({ id: 'TERRAIN-ALPHA', severity: clr < 1000 ? 'critical' : clr < 2000 ? 'warning' : 'info', category: 'aircraft', audience: 'all',
      title: `Terrain clearance at ${tgt.name}: ${clr.toLocaleString('en-US')} ft (descent ${descent.toLocaleString('en-US')} ft, terrain ${tgt.elevationFt.toLocaleString('en-US')} ft)`,
      detail: clr < 1000 ? 'Below the 1,000 ft minimum: raise the descent altitude.' : 'Within limits.', source: 'Open-Meteo elevation x route document' });
  }
  if (f.kp && f.kp.maxKp >= 5) out.push({ id: 'SPACEWX', severity: 'warning', category: 'weather', audience: 'all', title: `Geomagnetic storm forecast (Kp ${f.kp.maxKp})`,
    detail: 'Expect degraded GPS accuracy and HF radio; brief the backup navigation and comms plan.', source: 'NOAA SWPC space weather' });
  for (const m of f.metars.slice(0, 1)) if ((m.gustKt ?? 0) >= 30 || (m.windKt ?? 0) >= 25) out.push({ id: `METAR-${m.station}`, severity: 'warning', category: 'weather', audience: 'all',
    title: `Strong wind observed at ${m.station}: ${m.windDir ?? ''}${m.windDir === 'VRB' ? '' : '°'} ${m.windKt} kt${m.gustKt ? ` gusting ${m.gustKt}` : ''}`, detail: m.raw, source: 'NOAA aviation weather (METAR)' });
  const order = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}

/** Spoken-friendly paragraph for the mission package. */
export function risksDocText(risks: Risk[], audience: 'all' | 'commander') {
  const list = risks.filter(r => audience === 'commander' || r.audience === 'all');
  if (!list.length) return 'Automated mission risk check: no weather, aircraft or crew-currency limits are exceeded for the planned times.';
  return `Automated mission risk check (live weather from Open-Meteo against the unit's operating limits, fleet register${audience === 'commander' ? ' and crew qualification records' : ''}). `
    + list.map(r => `${r.severity.toUpperCase()}: ${r.title}. ${r.detail}`).join(' ')
    + ' Injected items are an exercise scenario (SIM). The weather officer and the commander make the final call.';
}
