import { useState } from 'react';
import { hhmm, post } from './api';
import { Icon, type IconName } from './brand';
import { MissionMap, riskAirfieldId } from './MissionMap';
import type { Feeds, InjectKey, Metar, InjectsAvailable, MissionPayload, Risk, RiskSeverity, WxSample } from './types-v2';

/* ---------- Provenance: where does a fact come from? ----------
 * INTERNAL = built into the agent: unit registers and the agent's live APIs (Open-Meteo, NOAA, OpenStreetMap).
 * EXTERNAL = what the user supplies: uploaded mission documents. */
export type Provenance = 'register' | 'api' | 'document' | 'fused-ie' | 'fused-ra';
const API_RE = /open-?meteo|noaa|openstreetmap/i;
const DOC_RE = /route document|mission order|uploaded document/i;
export function provenanceOf(source: string): Provenance {
  const api = API_RE.test(source);
  const combo = /\sx\s|×|\s\+\s/.test(source);
  const doc = DOC_RE.test(source);
  if (combo && doc && api) return 'fused-ie';
  if (combo && api) return 'fused-ra';
  if (api) return 'api';
  if (doc) return 'document';
  return 'register';
}
export const PROV_LABEL: Record<Provenance, string> = {
  register: 'Internal · register', api: 'Internal · live API', document: 'External · uploaded document',
  'fused-ie': 'Fused · internal + external', 'fused-ra': 'Fused · register + live API',
};
const PROV_ICON: Record<Provenance, IconName> = { register: 'clipboard', api: 'clock', document: 'clipboard', 'fused-ie': 'forward', 'fused-ra': 'forward' };

export function ProvenanceChip({ source }: { source: string }) {
  const p = provenanceOf(source);
  return (
    <span className={`prov prov-${p}`} title={source}>
      <Icon name={PROV_ICON[p]} size={12} />
      <span className="prov-k">{PROV_LABEL[p]}</span>
      <span className="prov-src">{source}</span>
    </span>
  );
}

/* ---------- Mission risks ---------- */
const SEV: Record<RiskSeverity, { label: string; icon: IconName; cls: string }> = {
  critical: { label: 'Critical', icon: 'x', cls: 'sev-critical' },
  warning: { label: 'Warning', icon: 'alert', cls: 'sev-warning' },
  info: { label: 'Info', icon: 'help', cls: 'sev-info' },
};
const SEV_ORDER: RiskSeverity[] = ['critical', 'warning', 'info'];

export function SeverityChip({ severity }: { severity: RiskSeverity }) {
  const s = SEV[severity] ?? SEV.info;
  return <span className={`sev ${s.cls}`}><Icon name={s.icon} size={14} />{s.label}</span>;
}

function RiskRow({ risk }: { risk: Risk }) {
  const [open, setOpen] = useState(false);
  const did = `risk-d-${risk.id}`.replace(/[^\w-]/g, '_');
  return (
    <li className={`risk-row sev-row-${risk.severity}`}>
      <div className="risk-main">
        <SeverityChip severity={risk.severity} />
        <div className="risk-body">
          <div className="risk-title-row">
            <strong className="risk-title">{risk.title}</strong>
            <button type="button" className="sm risk-toggle" aria-expanded={open} aria-controls={did} onClick={() => setOpen(o => !o)}>
              {open ? 'Hide detail' : 'Show detail'}
            </button>
          </div>
          <div className="risk-chips">
            <ProvenanceChip source={risk.source} />
            <span className="cat-chip">{risk.category}</span>
            {risk.injected && <span className="sim-chip">Exercise inject · SIM</span>}
            {risk.audience === 'commander' && <span className="cmd-chip"><Icon name="check" size={12} />Command only</span>}
          </div>
          <p id={did} className="risk-detail" hidden={!open}>{risk.detail}</p>
        </div>
      </div>
    </li>
  );
}

export function RisksPanel({ risks }: { risks: Risk[] | undefined }) {
  const list = risks ?? [];
  const count = (s: RiskSeverity) => list.filter(r => r.severity === s).length;
  return (
    <section className="panel risks-panel" aria-labelledby="risks-h">
      <h2 id="risks-h" tabIndex={-1}>Mission risks</h2>
      <div className="sev-counts" role="group" aria-label="Risks by severity">
        {SEV_ORDER.map(s => (
          <span key={s} className={`sev-count ${SEV[s].cls}${count(s) === 0 ? ' zero' : ''}`}>
            <Icon name={SEV[s].icon} size={14} />
            <span className="num sev-n">{count(s)}</span>
            <span>{SEV[s].label}</span>
          </span>
        ))}
        <span className="muted risk-note">Each risk shows where the fact comes from.</span>
      </div>
      {risks === undefined ? (
        <p className="muted">Loading risk picture…</p>
      ) : list.length === 0 ? (
        <p className="risk-empty"><Icon name="check" size={16} />No active risks against the unit limits.</p>
      ) : (
        <ul className="risk-list" role="list">{list.map(r => <RiskRow key={r.id} risk={r} />)}</ul>
      )}
    </section>
  );
}

/* ---------- Weather along the mission ---------- */
const PHASE: Record<string, string> = { takeoff: 'Takeoff', target: 'Time on target', landing: 'Landing' };
const pad3 = (n: number) => String(Math.round(n)).padStart(3, '0');

const SEV_RANK: Record<RiskSeverity, number> = { critical: 3, warning: 2, info: 1 };
/** One-line verdict for a weather point from the mission risks (ids look like LIMIT-AIRFIELD-phase). */
export function wxVerdict(w: WxSample, risks: Risk[] | undefined): { ok: boolean; severity: RiskSeverity | null; text: string } {
  const hits = (risks ?? []).filter(r => riskAirfieldId(r.id) === w.airfield.toUpperCase() && r.id.split('-').slice(2).join('-').toLowerCase() === w.phase);
  if (!hits.length) return { ok: true, severity: null, text: 'Within limits' };
  const worst = hits.reduce((a, b) => (SEV_RANK[b.severity] > SEV_RANK[a.severity] ? b : a));
  return { ok: false, severity: worst.severity, text: worst.title };
}
const MT_PHASE = (w: WxSample) => (w.role === 'alternate' ? 'Alternate' : w.phase === 'target' ? 'Over target' : (PHASE[w.phase] ?? w.phase));

function WxTile({ w, risks, mt }: { w: WxSample; risks?: Risk[]; mt?: boolean }) {
  const v = mt ? wxVerdict(w, risks) : null;
  return (
    <li className={`wx-tile${w.injected ? ' injected' : ''}${w.ok ? '' : ' bad'}`}>
      {mt && (
        <div className="wx-mt-head">
          <span className="wx-mt-phase">{MT_PHASE(w)} <span className="num">{w.time}</span></span>
          <span className="wx-mt-place">{w.name}</span>
        </div>
      )}
      {!mt && (
        <div className="wx-t-head">
          <strong className="wx-t-name">{w.name}</strong>
          <span className="wx-t-phase"><span>{PHASE[w.phase] ?? w.phase}</span> <span className="num">{w.time}</span></span>
        </div>
      )}
      <div className="wx-t-sum">{w.ok ? w.summary : `Unavailable${w.error ? ` · ${w.error}` : ''}`}</div>
      {w.ok && (
        <dl className="wx-t-facts">
          {w.windKt != null && (
            <div><dt>Wind</dt><dd className="num">{w.windDirDeg != null ? `${pad3(w.windDirDeg)}° ` : ''}{w.windKt} kt{w.gustKt != null && w.gustKt > w.windKt ? ` G${w.gustKt}` : ''}</dd></div>
          )}
          {w.crosswindKt != null && <div><dt>Crosswind</dt><dd className="num">{w.crosswindKt} kt</dd></div>}
          {w.visibilityKm != null && <div><dt>Visibility</dt><dd className="num">{w.visibilityKm} km</dd></div>}
          {w.cloudPct != null && <div><dt>Cloud</dt><dd className="num">{w.cloudPct}%</dd></div>}
          {w.dustUgm3 != null && <div><dt>Dust</dt><dd className="num">{w.dustUgm3} µg/m³</dd></div>}
        </dl>
      )}
      {v && w.ok && (
        <div className={`wx-verdict ${v.ok ? 'v-ok' : v.severity === 'critical' ? 'v-crit' : 'v-warn'}`}>
          <Icon name={v.ok ? 'check' : v.severity === 'critical' ? 'x' : 'alert'} size={16} />{v.text}
        </div>
      )}
      <div className="wx-t-chips">
        {w.night && <span className="night-chip"><Icon name="clock" size={12} />Night</span>}
        {w.injected && <span className="sim-chip" title={w.injected}>Inject</span>}
      </div>
    </li>
  );
}

export function WeatherStrip({ mission, onRefreshed, bare, title = 'Weather along the mission', missionTimes }: { mission: MissionPayload | null; onRefreshed: () => void; bare?: boolean; title?: string; missionTimes?: boolean }) {
  const H = bare ? 'h3' : 'h2';
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const wp = mission?.weatherPoints;
  const refresh = async () => {
    setBusy(true); setErr(null);
    try { await post('/api/weather/refresh'); onRefreshed(); }
    catch { setErr('Could not refresh the weather'); }
    finally { setBusy(false); }
  };
  return (
    <section className={bare ? 'wx-strip wx-bare' : 'panel wx-strip'} aria-labelledby="wxs-h">
      <div className="wx-strip-head">
        <H id="wxs-h">{title}</H>
        <span className="muted num wx-fetched">{wp?.fetchedAt ? `Open-Meteo · fetched ${hhmm(wp.fetchedAt)}` : 'Open-Meteo · not fetched yet'}</span>
        <button type="button" className="btn-secondary" disabled={busy} aria-busy={busy} onClick={() => void refresh()}>
          {busy ? <span className="spin" aria-hidden="true" /> : <Icon name="reset" size={14} />}Refresh
        </button>
      </div>
      {missionTimes && <p className="muted wx-lead">What the crew will hear when they ask the agent about the weather: the official forecast (uploaded) first, this live model as a cross-check.</p>}
      {err && <p className="err" role="alert">{err}</p>}
      {wp && wp.samples.length > 0 ? (
        <ul className="wx-tiles" role="list">{wp.samples.map(w => <WxTile key={`${w.airfield}-${w.phase}`} w={w} risks={mission?.risks} mt={missionTimes} />)}</ul>
      ) : (
        <p className="muted">{wp ? 'No weather points yet: publish a mission order with takeoff and landing times, then refresh.' : 'Loading weather…'}</p>
      )}
    </section>
  );
}

/* ---------- Exercise injects (SIM) ---------- */
const INJECT_LABEL: Record<InjectKey, string> = {
  haze_target: 'Haze over Alpha',
  crosswind_home: 'Crosswind at Kestrel',
  storm_alternate: 'Storm at alternate',
};

export function InjectsPanel({ mission, onChanged }: { mission: MissionPayload | null; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const available: InjectsAvailable | undefined = mission?.injectsAvailable;
  const active = new Set(mission?.weatherPoints?.injects ?? []);
  const keys = (available ? Object.keys(available) : []) as InjectKey[];
  const apply = async (next: string[]) => {
    setBusy(true); setErr(null); setDone(false);
    try { await post('/api/risks/inject', { injects: next }); onChanged(); setDone(true); }
    catch { setErr('Could not update the injects'); }
    finally { setBusy(false); }
  };
  const toggle = (k: string) => void apply(active.has(k) ? [...active].filter(x => x !== k) : [...active, k]);
  return (
    <section className="panel inject-panel" aria-labelledby="inj-h">
      <h2 id="inj-h">Exercise injects <span className="sim-chip">SIM</span></h2>
      <p className="muted inject-note">Training injects for the presenter. They degrade the forecast on purpose and are always labelled as injected. The agent is updated with the new picture.</p>
      {keys.length === 0 ? <p className="muted">Injects are not available yet.</p> : (
        <ul className="inject-list" role="list">
          {keys.map(k => (
            <li key={k}>
              <button type="button" className={`inject-btn${active.has(k) ? ' on' : ''}`} aria-pressed={active.has(k)} disabled={busy} onClick={() => toggle(k)}>
                <span className="inject-state" aria-hidden="true"><Icon name={active.has(k) ? 'check' : 'alert'} size={14} /></span>
                <span className="inject-text">
                  <strong>{INJECT_LABEL[k] ?? k}</strong>
                  <span className="inject-desc">{available![k]}</span>
                </span>
                <span className="inject-flag">{active.has(k) ? 'Active' : 'Off'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="actions inject-actions">
        <button type="button" className="btn-secondary" disabled={busy || active.size === 0} onClick={() => void apply([])}>Clear injects</button>
        {busy && <span className="inject-status" role="status"><span className="spin" aria-hidden="true" />Updating the agent…</span>}
        {!busy && done && !err && <span className="inject-status c-ok" role="status"><Icon name="check" size={14} />Agent updated</span>}
        {err && <span className="err" role="alert">{err}</span>}
      </div>
    </section>
  );
}

/* ---------- Aviation weather & live feeds ---------- */
const windText = (m: Metar) => {
  if (m.windKt == null) return 'Wind not reported';
  const dir = m.windDir === 'VRB' ? 'VRB' : m.windDir != null ? `${pad3(m.windDir)}°` : '';
  return `${dir ? `${dir} ` : ''}${m.windKt} kt${m.gustKt != null && m.gustKt > m.windKt ? ` G${m.gustKt}` : ''}`;
};
export const kpBand = (kp: number) => (kp >= 5 ? 'Storm' : kp >= 4 ? 'Unsettled' : 'Quiet');

const CLOUD: Record<string, string> = { SKC: 'Sky clear', CLR: 'Sky clear', NSC: 'No significant cloud', FEW: 'Few', SCT: 'Scattered', BKN: 'Broken', OVC: 'Overcast' };
/** Cloud / ceiling wording decoded from a raw METAR ("BKN020" -> "Broken at 2,000 ft"). */
export function conditionsOf(raw: string): string | null {
  if (/\bCAVOK\b/.test(raw)) return 'CAVOK';
  const m = raw.match(/\b(SKC|CLR|NSC|FEW|SCT|BKN|OVC)(\d{3})?\b/);
  if (!m) return null;
  return m[2] ? `${CLOUD[m[1]]} at ${(Number(m[2]) * 100).toLocaleString('en-US')} ft` : CLOUD[m[1]];
}

function MetarCard({ m }: { m: Metar }) {
  return (
    <li className="metar-card">
      <div className="metar-head">
        <strong className="metar-stn num">{m.station}</strong>
        <span className="metar-name">{m.name}</span>
        <span className="muted num metar-dist">{m.distanceKm} km from base</span>
      </div>
      <div className="metar-decoded num">Wind {windText(m)} · Visibility {m.visibility != null ? `${m.visibility} SM` : 'n/a'}{conditionsOf(m.raw) ? ` · ${conditionsOf(m.raw)}` : ''}{m.obsTime ? ` · obs ${hhmm(m.obsTime)}` : ''}</div>
      <div className="metar-lbl">METAR (raw)</div>
      <pre className="raw-wx" aria-label={`Raw METAR ${m.station}`}>{m.raw}</pre>
      {m.taf && (
        <details className="taf">
          <summary>TAF (raw)</summary>
          <pre className="raw-wx" aria-label={`Raw TAF ${m.station}`}>{m.taf}</pre>
        </details>
      )}
    </li>
  );
}

export function AviationFeeds({ feeds, bare, title = 'Aviation weather & live feeds' }: { feeds: Feeds | undefined; bare?: boolean; title?: string }) {
  const H = bare ? 'h3' : 'h2';
  const kp = feeds?.kp;
  const band = kp ? kpBand(kp.maxKp) : null;
  return (
    <section className={bare ? 'feeds-panel wx-bare' : 'panel feeds-panel'} aria-labelledby="feeds-h">
      <div className="wx-strip-head">
        <H id="feeds-h">{title}</H>
        <span className="muted num wx-fetched">{feeds?.fetchedAt ? `Fetched ${hhmm(feeds.fetchedAt)}` : 'Not fetched yet'}</span>
      </div>
      {!feeds ? <p className="muted">Loading live feeds…</p> : (
        <>
          {feeds.metars.length > 0
            ? <ul className="metar-list" role="list">{feeds.metars.map(m => <MetarCard key={m.station} m={m} />)}</ul>
            : <p className="muted">Aviation weather: unavailable</p>}
          <div className="feeds-row">
            {feeds.terrain.length > 0 ? (
              <dl className="terrain-row" aria-label="Terrain elevation">
                {feeds.terrain.map(t => <div key={t.id}><dt>{t.name}</dt><dd className="num">{t.elevationFt.toLocaleString('en-US')} ft</dd></div>)}
              </dl>
            ) : <span className="muted">Terrain elevation: unavailable</span>}
            {kp ? (
              <span className={`kp-chip kp-${band!.toLowerCase()}`} title={kp.window}>
                <Icon name={kp.maxKp >= 5 ? 'alert' : 'check'} size={14} />
                <span>Space weather Kp <span className="num">{kp.maxKp}</span> · {band}{kp.maxKp >= 5 ? ' · GPS/HF impact' : ''}</span>
              </span>
            ) : <span className="muted">Space weather: unavailable</span>}
          </div>
          {feeds.errors.length > 0 && (
            <ul className="feed-errs muted" role="list">{feeds.errors.map(e => <li key={e}>{e.split(':')[0]}: unavailable</li>)}</ul>
          )}
        </>
      )}
      <p className="muted feeds-cap">Internal · live APIs: NOAA aviationweather.gov, Open-Meteo, NOAA SWPC. Real-world data near the exercise area, for awareness only.</p>
    </section>
  );
}

/* ---------- Data sources legend ---------- */
export const REGISTER_COUNT = 8; // personnel, fleet, airfields, airspace/NOTAMs, limits, duty, qualifications, procedures
export function DataSources({ mission, referenceCount = REGISTER_COUNT }: { mission: MissionPayload | null; referenceCount?: number }) {
  const pub = mission?.published;
  const fetched = mission?.feeds?.fetchedAt ?? mission?.weatherPoints?.fetchedAt;
  return (
    <section className="data-sources" aria-label="Data sources">
      <span className="ds-title">Data sources</span>
      <span className="ds-item"><span className="prov prov-register"><Icon name="clipboard" size={12} />Internal · registers ({referenceCount})</span>
        <span className="ds-text">Unit registers built into the agent</span></span>
      <span className="ds-item"><span className="prov prov-api"><Icon name="clock" size={12} />Internal · live APIs</span>
        <span className="ds-text num">Open-Meteo, NOAA, OSM{fetched ? ` · fetched ${hhmm(fetched)}` : ' · not fetched'}</span></span>
      <span className="ds-item"><span className="prov prov-document"><Icon name="clipboard" size={12} />External · uploaded documents</span>
        <span className="ds-text num">{pub ? `package v${pub.version}, ${pub.docCount} docs` : 'not published'}</span></span>
    </section>
  );
}

export function OpsIntel({ mission, refresh }: { mission: MissionPayload | null; refresh: () => void }) {
  return (
    <div className="ops-intel">
      <DataSources mission={mission} />
      <div className="intel-top">
        <RisksPanel risks={mission?.risks} />
        <InjectsPanel mission={mission} onChanged={refresh} />
      </div>
      <section className="panel map-panel" aria-labelledby="map-h">
        <h2 id="map-h">Mission map</h2>
        <MissionMap airfields={mission?.airfields} geo={mission?.geo} risks={mission?.risks} samples={mission?.weatherPoints?.samples} />
      </section>
      <div className="intel-wx">
        <WeatherStrip mission={mission} onRefreshed={refresh} />
        <AviationFeeds feeds={mission?.feeds} />
      </div>
    </div>
  );
}
