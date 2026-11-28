import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Icon } from './ui';
import { SourceBadge } from './MissionControl';
import type { Source } from './api';
import './mission-control.css';

type Tpl = { id: string; name: string; sub: string; acc?: string };
const TEMPLATES: Tpl[] = [
  { id: 'strike', name: 'Strike brief', sub: 'Air-to-ground training sortie' },
  { id: 'airlift', name: 'Medical airlift', sub: 'Patient transfer between bases' },
  { id: 'sar', name: 'Search & rescue', sub: 'Maritime or mountain SAR' },
  { id: 'civil', name: 'Civil emergency', sub: 'Multi-agency incident in a city', acc: '#EA580C' },
];
const STEPS = ['Template', 'Knowledge', 'Data sources', 'Voice & lines'];

const FILES = { std: [['Mission order', 'SD-01_order.pdf'], ['Weather forecast', 'forecast_0600.txt'], ['SOP', 'sop_medevac.md']],
  civil: [['Situation picture', 'situation_picture.pdf'], ['Road closures', 'road_closures.csv'], ['Shelter list', 'shelters.csv']] };
const SOURCES: Record<'std' | 'civil', { kind: Source['kind']; label: string }[]> = {
  std: [{ kind: 'live', label: 'Open-Meteo weather' }, { kind: 'live', label: 'METAR aviation weather' }, { kind: 'snapshot', label: 'OpenStreetMap (hospitals, airfields)' },
    { kind: 'internal', label: 'Mission archive' }, { kind: 'synthetic', label: 'Demo roster' }],
  civil: [{ kind: 'live', label: 'Open-Meteo' }, { kind: 'snapshot', label: 'OpenStreetMap (roads, shelters)' },
    { kind: 'internal', label: 'Approved situation picture' }, { kind: 'synthetic', label: 'Agency roster' }],
};
const LINES = {
  std: [['Operational line', 'Full briefing'], ['Personal phone', 'Logistics only'], ['Unknown number', 'Logistics only']],
  civil: ['Police', 'EMS', 'Civil Defense', 'Municipality'].map(n => [`Agency line · ${n}`, 'Approved picture, need-to-know']),
};

export function Wizard(p: { onClose: () => void; initialTemplate?: string }) {
  const [step, setStep] = useState(0);
  const [tpl, setTpl] = useState(TEMPLATES.some(t => t.id === p.initialTemplate) ? p.initialTemplate! : 'strike');
  const [done, setDone] = useState(false);
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [name, setName] = useState('Mission Command · NEW');
  const [voice, setVoice] = useState('Daniel · US male, formal');
  const box = useRef<HTMLDivElement>(null);
  const civil = tpl === 'civil';
  const key = civil ? 'civil' : 'std';
  const acc = TEMPLATES.find(t => t.id === tpl)?.acc;
  const last = step === STEPS.length - 1;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => prev?.focus?.();
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); p.onClose(); return; }
    if (e.key !== 'Tab' || !box.current) return;
    const f = Array.from(box.current.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, [tabindex="0"]'));
    if (!f.length) return;
    const first = f[0], lastEl = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
  };

  return (
    <div className="wz-back" onMouseDown={e => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div className="wz" ref={box} role="dialog" aria-modal="true" aria-labelledby="wz-title" tabIndex={-1} onKeyDown={onKey}
        style={acc ? ({ '--wz-acc': acc, '--wz-tint': '#FFEDD5', '--wz-ink': '#9A3412' } as CSSProperties) : undefined}>
        <header className="wz-h">
          <h2 id="wz-title">New mission</h2>
          <span className="pill t-warn">Preview · not provisioned</span>
          <span className="grow" />
          <button className="wz-x" aria-label="Close" onClick={p.onClose}><Icon name="x" /></button>
        </header>

        <ol className="wz-steps" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s} className={i === step && !done ? 'cur' : i < step || done ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
              <span className="wz-n">{i < step || done ? <Icon name="check" size={13} /> : i + 1}</span>{s}
            </li>
          ))}
        </ol>

        <div className="wz-body" key={done ? 'done' : step}>
          {done ? (
            <div className="wz-final">
              <div className="wz-ok"><Icon name="check" size={22} /></div>
              <h3>Preview created</h3>
              <p>Preview only — in production this provisions a new mission agent, its knowledge base and its voice line.</p>
              <button className="btn primary" onClick={p.onClose}>Close</button>
            </div>
          ) : step === 0 ? (
            <div className="wz-tiles" role="radiogroup" aria-label="Template">
              {TEMPLATES.map(t => (
                <button key={t.id} role="radio" aria-checked={tpl === t.id} className={`wz-tile${tpl === t.id ? ' sel' : ''}`}
                  style={t.acc ? ({ '--t-acc': t.acc } as CSSProperties) : undefined} onClick={() => setTpl(t.id)}>
                  <b>{t.name}</b><span>{t.sub}</span>
                  {tpl === t.id && <span className="wz-tick"><Icon name="check" size={14} /></span>}
                </button>
              ))}
            </div>
          ) : step === 1 ? (
            <>
              <div className="wz-drop"><Icon name="upload" size={22} /><b>Drop mission documents: orders, plans, forecasts, SOPs</b><span className="muted small">PDF, DOCX, TXT, CSV</span></div>
              <ul className="wz-files">
                {FILES[key].map(([t, f]) => (
                  <li key={f}><Icon name="file" /><span className="wz-chip">{t}</span><span className="num small">{f}</span></li>
                ))}
              </ul>
            </>
          ) : step === 2 ? (
            <ul className="wz-srcs">
              {SOURCES[key].map(s => {
                const k = `${key}:${s.label}`; const v = on[k] ?? true;
                return (
                  <li key={k}>
                    <SourceBadge kind={s.kind} label={s.label} />
                    <span className="grow" />
                    <button role="switch" aria-checked={v} aria-label={s.label} className={`wz-sw${v ? ' on' : ''}`} onClick={() => setOn({ ...on, [k]: !v })}><i /></button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <>
              <div className="wz-fields">
                <label>Agent name<input value={name} onChange={e => setName(e.target.value)} /></label>
                <label>Voice
                  <select value={voice} onChange={e => setVoice(e.target.value)}>
                    <option>Daniel · US male, formal</option><option>Skylar · US female, calm</option><option>Marcus · UK male, steady</option>
                  </select>
                </label>
              </div>
              <table className="wz-table">
                <thead><tr><th>Caller line</th><th>Access</th></tr></thead>
                <tbody>{LINES[key].map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)}</tbody>
              </table>
            </>
          )}
        </div>

        {!done && (
          <footer className="wz-f">
            <button className="btn" onClick={p.onClose}>Cancel</button>
            <span className="grow" />
            <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
            <button className="btn primary wz-next" onClick={() => (last ? setDone(true) : setStep(step + 1))}>{last ? 'Create preview' : 'Next'}</button>
          </footer>
        )}
      </div>
    </div>
  );
}
