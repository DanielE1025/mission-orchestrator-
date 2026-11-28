import { useState } from 'react';
import type { CSSProperties } from 'react';
import type { MissionSummary, Source } from './api';
import './mission-control.css';

const KIND_LABEL: Record<string, string> = { live: 'LIVE', snapshot: 'SNAPSHOT', internal: 'INTERNAL', synthetic: 'SYNTHETIC', doc: 'DOC', channel: 'CHANNEL' };

/** Source badge with a colored dot by kind. Shared with the Wizard. */
export function SourceBadge({ kind, label }: { kind: Source['kind']; label: string }) {
  return (
    <span className={`mc-src k-${kind}`} title={label}>
      <i className="mc-src-dot" aria-hidden="true" />
      <span>{KIND_LABEL[kind] ?? kind.toUpperCase()} · {label}</span>
    </span>
  );
}

const READY: Record<MissionSummary['readiness'], { t: string; c: string }> = {
  ready: { t: 'Package ready', c: 'ok' }, partial: { t: 'Partial', c: 'warn' }, empty: { t: 'No documents', c: 'muted' },
};

export function MissionControl(p: { missions: MissionSummary[]; switching: string | null; onOpen: (id: string) => void; onActivate: (id: string) => void; onNew: () => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const active = p.missions.find(m => m.active);
  const srcMission = active ?? p.missions[0];
  const liveCount = (srcMission?.sources ?? []).filter(s => s.kind === 'live').length;
  const docs = p.missions.reduce((n, m) => n + (m.docCount || 0), 0);
  const hoverAcc = p.missions.find(m => m.id === hover)?.accent ?? 'transparent';
  const kpis: [string, string | number][] = [
    ['Missions', p.missions.length], ['Agent live', active ? active.name : 'none'], ['Documents', docs], ['Live sources', liveCount],
  ];

  return (
    <div className="mc-root" style={{ '--hover-acc': hoverAcc } as CSSProperties}>
      <div className="mc-head">
        <div className="mc-head-l">
          <h1>Mission Control</h1>
          <p className="muted">Every mission gets its own agent: its own knowledge, live sources and access rules.</p>
        </div>
        <button className="btn primary" onClick={p.onNew}>+ New mission</button>
      </div>

      <div className="mc-kpis">
        {kpis.map(([l, v]) => (
          <div className="mc-kpi" key={l}><b className={typeof v === 'number' ? 'num' : ''}>{v}</b><span>{l}</span></div>
        ))}
      </div>

      <div className="mc-grid">
        {p.missions.map(m => {
          const busy = p.switching === m.id;
          const r = READY[m.readiness] ?? READY.empty;
          return (
            <article key={m.id} className={`mc-card${m.active ? ' on' : ''}${m.profile === 'civil_emergency' ? ' civil' : ''}`}
              style={{ '--acc': m.accent ?? 'var(--brand)' } as CSSProperties}
              onMouseEnter={() => setHover(m.id)} onMouseLeave={() => setHover(h => (h === m.id ? null : h))}
              onFocus={() => setHover(m.id)} onBlur={() => setHover(null)}
              onClick={() => p.onOpen(m.id)}>
              <div className="mc-top">
                <span className="mc-code num">{m.code}</span>
                <span className="mc-kind">{m.kind}</span>
                <span className="grow" />
                {m.active ? <span className="pill t-ok"><i className="mc-pulse" aria-hidden="true" />Agent live · v{m.version ?? 1}</span>
                  : busy ? <span className="pill t-warn">Switching…</span> : <span className="pill t-muted">Idle</span>}
              </div>
              <h2 className="mc-name">{m.name}</h2>
              <p className="mc-sum muted">{m.summary}</p>
              <dl className="mc-facts">
                <div><dt>Base</dt><dd className="num">{m.base}</dd></div>
                <div><dt>Report</dt><dd className="num">{m.reportTime}</dd></div>
                <div><dt>Takeoff</dt><dd className="num">{m.takeoff}</dd></div>
              </dl>
              {m.agent && (
                <div className="mc-agent">
                  <b>{m.agent.name}</b>
                  <span className="muted small">{m.agent.channel}</span>
                  <span className="muted small">{m.agent.lines}</span>
                </div>
              )}
              <div className="mc-counts small">
                <span><b className="num">{m.docCount}</b> documents</span>
                <span><b className="num">{m.crewCount ?? 0}</b> crew · <b className="num">{m.standbyCount ?? 0}</b> standby</span>
                <span className={`mc-ready r-${r.c}`}>{r.t}</span>
              </div>
              {!!m.sources?.length && (
                <div className="mc-srcs">{m.sources.map((s, i) => <SourceBadge key={i} kind={s.kind} label={s.label} />)}</div>
              )}
              <div className="mc-foot" onClick={e => e.stopPropagation()}>
                <button className="btn sm" onClick={() => p.onOpen(m.id)}>Open</button>
                {!m.active && <button className="btn sm primary" disabled={!!p.switching} onClick={() => p.onActivate(m.id)}>Activate agent</button>}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
