import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { api, type MissionDetail, type Source } from './api';
import { Card, Icon, Pill, Trace } from './ui';

type Pt = MissionDetail['points'][number];
const ICON: Record<string, string> = {
  base: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  destination: '<path d="M4 22V4"/><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1"/>',
  alternate: '<path d="M12 2 22 12 12 22 2 12z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>',
  hospital: '<path d="M12 6v12M6 12h12"/>',
  airfield: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
};
function pin(kind: string, color: string, label?: string, size = 30) {
  const glyph = ICON[kind];
  const inner = glyph
    ? `<svg viewBox="0 0 24 24" width="${Math.round(size * .55)}" height="${Math.round(size * .55)}" fill="none" stroke="#fff" stroke-width="${kind === 'hospital' ? 3.4 : 2}" stroke-linecap="round" stroke-linejoin="round">${glyph}</svg>`
    : `<b>${esc(label)}</b>`;
  return L.divIcon({ className: '', iconSize: [size, size], iconAnchor: [size / 2, size / 2], tooltipAnchor: [size / 2, 0],
    html: `<span class="mpin mpin-${kind}" style="--c:${color};width:${size}px;height:${size}px">${inner}</span>` });
}
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
const km = (a: Pt, b: Pt) => Math.hypot((a.lat! - b.lat!) * 111, (a.lon! - b.lon!) * 96);

function MissionMap({ m }: { m: MissionDetail }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    const accent = m.accent ?? '#6060E8';
    const map = L.map(el.current, { scrollWheelZoom: false, attributionControl: true, zoomSnap: 0.25 });
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 14, attribution: 'Tiles © Esri · Hospitals/airfields © OpenStreetMap contributors' }).addTo(map);
    const pts = m.points.filter(p => p.lat != null);
    const base = pts.find(p => p.role === 'base');
    const wps = pts.filter(p => p.role === 'waypoint').sort((a, b) => (base ? km(base, a) - km(base, b) : 0));
    const end = pts.find(p => p.role === 'target' || p.role === 'destination');
    const leg = [base, ...wps, end].filter(Boolean) as Pt[];
    const ll = (p: { lat?: number | null; lon?: number | null }) => [p.lat!, p.lon!] as [number, number];
    // exercise / search areas: never public, drawn as an area, not a pin
    pts.filter(p => !p.public).forEach(p => L.circle(ll(p), { radius: 9000, color: '#B4233C', weight: 1.5, dashArray: '4 4', fillColor: '#B4233C', fillOpacity: .1 }).addTo(map));
    L.polyline(leg.map(ll), { color: '#fff', weight: 7, opacity: .9 }).addTo(map);
    L.polyline(leg.map(ll), { color: accent, weight: 3.5 }).addTo(map);
    if (base && end && end.role === 'target') L.polyline([ll(end), ll(base)], { color: accent, weight: 2.5, opacity: .55, dashArray: '2 7' }).addTo(map);
    const tip = (p: Pt) => `<b>${esc(p.name)}</b><br>${esc(p.event)}${p.time ? ' · ' + esc(p.time) : ''}${p.public ? '' : '<br><i>Exercise area: never sent to public services</i>'}`;
    (m.osm.airfields ?? []).filter(a => !pts.some(p => p.name === a.name)).forEach(a =>
      L.marker(ll(a), { icon: pin('airfield', '#64748B', undefined, 22) }).bindTooltip(`<b>${esc(a.name)}</b><br>Airfield (OSM)`).addTo(map));
    (m.osm.hospitals ?? []).forEach(h => L.marker(ll(h), { icon: pin('hospital', '#DC2626', undefined, 24), zIndexOffset: 100 })
      .bindTooltip(`<b>${esc(h.name)}</b><br>Hospital (OSM) · ${esc(h.km)} km from ${esc(h.near)}`).addTo(map));
    wps.forEach((p, i) => L.marker(ll(p), { icon: pin('wp', accent, String(i + 1), 24), zIndexOffset: 200 }).bindTooltip(tip(p)).addTo(map));
    pts.filter(p => p.role === 'alternate').forEach(p => L.marker(ll(p), { icon: pin('alternate', '#B45309', undefined, 26), zIndexOffset: 200 }).bindTooltip(tip(p)).addTo(map));
    [base, end].forEach(p => p && L.marker(ll(p), { icon: pin(p.public ? (p.role ?? 'base') : 'target', p.public ? accent : '#B4233C', undefined, 34), zIndexOffset: 300 })
      .bindTooltip(tip(p), { permanent: true, direction: 'right', className: 'mtip' }).addTo(map));
    const focus = [...pts, ...(m.osm.hospitals ?? []).filter(h => h.km <= 40)].map(ll);
    if (focus.length) map.fitBounds(L.latLngBounds(focus).pad(0.12), { maxZoom: 11 });
    return () => { map.remove(); };
  }, [m]);
  return (
    <div className="map-wrap">
      <div ref={el} className="map" role="img" aria-label="Route, key points and hospitals" />
      <ul className="map-legend" aria-label="Map legend">
        <li><span className="lg lg-route" style={{ background: m.accent ?? '#6060E8' }} />Route</li>
        <li><span className="mpin mini" style={{ ['--c' as string]: m.accent ?? '#6060E8' }}><b>1</b></span>Waypoint</li>
        <li><span className="mpin mini mpin-alternate" style={{ ['--c' as string]: '#B45309' }} />Alternate</li>
        <li><span className="lg lg-area" />Exercise area</li>
        <li><span className="mpin mini mpin-hospital" style={{ ['--c' as string]: '#DC2626' }}>+</span>Hospital</li>
        <li><span className="mpin mini" style={{ ['--c' as string]: '#64748B' }} />Airfield</li>
      </ul>
    </div>
  );
}

const tag = (kind: Source['kind'], label: string) => <Trace src={[{ kind, label }]} title="" />;

/** Numbers roll in after a refresh (ticker). `n` changes on every refresh so the roll replays. */
function Roll({ text, n }: { text: string; n: number }) {
  return <>{text.split(/(\d+(?:\.\d+)?)/).map((part, i) => /^\d/.test(part)
    ? <span key={`${n}-${i}`} className="roll" style={{ ['--i' as string]: i }}>{part}</span> : <span key={i}>{part}</span>)}</>;
}

/** "updated hh:mm:ss · 12 s ago", ticking every second. */
function Updated({ at }: { at?: number }) {
  const [, tick] = useState(0);
  useEffect(() => { const h = setInterval(() => tick(t => t + 1), 1000); return () => clearInterval(h); }, []);
  if (!at) return null;
  const ago = Math.max(0, Math.round(Date.now() / 1000 - at));
  return <span className="upd num"><span className="upd-dot" aria-hidden="true" />updated {new Date(at * 1000).toTimeString().slice(0, 8)} · {ago < 90 ? `${ago} s` : `${Math.round(ago / 60)} min`} ago</span>;
}

export function Reference({ m, reload, notify }: { m: MissionDetail; reload: () => Promise<void>; notify: (t: string, tone?: 'ok' | 'danger') => void }) {
  const [busy, setBusy] = useState(false);
  const [rolls, setRolls] = useState(0);
  const refresh = async () => {
    setBusy(true);
    try { await api(`/api/missions/${m.id}/weather/refresh`, 'POST', {}); await reload(); setRolls(r => r + 1); notify('Live weather refreshed'); }
    catch (e) { notify((e as Error).message, 'danger'); } finally { setBusy(false); }
  };
  const sev = { critical: 'danger', warning: 'warn', info: 'info' } as const;
  return (
    <div className="ref">
      <div className="legend-bar">
        <Trace title="Data the agent can use" src={[...(m.sources ?? []), { kind: 'doc', label: 'Mission documents' }]} />
        <span className="legend-key muted small"><b>LIVE</b> fetched now · <b>SNAPSHOT</b> fetched earlier · <b>INTERNAL</b> unit systems · <b>SYNTHETIC</b> demo data</span>
      </div>
      <p className="muted">Only public place names and coordinates are sent to public APIs; exercise areas never leave the system.</p>
      <Card title="Weather at mission times" icon="cloud" actions={<>
        {tag('live', 'Open-Meteo')}<Updated at={m.weatherAt} />
        <button className="btn sm" disabled={busy} onClick={() => void refresh()}>{busy ? 'Refreshing…' : 'Refresh'}</button></>}>
        <div className="wx-grid">{m.weather.length ? m.weather.map(w => (
          <div key={w.place + w.time} className="wx">
            <div className="wx-h"><b>{w.event ?? ''}</b><span className="num">{w.time}</span></div>
            <div className="wx-place">{w.place}</div>
            {w.error ? <p className="muted">Live weather unavailable ({w.error}). The official forecast applies.</p> : <>
              <p className="wx-main"><Roll text={w.forecast ?? w.now ?? ''} n={rolls} /></p>
              <p className="muted small">Now: <Roll text={w.now ?? ''} n={rolls} />{w.sunset ? ` · sunset ${w.sunset}` : ''}</p></>}
          </div>)) : <p className="empty">No live weather yet. Activate the mission or press Refresh.</p>}</div>
        <p className="muted small">The official forecast is the uploaded weather document; the live model is situational awareness, and the agent says so.</p>
      </Card>
      <div className="ref-grid">
        <Card title="Route and hospitals" icon="hospital" actions={tag('snapshot', 'OpenStreetMap')}>
          <MissionMap m={m} />
          <ul className="plain">{(m.osm.hospitals ?? []).map(h => <li key={h.name}><Icon name="hospital" size={14} /> <b>{h.name}</b> <span className="muted">· {h.km} km from {h.near}</span></li>)}</ul>
          <p className="muted small">OpenStreetMap (Overpass){m.osm.fetched ? `, snapshot ${m.osm.fetched}` : ''}. Public map data, not verified by the unit.</p>
        </Card>
        <Card title="Similar past missions" icon="history" actions={tag('internal', 'Mission archive')}>
          {m.lastActivity && <p className="banner t-info">Last activity in this area: <b>{m.lastActivity.name}</b>, {m.lastActivity.days_ago} days ago ({m.lastActivity.date}).</p>}
          <ul className="hist">{m.history.map(h => (
            <li key={h.id}><div className="row"><b>{h.name}</b><span className="grow" /><Pill tone="brand">{h.days_ago} days ago</Pill></div>
              <p className="muted small">Similar by {h.why}</p><p>{h.outcome}</p>
              {h.incidents.length > 0 && <ul className="inc">{h.incidents.map((i, k) => <li key={k}><Icon name="alert" size={12} /> {i}</li>)}</ul>}
              <p className="lesson">Lesson: {h.lesson}</p></li>))}</ul>
          <p className="muted small">Internal unit archive (EXERCISE // SIM), matched by mission profile and area.</p>
        </Card>
      </div>
      <div className="ref-grid">
        <Card title="Automated mission checks" icon="alert" actions={<>{tag('live', 'Weather limits')}{tag('doc', 'Issue register')}</>}>
          <ul className="issues">{m.issues.map(i => <li key={i.id}><Pill tone={sev[i.severity]}>{i.severity}</Pill> <b>{i.title}</b>{i.command_only && <span className="muted small"> · command only</span>}
            <p className="muted small">{i.detail} · {i.source}</p></li>)}</ul>
        </Card>
        <Card title="Logistics (personal-line callers get only this)" icon="clock" actions={tag('doc', 'Mission order')}>
          <p>{m.logistics}</p>
          <ul className="plain">{m.contacts.map(c => <li key={c.name}><b>{c.name}</b> <span className="muted">· {c.detail}</span></li>)}</ul>
        </Card>
      </div>
    </div>
  );
}
