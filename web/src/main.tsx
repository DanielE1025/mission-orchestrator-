import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/urbanist/400.css';
import '@fontsource/urbanist/600.css';
import '@fontsource/urbanist/700.css';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import { api, type MissionDetail, type MissionSummary, type State } from './api';
import { Brand, Icon, Pill } from './ui';
import { Operations } from './Operations';
import { Documents } from './Documents';
import { Reference } from './Reference';
import { MissionControl } from './MissionControl';
import { Wizard } from './Wizard';

type Page = 'ops' | 'docs' | 'ref' | 'home';
const PAGES: { id: Page; label: string; icon: 'radar' | 'file' | 'globe' }[] = [
  { id: 'ops', label: 'Operations', icon: 'radar' }, { id: 'docs', label: 'Mission documents', icon: 'file' }, { id: 'ref', label: 'Intel & live data', icon: 'globe' },
];

function readHash(): { mid: string; page: Page } {
  const [mid, page] = location.hash.replace(/^#\/?/, '').split('/');
  if (!mid || mid === 'home') return { mid: '', page: 'home' };
  return { mid: /^m[1-9]$/.test(mid) ? mid : '', page: (['ops', 'docs', 'ref'].includes(page) ? page : 'ops') as Page };
}


type DockCall = { id: string; crewKey: string; min: boolean };
/** Calls open in a docked panel (bottom-right) instead of a full window, so the console stays visible behind them. */
function CallDock() {
  const [calls, setCalls] = useState<DockCall[]>([]);
  useEffect(() => {
    const open = (e: Event) => { const d = (e as CustomEvent<{ id: string; crewKey: string }>).detail; setCalls(cs => [...cs.filter(c => c.crewKey !== d.crewKey), { ...d, min: false }]); };
    const msg = (e: MessageEvent) => { if (e.origin === location.origin && e.data?.m03 === 'close') setCalls(cs => cs.filter(c => c.id !== e.data.id)); };
    window.addEventListener('m03-call', open); window.addEventListener('message', msg);
    return () => { window.removeEventListener('m03-call', open); window.removeEventListener('message', msg); };
  }, []);
  const close = (id: string) => { void api(`/api/calls/${id}`, 'DELETE').catch(() => undefined); setCalls(cs => cs.filter(c => c.id !== id)); };
  const toggle = (id: string) => setCalls(cs => cs.map(c => c.id === id ? { ...c, min: !c.min } : c));
  if (!calls.length) return null;
  return (
    <div className="dock" aria-label="Active calls">
      {calls.map(c => (
        <section key={c.id} className={`dock-call${c.min ? ' min' : ''}`} aria-label="Voice call">
          <header className="dock-h">
            <span className="dock-dot" /><span>Voice call</span>
            <button className="x" aria-label={c.min ? 'Expand call' : 'Minimize call'} onClick={() => toggle(c.id)}>{c.min ? '▴' : '▾'}</button>
            <button className="x" aria-label="End and close call" onClick={() => close(c.id)}><Icon name="x" /></button>
          </header>
          <iframe title="Voice call" src={`/call.html?id=${c.id}`} allow="microphone; autoplay" />
        </section>))}
    </div>
  );
}

function App() {
  const [missions, setMissions] = useState<MissionSummary[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [voice, setVoice] = useState(false);
  const [{ mid, page }, setRoute] = useState(readHash);
  const [detail, setDetail] = useState<MissionDetail | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'danger' } | null>(null);
  const [wizard, setWizard] = useState<string | null>(null); // null = closed, '' = open with no template
  useEffect(() => { const f = (e: Event) => setWizard((e as CustomEvent<string>).detail ?? ''); window.addEventListener('m03-wizard', f); return () => window.removeEventListener('m03-wizard', f); }, []);
  const home = page === 'home';
  const current = mid || active || 'm1';

  const loadMissions = useCallback(async () => {
    const d = await api<{ missions: MissionSummary[]; active: string | null; voice: boolean }>('/api/missions');
    setMissions(d.missions); setActive(d.active); setVoice(d.voice);
  }, []);
  const loadDetail = useCallback(async () => { setDetail(await api<MissionDetail>(`/api/missions/${current}`)); }, [current]);
  useEffect(() => { void loadMissions(); }, [loadMissions]);
  useEffect(() => { setDetail(null); setState(null); void loadDetail(); }, [loadDetail]);
  useEffect(() => { const f = () => setRoute(readHash()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  useEffect(() => {
    const es = new EventSource(`/api/stream?mission=${current}`);
    es.addEventListener('state', e => setState(JSON.parse((e as MessageEvent).data)));
    return () => es.close();
  }, [current]);
  // A publish from anywhere (another tab, the recorder, the documents page) refreshes the mission detail, so views that
  // depend on the published package (e.g. the civil situation picture version) update live.
  const ctxSwitches = state ? (state.events.filter(e => e.text.startsWith('Agent context switched')).map(e => e.at + e.text).pop() ?? '') : undefined;
  const lastSwitches = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (ctxSwitches === undefined) return;
    if (lastSwitches.current !== undefined && ctxSwitches !== lastSwitches.current) { void loadDetail(); void loadMissions(); }
    lastSwitches.current = ctxSwitches;
  }, [ctxSwitches, loadDetail, loadMissions]);
  useEffect(() => { if (!toast) return; const h = setTimeout(() => setToast(null), 6000); return () => clearTimeout(h); }, [toast]);

  const go = (m: string, p: Page = page) => { location.hash = `#/${m}/${p === 'home' ? 'ops' : p}`; };
  const notify = (text: string, tone: 'ok' | 'danger' = 'ok') => setToast({ text, tone });
  const activate = async (m: string): Promise<boolean> => {
    setSwitching(m);
    try {
      const r = await api<{ version: number; sections: number; ms: number }>(`/api/missions/${m}/activate`, 'POST', {});
      notify(`Agent context switched: ${missions.find(x => x.id === m)?.name} (package v${r.version}, ${r.sections} sections, ${(r.ms / 1000).toFixed(1)} s)`);
      await loadMissions(); if (m === current) await loadDetail();
      return true;
    } catch (e) { notify(`Switch failed: ${(e as Error).message}`, 'danger'); return false; }
    finally { setSwitching(null); }
  };
  const selectMission = (m: string) => { go(m); if (m !== active) void activate(m); };
  const sel = missions.find(m => m.id === current);

  return (
    <div className={`shell${sel?.profile === 'civil_emergency' && !home ? ' civil' : ''}`}>
      <nav className="side" aria-label="Missions">
        <div className="side-brand"><Brand /><span className="side-sub">Mission Briefing Companion</span></div>
        <ul className="page-list" role="list"><li><a href="#/home" className={home ? 'sel' : ''} aria-current={home ? 'page' : undefined}><Icon name="radar" />Mission Control</a></li></ul>
        <div className="side-h">Missions</div>
        <ul className="mission-list" role="list">
          {missions.map(m => (
            <li key={m.id}>
              <button className={`mission-item${m.id === current && !home ? ' sel' : ''}`} style={{ ['--acc' as string]: m.accent }} onClick={() => selectMission(m.id)}
                aria-current={m.id === current ? 'page' : undefined}>
                <span className="mi-bar" aria-hidden="true" />
                <span className="mi-body">
                  <span className="mi-top"><span className="mi-code">{m.code}</span>
                    {m.active ? <span className="live-dot" title="Active agent context">Agent live</span> : switching === m.id ? <span className="mi-switch">switching…</span> : null}</span>
                  <span className="mi-name">{m.name}</span>
                  <span className="mi-kind">{m.kind} · {m.dateLabel}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="side-new"><button className="side-btn" onClick={() => setWizard('')}>+ New mission</button></div>
        {sel && !home && <>
          <div className="side-h">{sel.code}</div>
          <ul className="page-list" role="list">
            {PAGES.map(p => <li key={p.id}><a href={`#/${current}/${p.id}`} className={page === p.id ? 'sel' : ''} aria-current={page === p.id ? 'page' : undefined}><Icon name={p.icon} />{p.label}</a></li>)}
          </ul>
        </>}
        <div className="side-foot">
          <div><span className={`dot ${voice ? 'ok' : 'off'}`} /> Jeen Talk voice {voice ? 'connected' : 'not configured'}</div>
          <div><span className="dot ok" /> Jeen LLM Core · Langflow engine</div>
          <div className="muted">EXERCISE // SIM · synthetic data</div>
        </div>
      </nav>
      <div className="main">
        {sel && !home && <header className="mhead" style={{ ['--acc' as string]: sel.accent }}>
          <div className="mhead-l">
            <div className="mhead-code">{sel.code} · {sel.kind}</div>
            <h1>{sel.name}</h1>
            {sel.profile === 'civil_emergency'
              ? <div className="mhead-facts"><span>Approved picture <b className="num">{detail?.picture ? `v${detail.picture.version}` : '–'}</b></span>
                  <span>Approved <b className="num">{detail?.picture?.approved ?? '–'}</b></span><span>EOC <b>{sel.base}</b></span></div>
              : <div className="mhead-facts"><span>Report <b className="num">{sel.reportTime}</b></span><span>Takeoff <b className="num">{sel.takeoff}</b></span>
              <span>Base <b>{sel.base}</b></span>{sel.landing && <span>Landing <b className="num">{sel.landing}</b></span>}</div>}
          </div>
          <div className="mhead-r">
            {sel.active
              ? <Pill tone="ok"><Icon name="bolt" size={14} /> Agent context: this mission · v{sel.version}</Pill>
              : <button className="btn primary" disabled={!!switching} onClick={() => void activate(sel.id)}>{switching === sel.id ? 'Switching…' : 'Activate for the agent'}</button>}
          </div>
        </header>}
        <main className="content">
          {home ? <MissionControl missions={missions} switching={switching} onOpen={id => go(id, 'ops')} onActivate={id => void activate(id)} onNew={() => setWizard('')} />
            : !detail ? <div className="loading">Loading mission…</div>
            : page === 'ops' ? <Operations m={detail} state={state} active={sel?.active ?? false} voice={voice} notify={notify} />
              : page === 'docs' ? <Documents m={detail} active={sel?.active ?? false} reload={async () => { await loadDetail(); await loadMissions(); }} activate={() => activate(current)} notify={notify} />
                : <Reference m={detail} reload={loadDetail} notify={notify} />}
        </main>
        <footer className="foot">Developed by Jeen · Jeen Defense. · AI answers may contain errors. Verify before use.</footer>
      </div>
      <CallDock />
      {wizard !== null && <Wizard initialTemplate={wizard || undefined} onClose={() => setWizard(null)} />}
      {toast && <div className={`toast t-${toast.tone}`} role="status">{toast.text}<button className="x" aria-label="Close" onClick={() => setToast(null)}><Icon name="x" /></button></div>}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
