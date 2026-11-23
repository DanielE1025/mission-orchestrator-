import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as LMap, LayerGroup } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { hhmm } from './api';
import type { Airfield, GeoContext, Risk, RiskSeverity, WxSample } from './types-v2';

/* ---------- Pure helpers (exported for tests) ---------- */
export const ROUTE_ORDER = ['home', 'PINE', 'CYPRESS', 'target_area'] as const;
const ROLE_NAME: Record<string, string> = { home: 'Base', alternate: 'Alternate', target_area: 'Target area', waypoint: 'Waypoint' };
const SEV_RANK: Record<RiskSeverity, number> = { critical: 3, warning: 2, info: 1 };

/** The second dash-part of a risk id ("XWIND-KES-landing") is the airfield id. */
export function riskAirfieldId(riskId: string): string | null {
  const p = riskId.split('-');
  return p.length >= 3 ? p[1].toUpperCase() : null;
}
/** Worst severity per airfield id (upper-case). */
export function riskSeverityByAirfield(risks: Risk[] | undefined): Record<string, RiskSeverity> {
  const out: Record<string, RiskSeverity> = {};
  for (const r of risks ?? []) {
    const id = riskAirfieldId(r.id); if (!id) continue;
    if (!out[id] || SEV_RANK[r.severity] > SEV_RANK[out[id]]) out[id] = r.severity;
  }
  return out;
}
/** Route home -> waypoints (file order) -> target; the direct return leg and the alternate (from home) are drawn separately. */
export function routePoints(airfields: Airfield[]): Airfield[] {
  const home = airfields.find(a => a.role === 'home');
  const target = airfields.find(a => a.role === 'target_area');
  const wps = airfields.filter(a => a.role === 'waypoint');
  return [home, ...wps, target].filter((a): a is Airfield => !!a);
}
const pad3 = (n: number) => String(Math.round(n)).padStart(3, '0');
export function wxLine(w: WxSample | undefined): string {
  if (!w) return 'No weather sample for this point.';
  if (!w.ok) return 'Weather unavailable.';
  const bits = [
    w.windKt != null ? `Wind ${w.windDirDeg != null ? `${pad3(w.windDirDeg)}° ` : ''}${w.windKt} kt` : null,
    w.visibilityKm != null ? `Visibility ${w.visibilityKm} km` : null,
    w.night != null ? (w.night ? 'Night' : 'Day') : null,
    w.injected ? 'Exercise inject (SIM)' : null,
  ].filter(Boolean);
  return `${w.time} · ${bits.join(' · ')}`;
}
export interface MapPointText { key: string; text: string }
/** Text list used for the screen-reader alternative. */
export function pointList(airfields: Airfield[], geo: GeoContext | null | undefined, sev: Record<string, RiskSeverity>, samples: WxSample[]): MapPointText[] {
  const out: MapPointText[] = airfields.map(a => {
    const w = samples.find(s => s.airfield === a.id);
    const rs = sev[a.id.toUpperCase()];
    return { key: a.id, text: `${a.name}, ${ROLE_NAME[a.role] ?? a.role}${rs ? `, ${rs} risk` : ''}. ${wxLine(w)}` };
  });
  for (const p of geo?.pois ?? []) out.push({ key: p.osmId, text: `${p.name}, ${p.kind === 'hospital' ? 'hospital' : 'airfield'} (OpenStreetMap), ${p.distanceKm} km from ${p.near}` });
  return out;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/* ---------- Marker HTML ---------- */
const INK = '#1F2937';
function markerHtml(a: Airfield, sev: RiskSeverity | undefined): string {
  const ring = sev && sev !== 'info' ? `<span class="mm-ring mm-ring-${sev}"></span>` : sev ? '<span class="mm-ring mm-ring-info"></span>' : '';
  let glyph = ''; let label = '';
  if (a.role === 'home') glyph = `<svg width="18" height="18" viewBox="0 0 18 18"><rect x="2" y="2" width="14" height="14" fill="${INK}" stroke="#fff" stroke-width="1.5"/></svg>`;
  else if (a.role === 'alternate') glyph = `<svg width="18" height="18" viewBox="0 0 18 18"><rect x="2.5" y="2.5" width="13" height="13" fill="#fff" stroke="${INK}" stroke-width="2.5"/></svg>`;
  else if (a.role === 'target_area') { glyph = `<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" fill="#fff" stroke="#B4233C" stroke-width="2.5"/><circle cx="10" cy="10" r="2.5" fill="#B4233C"/></svg>`; label = 'ALPHA'; }
  else { glyph = `<svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 1 13 7 7 13 1 7Z" fill="#fff" stroke="${INK}" stroke-width="2"/></svg>`; label = a.id === 'PINE' ? 'Pine' : a.id === 'CYPRESS' ? 'Cypress' : a.name.split(' ')[0]; }
  if (a.role === 'home') label = 'Base';
  if (a.role === 'alternate') label = 'Alternate';
  return `<span class="mm-mk">${ring}${glyph}<span class="mm-lbl">${esc(label)}</span></span>`;
}
const HOSPITAL_SVG = `<svg width="18" height="18" viewBox="0 0 18 18"><rect x="1" y="1" width="16" height="16" rx="3" fill="#fff" stroke="#B4233C" stroke-width="1.5"/><path d="M7.4 3.8h3.2v3.6h3.6v3.2h-3.6v3.6H7.4v-3.6H3.8V7.4h3.6Z" fill="#B4233C"/></svg>`;
const PLANE_SVG = `<svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 1c.6 0 1 .5 1 1v4.2l5.5 3.3v1.6L9 8.9v3.3l1.7 1.2V15L8 14.2 5.3 15v-1.6L7 12.2V8.9l-5.5 2.2V9.5L7 6.2V2c0-.5.4-1 1-1Z" fill="#1D4ED8" stroke="#fff" stroke-width=".7"/></svg>`;

function popupHtml(a: Airfield, w: WxSample | undefined, sev: RiskSeverity | undefined): string {
  const rwy = a.runwayHeadingDeg != null ? `Runway heading ${pad3(a.runwayHeadingDeg)}°` : 'No runway';
  const elev = a.elevationFt != null ? `Elevation ${a.elevationFt} ft` : '';
  return `<div class="mm-pop"><strong>${esc(a.name)}</strong><div class="mm-pop-role">${esc(ROLE_NAME[a.role] ?? a.role)}${sev ? ` · ${esc(sev)} risk` : ''}</div>`
    + `<div>${esc([rwy, elev].filter(Boolean).join(' · '))}</div><div class="mm-pop-wx">${esc(wxLine(w))}</div></div>`;
}

/* ---------- Component ---------- */
export interface MissionMapProps {
  airfields: Airfield[] | undefined;
  geo?: GeoContext | null;
  risks?: Risk[];
  samples?: WxSample[];
  compact?: boolean;
  id?: string;
}

export function MissionMap({ airfields, geo, risks, samples, compact, id = 'mission-map' }: MissionMapProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LMap | null>(null);
  const layerRef = useRef<LayerGroup | null>(null);
  const fitKey = useRef('');
  const [ready, setReady] = useState(false);
  const afs = useMemo(() => (airfields ?? []).filter(a => Number.isFinite(a.lat) && Number.isFinite(a.lon)), [airfields]);
  const sev = useMemo(() => riskSeverityByAirfield(risks), [risks]);
  const smp = samples ?? [];
  const list = useMemo(() => pointList(afs, geo, sev, smp), [afs, geo, sev, smp]);

  // Create the map once; destroy on unmount.
  useEffect(() => {
    let cancelled = false; let ro: ResizeObserver | null = null;
    void import('leaflet').then(mod => {
      const L = (mod as unknown as { default?: typeof mod }).default ?? mod;
      if (cancelled || !hostRef.current || mapRef.current) return;
      const map = L.map(hostRef.current, { center: [30.6, 34.7], zoom: 8, scrollWheelZoom: false, attributionControl: true });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
      mapRef.current = map; layerRef.current = L.layerGroup().addTo(map);
      if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(() => map.invalidateSize()); ro.observe(hostRef.current); }
      setReady(true);
    }).catch(() => { /* map is optional; the text list below stays available */ });
    return () => {
      cancelled = true; ro?.disconnect();
      mapRef.current?.remove(); mapRef.current = null; layerRef.current = null; setReady(false);
    };
  }, []);

  // Update layers when data changes (the map itself is kept).
  useEffect(() => {
    const map = mapRef.current; const group = layerRef.current;
    if (!ready || !map || !group) return;
    void import('leaflet').then(mod => {
      const L = (mod as unknown as { default?: typeof mod }).default ?? mod;
      if (mapRef.current !== map) return;
      group.clearLayers();
      const byRole = (r: string) => afs.find(a => a.role === r);
      const route = routePoints(afs);
      if (route.length > 1) L.polyline(route.map(a => [a.lat, a.lon] as [number, number]), { color: '#1F2937', weight: 3, dashArray: '10 7', opacity: 0.85 }).addTo(group);
      const alt = byRole('alternate'); const tgt = byRole('target_area'); const home = byRole('home');
      if (tgt && home && route.length > 2) L.polyline([[tgt.lat, tgt.lon], [home.lat, home.lon]], { color: '#1F2937', weight: 3, dashArray: '10 7', opacity: 0.5 }).addTo(group);
      const from = home ?? tgt;
      if (alt && from) L.polyline([[from.lat, from.lon], [alt.lat, alt.lon]], { color: '#B45309', weight: 3, dashArray: '2 8', lineCap: 'round', opacity: 0.9 }).addTo(group);
      if (tgt) L.circle([tgt.lat, tgt.lon], { radius: 8000, color: '#B4233C', weight: 1.5, fillColor: '#B4233C', fillOpacity: 0.1 }).addTo(group);
      for (const p of geo?.pois ?? []) {
        const hosp = p.kind === 'hospital';
        const m = L.marker([p.lat, p.lon], {
          icon: L.divIcon({ className: 'mm-icon', html: `<span class="mm-mk">${hosp ? HOSPITAL_SVG : PLANE_SVG}</span>`, iconSize: [18, 18], iconAnchor: [9, 9] }),
          title: p.name, keyboard: false,
        });
        m.bindPopup(`<div class="mm-pop"><strong>${esc(p.name)}</strong><div class="mm-pop-role">${hosp ? 'Hospital' : 'Airfield'}${p.military ? ' · military' : ''} · OpenStreetMap, not verified</div><div>${p.distanceKm} km from ${esc(p.near)}</div></div>`);
        m.addTo(group);
      }
      for (const a of afs) {
        const s = sev[a.id.toUpperCase()];
        const m = L.marker([a.lat, a.lon], {
          icon: L.divIcon({ className: 'mm-icon', html: markerHtml(a, s), iconSize: [24, 24], iconAnchor: [12, 12] }),
          title: a.name, alt: `${a.name}, ${ROLE_NAME[a.role] ?? a.role}`, zIndexOffset: 500,
        });
        m.bindPopup(popupHtml(a, smp.find(w => w.airfield === a.id), s));
        m.addTo(group);
      }
      const key = afs.map(a => a.id).join(',');
      if (afs.length && key !== fitKey.current) {
        fitKey.current = key;
        map.fitBounds(L.latLngBounds(afs.map(a => [a.lat, a.lon] as [number, number])), { padding: [36, 36], maxZoom: 10 });
      }
    });
  }, [ready, afs, geo, sev, smp]);

  const osm = geo?.pois.length ? `Hospitals and airfields: Internal · live API, OpenStreetMap (Overpass), fetched ${hhmm(geo.fetchedAt)}, not verified`
    : 'Hospitals and airfields: Internal · live API, OpenStreetMap (Overpass), not verified';
  return (
    <div className={`mission-map${compact ? ' compact' : ''}`}>
      <div className="mm-frame">
        <div ref={hostRef} id={id} className="mm-host" role="region" aria-label="Mission map: unit airfields, route, nearby hospitals and airfields" aria-describedby={`${id}-list`} />
        <div className="mm-legend" aria-hidden="true">
          <span><i className="lg lg-base" />Base</span>
          <span><i className="lg lg-alt" />Alternate</span>
          <span><i className="lg lg-wp" />Waypoint</span>
          <span><i className="lg lg-tgt" />Target area</span>
          <span dangerouslySetInnerHTML={{ __html: `<i class="lg">${HOSPITAL_SVG}</i>Hospital (OSM)` }} />
          <span dangerouslySetInnerHTML={{ __html: `<i class="lg">${PLANE_SVG}</i>Airfield (OSM)` }} />
        </div>
        {geo?.error && !geo.pois.length && <div className="mm-note" role="status">OSM context unavailable · retrying</div>}
        {!geo && <div className="mm-note" role="status">OSM context unavailable · retrying</div>}
      </div>
      <p className="mm-caption muted">Unit airfields and route: Internal · register · {osm}</p>
      <ul id={`${id}-list`} className="sr-only">
        {list.map(p => <li key={p.key}>{p.text}</li>)}
      </ul>
    </div>
  );
}
