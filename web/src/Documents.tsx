import { useEffect, useRef, useState } from 'react';
import { api, type MissionDetail } from './api';
import { Card, Icon, Pill } from './ui';

type Intake = { title: string; filename: string; sections: number; facts: string[]; stage: number; published?: number; note?: string; failed?: boolean };
const STAGES = ['Uploaded', 'Read', 'Facts extracted', 'Published to agent'];

/** U4: the real intake chain for the last upload, staged so each step is visible: upload → parse → facts → publish. */
function Pipeline({ it, version }: { it: Intake; version?: number }) {
  const label = (i: number) => i === 1 ? `Read · ${it.sections} sections` : i === 2 ? `${it.facts.length} facts extracted` : i === 3 ? (it.stage > 3 ? `Published · v${it.published ?? version}` : it.note ?? (it.stage === 3 ? 'Publishing…' : 'Published to agent')) : STAGES[i];
  return (
    <section className={`pipe${it.failed ? ' failed' : ''}`} aria-label="Document intake">
      <div className="pipe-h"><Icon name="file" size={16} /><b>{it.title}</b><span className="muted small">{it.filename}</span></div>
      <ol className="pipe-steps">{STAGES.map((_, i) => (
        <li key={i} className={it.stage > i ? 'done' : it.stage === i ? 'run' : ''}><span className="pipe-dot">{it.stage > i ? '✓' : i + 1}</span>{label(i)}</li>))}
      </ol>
      {it.stage >= 3 && <div className="pipe-facts">{it.facts.slice(0, 8).map((f, i) => <span key={f} className="fact" style={{ ['--i' as string]: i }}>{f}</span>)}</div>}
    </section>
  );
}

export function Documents({ m, active, reload, activate, notify }: {
  m: MissionDetail; active: boolean; reload: () => Promise<void>; activate: () => Promise<boolean>; notify: (t: string, tone?: 'ok' | 'danger') => void;
}) {
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [intake, setIntake] = useState<Intake | null>(null);
  const [pubBump, setPubBump] = useState(false);
  useEffect(() => { if (pubBump) { const h = setTimeout(() => setPubBump(false), 2400); return () => clearTimeout(h); } }, [pubBump]);
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  const rd = m.readinessDetail;
  const upload = async (files: FileList | File[]) => {
    const fd = new FormData(); [...files].forEach(f => fd.append('files', f));
    setBusy('upload');
    try {
      const r = await api<{ added: { id: string; filename: string; title?: string; sections: number; facts: string[] }[]; errors: { filename: string; error: string }[] }>(`/api/missions/${m.id}/documents`, 'POST', fd);
      if (r.errors.length) notify(`Rejected: ${r.errors.map(e => `${e.filename} (${e.error})`).join(', ')}`, 'danger');
      const a = r.added[r.added.length - 1];
      if (!a) return;
      const it: Intake = { title: a.title || a.filename, filename: a.filename, sections: r.added.reduce((n, x) => n + x.sections, 0), facts: r.added.flatMap(x => x.facts), stage: 1 };
      setIntake(it); await reload();
      await wait(800); setIntake({ ...it, stage: 2 });
      await wait(900); setIntake({ ...it, stage: 3 });
      if (!r.added.some(x => x.sections > 0)) { setIntake({ ...it, stage: 3, note: 'Not published: see the document issues', failed: true }); return; }
      if (active) {  // real publish: the package is rebuilt and PATCHed, only if this mission is still the agent's active one
        try {
          const p = await api<{ version: number }>(`/api/missions/${m.id}/publish?only_if_active=true`, 'POST', {});
          // per-file truth: only documents the published package actually includes count as published
          const cur = (await api<MissionDetail>(`/api/missions/${m.id}`)).readinessDetail.current;
          if (!r.added.some(x => cur.includes(x.id))) setIntake({ ...it, stage: 3, note: 'Excluded: see the document issues', failed: true });
          else { setIntake({ ...it, stage: 4, published: p.version }); setPubBump(true); }
          setDirty(false); await reload();
        } catch (e) { setIntake({ ...it, stage: 3, note: 'Publish failed', failed: true }); notify((e as Error).message, 'danger'); setDirty(true); }
      } else { setIntake({ ...it, stage: 3, note: 'Staged · activate to publish' }); setDirty(true); }
    } catch (e) { notify((e as Error).message, 'danger'); } finally { setBusy(null); }
  };
  const run = async (what: string, f: () => Promise<unknown>, msg: string) => {
    setBusy(what);
    try { await f(); notify(msg); await reload(); } catch (e) { notify((e as Error).message, 'danger'); } finally { setBusy(null); }
  };
  const level = rd.level === 'ready' ? ['Ready', 'ok'] : rd.level === 'partial' ? ['Incomplete', 'warn'] : ['No documents', 'muted'];
  return (
    <div className="docs">
      <div className="docs-grid">
        <Card title="Upload mission documents" icon="upload">
          <p className="muted">External data for <b>{m.name}</b> only. Documents feed the voice agent; they never mix with other missions. Formats: .md .txt .csv .pdf (max 2 MB).</p>
          <div className={`drop${drag ? ' on' : ''}`} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={e => { e.preventDefault(); setDrag(false); void upload(e.dataTransfer.files); }}>
            <Icon name="upload" size={28} />
            <p>Drag documents here, or</p>
            <button className="btn primary" disabled={!!busy} onClick={() => input.current?.click()}>{busy === 'upload' ? 'Uploading…' : 'Choose files'}</button>
            <input ref={input} type="file" multiple accept=".md,.txt,.csv,.pdf" hidden onChange={e => e.target.files && void upload(e.target.files)} />
          </div>
          <div className="row gap">
            <button className="btn sm" disabled={!!busy} onClick={() => void run('demo', () => api(`/api/missions/${m.id}/documents/demo`, 'POST', {}), 'Demo documents loaded')}>Load demo documents</button>
            <button className="btn ghost sm" disabled={!!busy} onClick={() => confirm('Remove all documents of this mission?') && void run('clear', () => api(`/api/missions/${m.id}/documents/clear`, 'POST', {}), 'Documents cleared')}>Clear all</button>
          </div>
        </Card>
        <Card title="What the agent gets" icon="bolt" className="ready">
          <div className="ready-h"><Pill tone={level[1] as 'ok'}>{level[0]}</Pill><span className="muted small">{m.documents.length} uploaded · {rd.current.length} current</span></div>
          <ul className="checks" role="list">{rd.checks.map(c => <li key={c.item} className={c.ok ? 'ok' : 'miss'}><Icon name={c.ok ? 'check' : 'x'} size={14} />{c.item}</li>)}</ul>
          <p className="muted small">Superseded versions and documents of another mission are excluded automatically. The agent retrieves only the sections a question needs.</p>
          {active
            ? <button className={`btn ${dirty ? 'primary' : ''}`} disabled={!!busy} onClick={() => void run('pub', async () => { if (!(await activate())) throw new Error('Publish failed'); setDirty(false); }, 'Published to the agent')}>{busy === 'pub' ? 'Publishing…' : dirty ? 'Publish changes to the agent' : 'Republish to the agent'}</button>
            : <button className="btn primary" disabled={!!busy} onClick={() => void run('pub', async () => { if (!(await activate())) throw new Error('Activation failed'); }, 'Mission activated')}>Activate this mission for the agent</button>}
        </Card>
      </div>
      {intake && <Pipeline it={intake} version={m.version} />}
      <Card title={`Documents · ${m.code}`} icon="file" className={pubBump ? 'bump' : ''}>
        {m.documents.length === 0 ? <p className="empty">No documents yet. Upload, or load the demo set.</p> :
          <table className="tbl">
            <thead><tr><th>Document</th><th>Type</th><th>Version</th><th>Sections</th><th>Status</th><th /></tr></thead>
            <tbody>{m.documents.map(d => {
              const sup = rd.superseded.includes(d.id), exc = rd.excluded.includes(d.id);
              return <tr key={d.id} className={sup || exc ? 'dim' : ''}>
                <td><b>{d.title}</b><div className="muted small">{d.filename}</div></td>
                <td>{d.type_label}</td><td className={`num${pubBump && !sup ? ' vnew' : ''}`}>v{d.version}</td><td className="num">{d.sections}</td>
                <td>{exc ? <Pill tone="danger">Excluded</Pill> : sup ? <span className="sup-tag"><Pill tone="muted">Superseded</Pill></span> : <Pill tone="ok">Current</Pill>}
                  {d.issues.map((i, k) => <div key={k} className={`issue ${i.level}`}><Icon name="alert" size={12} /> {i.text}</div>)}</td>
                <td><button className="btn ghost sm" aria-label={`Remove ${d.filename}`} onClick={() => void run('del', () => api(`/api/missions/${m.id}/documents/${d.id}`, 'DELETE'), 'Document removed').then(() => setDirty(true))}><Icon name="x" size={14} /></button></td>
              </tr>;
            })}</tbody>
          </table>}
      </Card>
    </div>
  );
}
