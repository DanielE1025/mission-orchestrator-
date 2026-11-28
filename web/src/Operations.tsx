import { useEffect, useRef, useState } from 'react';
import { api, hhmm, LINE, roleOf, type Crew, type InboxItem, type MissionDetail, type State } from './api';
import { Card, Icon, Pill, Trace } from './ui';
import { CommandChat } from './CommandChat';

const CORE = ['mission briefing', 'weather', 'mission issues'];
type Notify = (t: string, tone?: 'ok' | 'danger') => void;

function openCall(mission: string, crewKey: string, mode: 'briefing' | 'callup', line: string, notify: Notify) {
  const id = crypto.randomUUID();
  api('/api/calls', 'POST', { callId: id, mission, crewKey, mode, line })
    .then(() => window.dispatchEvent(new CustomEvent('m03-call', { detail: { id, crewKey } })))
    .catch(e => notify((e as Error).message, 'danger'));
}

function CallButton({ m, c, active, voice, notify, mode = 'briefing' }: { m: MissionDetail; c: Crew; active: boolean; voice: boolean; notify: Notify; mode?: 'briefing' | 'callup' }) {
  const [open, setOpen] = useState(false);
  const off = !active || !voice;
  const title = !active ? 'Activate this mission for the agent first' : !voice ? 'Jeen Talk voice is not configured' : undefined;
  return (
    <span className="callbtn">
      <button className={`btn ${mode === 'callup' ? 'warn' : 'call'} sm`} disabled={off} title={title} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name="phone" size={14} />{mode === 'callup' ? 'Call up' : c.status === 'in_call' ? 'On call' : 'Start call'}
      </button>
      {open && <span className="line-menu" role="group" aria-label="Simulated caller line">
        <span className="lm-h">Simulated caller ID</span>
        {(['operational', 'civilian', 'unknown'] as const).map(l => (
          <button key={l} className="lm-opt" onClick={() => { setOpen(false); openCall(m.id, c.key, mode, l, notify); }}>
            {LINE[l]}<small>{l === 'operational' ? 'Full briefing after callsign' : 'Logistics only'}</small>
          </button>))}
      </span>}
    </span>
  );
}

function Progress({ topics }: { topics: string[] }) {
  return <span className="progress" aria-label={`Covered: ${topics.join(', ') || 'nothing yet'}`}>
    {CORE.map(t => <span key={t} className={`step${topics.includes(t) ? ' done' : ''}`}>{t === 'mission briefing' ? 'Brief' : t === 'weather' ? 'Weather' : 'Issues'}</span>)}
  </span>;
}

const STATUS: Record<Crew['status'], [string, 'ok' | 'info' | 'muted' | 'brand']> = {
  in_call: ['On call', 'info'], briefed: ['Briefed', 'ok'], called: ['In progress', 'brand'], not_called: ['Not called', 'muted'],
};

function CrewCard({ c, ...p }: { c: Crew; m: MissionDetail; active: boolean; voice: boolean; notify: Notify }) {
  const [label, tone] = STATUS[c.status];
  return (
    <li className={`crew ${c.status}${c.replacedBy ? ' replaced' : ''}`}>
      <div className="crew-top">
        <span className="avatar" aria-hidden="true">{c.first[0]}</span>
        <div className="crew-id"><b>{c.name}</b><span className="muted">{roleOf(c.role)}{c.lead ? ' · formation lead' : ''}{c.aircraft ? ` · ${c.flight} · ${c.aircraft}` : c.flight ? ` · ${c.flight}` : ''}</span></div>
        {c.update === 'pending' ? <span className="upd-pill pending">Update pending</span> : c.update === 'delivered' ? <span className="upd-pill done">Update delivered ✓</span> : null}
        <Pill tone={c.replacedBy ? 'muted' : tone}>{c.replacedBy ? 'Off · replaced' : label}</Pill>
      </div>
      {c.replacedBy ? <p className="crew-note swap"><Icon name="user" size={14} /> <b>{c.replacedBy}</b>&nbsp;joins {c.flight ?? 'the crew'}</p> : c.role !== 'commander' && <Progress topics={c.topics} />}
      <div className="crew-bot">
        <span className="muted small">{c.lastAt ? `Last call ${hhmm(c.lastAt)} · ${LINE[c.lastLine ?? 'operational']}` : `Report ${c.report}`}{!c.lines?.includes('operational') && ' · no operational phone on file'}</span>
        <CallButton c={c} {...p} />
      </div>
    </li>
  );
}

function InboxCard({ it, m, active, voice, notify, standby, fly }: { it: InboxItem; m: MissionDetail; active: boolean; voice: boolean; notify: Notify; standby?: Crew; fly?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  // After a recorded decision the card stays until the next channel refresh (~2–4 s): keep it locked meanwhile.
  const [sent, setSent] = useState(false);
  useEffect(() => { setSent(false); }, [it.status]);
  const act = async (action: string) => {
    setBusy(action);
    try {
      const r = await api<{ status: string; ms: number }>('/api/decisions', 'POST', { mission: m.id, req: it.id, action, note: action === 'answer' ? answer : '' });
      setSent(true);
      notify(`${it.id} ${r.status} · recorded in ${(r.ms / 1000).toFixed(1)} s`);
    } catch (e) { notify((e as Error).message, 'danger'); } finally { setBusy(null); }
  };
  const accept = async () => {
    setBusy('accept');
    try { await api('/api/accept-eta', 'POST', { mission: m.id, req: it.id }); notify(`Late arrival accepted for ${it.callup?.standbyName}`); }
    catch (e) { notify((e as Error).message, 'danger'); } finally { setBusy(null); }
  };
  const pending = it.status === 'pending';
  const cu = it.callup;
  return (
    <li className={`req ${it.urgency === 'high' ? 'high' : ''} ${pending ? 'pending' : 'closed'}${fly ? ' fly' : ''}`}>
      <div className="req-top">
        <Pill tone={it.type === 'question' ? 'info' : it.urgency === 'high' ? 'danger' : 'warn'}>{it.type === 'question' ? 'Open question' : `${it.category ?? 'request'} · ${it.urgency}`}</Pill>
        <span className="muted small">{it.id} · {hhmm(it.at)}</span>
        <span className="grow" />
        {!pending && <Pill tone={it.status === 'rejected' ? 'danger' : 'ok'}>{it.status}</Pill>}
      </div>
      <p className="req-who"><b>{it.crewName}</b></p>
      <p className="req-text">{it.content}</p>
      {it.suggestedName && pending && <p className="req-sugg"><Icon name="user" size={14} /> Suggested standby: <b>{it.suggestedName}</b> replaces {it.replacesName}</p>}
      {pending && it.type === 'request' && <div className="req-act">
        <button className="btn approve sm" disabled={!active || !!busy || sent} onClick={() => void act('approve')}>{busy === 'approve' ? 'Recording…' : sent ? 'Recorded · updating…' : it.suggestedName ? `Approve ${it.suggestedName.split(' ').slice(-1)[0]}` : 'Approve'}</button>
        <button className="btn reject sm" disabled={!active || !!busy || sent} onClick={() => void act('reject')}>Reject</button>
        <button className="btn sm" disabled={!active || !!busy || sent} onClick={() => void act('forward')}>Forward</button>
      </div>}
      {pending && it.type === 'question' && <div className="req-act">
        <input value={answer} onChange={e => setAnswer(e.target.value)} placeholder="Answer for the crew member" aria-label="Answer" />
        <button className="btn approve sm" disabled={!active || !answer.trim() || !!busy || sent} onClick={() => void act('answer')}>Send answer</button>
      </div>}
      {!pending && it.note && <p className="muted small">Note: {it.note}</p>}
      {cu && <div className={`callup ${cu.phase}`}>
        <span><Icon name="clock" size={14} /> Call-up: <b>{cu.standbyName}</b>, report by {cu.report} · {
          cu.phase === 'awaiting_call' ? 'not reached yet' : cu.phase === 'confirmed' ? `arrival confirmed ${cu.eta}${cu.accepted ? ' (accepted late)' : ''}` : cu.phase === 'late' ? `late: ETA ${cu.eta}` : 'declined'}</span>
        {cu.phase === 'awaiting_call' && standby && <CallButton c={standby} m={m} active={active} voice={voice} notify={notify} mode="callup" />}
        {cu.phase === 'late' && <button className="btn approve sm" disabled={!!busy} onClick={() => void accept()}>Accept {cu.eta}</button>}
      </div>}
    </li>
  );
}

const LANES: { role: string; agency: string; color: string }[] = [
  { role: 'police_liaison', agency: 'Police', color: '#2563EB' }, { role: 'ems_coordinator', agency: 'EMS', color: '#DC2626' },
  { role: 'civil_defense_officer', agency: 'Civil Defense', color: '#CA8A04' }, { role: 'municipal_manager', agency: 'Municipality', color: '#0D9488' },
];

function LiveLog({ state }: { state: State | null }) {
  return (
    <ol className="log" aria-live="polite">
      {[...(state?.log ?? []).map(l => ({ at: hhmm(l.at), full: l.at ?? '', who: l.crewName, q: l.q, a: l.a, sys: false, src: l.src })),
        ...(state?.events ?? []).map(e => ({ at: e.at.slice(0, 5), full: e.at, who: 'System', q: '', a: e.text, sys: true, src: undefined }))]
        .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40).map((l, i) => (
          <li key={`${l.full}|${l.who}|${l.a.slice(0, 24)}`} className={`${l.sys ? 'sys' : ''}${i < 3 ? ' fresh' : ''}`}><span className="num muted">{l.at}</span> <b>{l.who}</b>
            {l.q && <span className="q"> “{l.q.replace(/^\{|\}$/g, '')}”</span>}<span className="a">{l.a}</span>
            {!l.sys && <Trace src={l.src} stagger={i === 0} />}</li>))}
      {!state?.log.length && !state?.events.length && <li className="empty">The call log appears here live.</li>}
    </ol>
  );
}

/** U8: CE-04 civil emergency. One approved situation picture in the centre; each agency lane sees the shared sections plus
    its own need-to-know section. A new approved version makes every lane flash at once. */
function CivilOps({ m, state, active, voice, notify }: { m: MissionDetail; state: State | null; active: boolean; voice: boolean; notify: Notify }) {
  const pic = m.picture;
  const prev = useRef(pic?.version);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (pic && prev.current !== undefined && pic.version !== prev.current) { setFlash(true); const h = setTimeout(() => setFlash(false), 4000); prev.current = pic.version; return () => clearTimeout(h); }
    prev.current = pic?.version;
  }, [pic]);
  const crew: Crew[] = state?.crew ?? m.roster.map(p => ({ ...p, status: 'not_called' as const, topics: [] as string[], callup: null }));
  const coord = crew.find(c => c.role === 'commander');
  const inbox = state?.inbox ?? [];
  const pending = inbox.filter(i => i.status === 'pending');
  const shared = (pic?.sections ?? []).filter(x => !x.roles.length && !/^Header$|reserved/i.test(x.title));
  const reserved = pic?.sections.find(x => /reserved/i.test(x.title));
  const reset = async () => {
    if (!confirm(`Reset ${m.name}? This clears its command channel.`)) return;
    try { await api(`/api/missions/${m.id}/reset`, 'POST', {}); notify('Mission channel reset'); } catch (e) { notify((e as Error).message, 'danger'); }
  };
  return (
    <div className="ops civil-ops">
      <div className="kpis">
        <div className="kpi"><b className="num" key={`v${pic?.version}`}>v{pic?.version ?? '–'}</b><span>Approved picture</span></div>
        <div className="kpi"><b className="num">{crew.filter(c => c.role !== 'commander' && c.status !== 'not_called').length}/{LANES.length}</b><span>Agencies reached</span></div>
        <div className="kpi"><b className="num" key={`p${pending.length}`}>{pending.length}</b><span>Pending for coordinator</span></div>
        <div className="kpi"><b className="num">{state?.calls.length ?? 0}</b><span>On call now</span></div>
        <span className="grow" />
        <span className="sim-badge">SIMULATED SCENARIO · fictional city</span>
        <button className="btn ghost sm" onClick={() => void reset()}><Icon name="reset" size={14} /> Reset</button>
      </div>
      {state?.channelError && <p className="banner t-danger">Command channel unreachable: {state.channelError}.</p>}
      <section className={`picture${flash ? ' flash' : ''}`} aria-label="Approved situation picture">
        <header><span className="pic-tag">Approved situation picture</span><b className="num pic-v" key={pic?.version}>v{pic?.version ?? '–'}</b>
          <span className="muted small">{pic?.approved ? `approved ${pic.approved}` : 'not approved yet'}</span><span className="grow" />
          <Trace src={[{ kind: 'internal', label: 'Incident Coordinator' }, { kind: 'synthetic', label: 'Simulated incident data' }]} title="" /></header>
        <div className="pic-grid">{shared.map(x => <div key={x.title} className="pic-sec"><h3>{x.title}</h3><p>{x.text}</p></div>)}</div>
        {reserved && <p className="pic-reserved"><Icon name="alert" size={14} /> {reserved.text}</p>}
      </section>
      <div className="lanes">{LANES.map(l => {
        const c = crew.find(x => x.role === l.role);
        const own = pic?.sections.find(x => x.roles.includes(l.role));
        return (
          <section key={l.role} className={`lane${flash ? ' flash' : ''}${c?.status === 'in_call' ? ' on' : ''}`} style={{ ['--lc' as string]: l.color }}>
            <header><b>{l.agency}</b>{flash && <span className="lane-upd">Updated v{pic?.version}</span>}<span className="grow" />{c && <Pill tone={STATUS[c.status][1]}>{STATUS[c.status][0]}</Pill>}</header>
            {c && <p className="lane-who">{c.name}<span className="muted"> · {roleOf(c.role)}</span></p>}
            <p className="lane-sees"><span>Cleared to see</span> Shared picture + {l.agency} lane</p>
            {own && <p className="lane-txt">{own.text}</p>}
            {c && <div className="crew-bot"><span className="muted small">{c.lastAt ? `Last call ${hhmm(c.lastAt)}` : 'Not called yet'}</span><CallButton c={c} m={m} active={active} voice={voice} notify={notify} /></div>}
          </section>);
      })}</div>
      <div className="civil-grid">
        <Card title={<>Incident Coordinator <span className="count">{pending.length}</span></>} icon="alert"
          actions={coord && <CallButton c={coord} m={m} active={active} voice={voice} notify={notify} />}>
          {inbox.length ? <ul className="req-list" role="list">{[...pending, ...inbox.filter(i => i.status !== 'pending')].map(i =>
            <InboxCard key={i.id} it={i} m={m} active={active} voice={voice} notify={notify} />)}</ul>
            : <p className="empty">Questions the approved picture cannot answer land here, for the coordinator to decide.</p>}
        </Card>
        <div className="col-mid">
          <CommandChat mission={m.id} active={active} state={state} notify={notify} />
          <Card title="Live log" icon="radar" className="col-log"><LiveLog state={state} /></Card>
        </div>
      </div>
    </div>
  );
}

export function Operations(p: { m: MissionDetail; state: State | null; active: boolean; voice: boolean; notify: Notify }) {
  return p.m.profile === 'civil_emergency' ? <CivilOps {...p} /> : <AirOps {...p} />;
}

function AirOps({ m, state, active, voice, notify }: { m: MissionDetail; state: State | null; active: boolean; voice: boolean; notify: Notify }) {
  const [tab, setTab] = useState<'pending' | 'closed'>('pending');
  // U7: items that appear after the first state "fly in" from the call dock; ones present on load do not.
  const seen = useRef<Set<string> | null>(null);
  if (state && !seen.current) seen.current = new Set(state.inbox.map(i => i.id));
  const fresh = (id: string) => { if (!seen.current || seen.current.has(id)) return false; return true; };
  useEffect(() => { const h = setTimeout(() => state?.inbox.forEach(i => seen.current?.add(i.id)), 1500); return () => clearTimeout(h); }, [state]);
  const crew: Crew[] = state?.crew ?? m.roster.map(p => ({ ...p, status: 'not_called' as const, topics: [] as string[], callup: null }));
  const flying = crew.filter(c => !c.standby && c.role !== 'commander');
  const command = crew.filter(c => c.role === 'commander');
  const standby = crew.filter(c => c.standby);
  const inbox = state?.inbox ?? [];
  const pending = inbox.filter(i => i.status === 'pending');
  const shown = tab === 'pending' ? pending : inbox.filter(i => i.status !== 'pending');
  const flights = [...new Set(flying.map(c => c.flight ?? ''))];
  const briefed = flying.filter(c => c.status === 'briefed').length;
  const reset = async () => {
    if (!confirm(`Reset ${m.name}? This clears its command channel: requests, decisions and the call log. Documents stay.`)) return;
    try { await api(`/api/missions/${m.id}/reset`, 'POST', {}); notify('Mission channel reset'); } catch (e) { notify((e as Error).message, 'danger'); }
  };
  return (
    <div className="ops">
      <div className="kpis">
        <div className="kpi"><b className="num" key={`b${briefed}`}>{briefed}/{flying.length}</b><span>Aircrew briefed</span></div>
        <div className="kpi"><b className="num" key={`p${pending.length}`}>{pending.length}</b><span>Pending for command</span></div>
        <div className="kpi"><b className="num" key={`c${state?.calls.length ?? 0}`}>{state?.calls.length ?? 0}</b><span>On call now</span></div>
        <div className="kpi"><b className="num" key={`s${standby.filter(s => !s.callup).length}`}>{standby.filter(s => !s.callup).length}/{standby.length}</b><span>Standby available</span></div>
        <span className="grow" />
        {!active && <Pill tone="warn"><Icon name="alert" size={14} /> Not the agent's active mission: calls and decisions are disabled</Pill>}
        <button className="btn ghost sm" onClick={() => void reset()}><Icon name="reset" size={14} /> Reset mission</button>
      </div>
      {state?.channelError && <p className="banner t-danger">Command channel unreachable: {state.channelError}. Showing the last known state; calls need Langflow and will work again once it is back.</p>}
      <div className="ops-grid">
        <Card title="Aircrew" icon="user" className="col-crew">
          {flights.map(f => <div key={f} className="group"><h3 className="group-h">{f}</h3>
            <ul className="crew-list" role="list">{flying.filter(c => (c.flight ?? '') === f).map(c => <CrewCard key={c.key} c={c} m={m} active={active} voice={voice} notify={notify} />)}</ul></div>)}
          <div className="group"><h3 className="group-h">Command</h3>
            <ul className="crew-list" role="list">{command.map(c => <CrewCard key={c.key} c={c} m={m} active={active} voice={voice} notify={notify} />)}</ul></div>
        </Card>
        <div className="col-mid">
          <CommandChat mission={m.id} active={active} state={state} notify={notify} />
          <Card title={<>Command inbox <span className="count">{pending.length}</span></>} icon="alert"
            actions={<span className="tabs" role="tablist">
              <button role="tab" aria-selected={tab === 'pending'} className={tab === 'pending' ? 'on' : ''} onClick={() => setTab('pending')}>Pending</button>
              <button role="tab" aria-selected={tab === 'closed'} className={tab === 'closed' ? 'on' : ''} onClick={() => setTab('closed')}>Closed</button></span>}>
            {shown.length ? <ul className="req-list" role="list">{shown.map(i => <InboxCard key={i.id} it={i} m={m} active={active} voice={voice} notify={notify}
              standby={standby.find(s => s.key === i.callup?.standby)} fly={fresh(i.id)} />)}</ul>
              : <p className="empty">{tab === 'pending' ? 'Nothing pending. Crew requests and open questions appear here as they are spoken.' : 'No closed items yet.'}</p>}
          </Card>
          <Card title="Standby personnel" icon="clock" className="standby">
            <ul className="crew-list" role="list">{standby.map(c => (
              <li key={c.key} className={`crew sb${c.callup ? ' called-up' : ''}`}>
                <div className="crew-top"><span className="avatar" aria-hidden="true">{c.first[0]}</span>
                  <div className="crew-id"><b>{c.name}</b><span className="muted">{roleOf(c.role)} · available from {c.report}</span></div>
                  <Pill tone={c.callup ? (c.callup.status === 'on time' ? 'ok' : c.callup.status === 'late' ? 'warn' : 'info') : 'muted'}>
                    {c.callup ? (c.callup.status === 'on time' ? `Arriving ${c.callup.eta}` : c.callup.status === 'late' ? `Late ${c.callup.eta}` : 'Called up') : 'Available'}</Pill></div>
                <div className="crew-bot"><span className="muted small">{c.callup ? `Call-up ${c.callup.req}` : 'Called up only after a commander decision'}</span>
                  <CallButton c={c} m={m} active={active} voice={voice} notify={notify} mode={c.callup && !c.callup.status ? 'callup' : 'briefing'} /></div>
              </li>))}</ul>
          </Card>
        </div>
        <Card title="Live log" icon="radar" className="col-log">
          <LiveLog state={state} />
        </Card>
      </div>
    </div>
  );
}
