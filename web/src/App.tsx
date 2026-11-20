import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ago, hhmm, hhmmss, openCallWindow, post, useConsoleState, type Conn, type ConsoleState, type CrewState, type InboxItem, type LogEntry, type StandbyState, type DecisionRec } from './api';
import { Announcer, useAnnounce } from './announce';
import { t } from './he';
import { isFemale, roleOf } from './he';
import { focusAfterDecision } from './focus';

type Names = Map<string, { name: string; callsign?: string }>;

export function App() { return <Announcer><Console /></Announcer>; }

function useNow(ms = 1000) { const [n, setN] = useState(Date.now()); useEffect(() => { const i = setInterval(() => setN(Date.now()), ms); return () => clearInterval(i); }, [ms]); return n; }

function Console() {
  const { state, conn, updatedAt, reconnect } = useConsoleState();
  const { say, alert } = useAnnounce();
  const [toast, setToast] = useState<{ text: string; retry?: () => void } | null>(null);
  const prev = useRef<ConsoleState | null>(null);
  const inboxRef = useRef<{ focusItem: (id: string) => void }>(null);

  const names: Names = useMemo(() => new Map([...(state?.crew ?? []), ...(state?.standby ?? [])].map(c => [c.member.key, c.member])), [state]);

  // Announcements from state diffs (§5.1): new request/question, decision recorded, readiness → no_go.
  useEffect(() => {
    const p = prev.current; prev.current = state;
    if (!p || !state) return;
    const old = new Map(p.inbox.map(i => [i.id, i]));
    for (const i of state.inbox) {
      const o = old.get(i.id); const who = names.get(i.crewKey)?.name ?? i.crewKey;
      if (!o) say(`${i.kind === 'request' ? 'בקשה חדשה' : 'שאלה פתוחה חדשה'} מ${who}: ${i.text.slice(0, 60)}`);
      else if (!o.decision && i.decision) (i.status === 'misrouted' ? alert : say)(i.status === 'approved' ? `הבקשה אושרה. ${who} יעודכן.` : i.status === 'misrouted' ? `${t('inbox.misrouted', { to: i.decision.crewKey })}. ${who} לא יעודכן.` : `ההחלטה נרשמה. ${who} יעודכן.`);
    }
    if (p.readiness.level !== 'no_go' && state.readiness.level === 'no_go') say(`מוכנות הטייסת: ${t('readiness.no_go')}`);
  }, [state, names, say, alert]);
  useEffect(() => { if (conn === 'down') alert(`${t('conn.down')}. ${t('inbox.offline')} לערוץ הפיקוד.`); }, [conn, alert]);

  const startCall = (key: string, mode: 'briefing' | 'callup') => {
    const w = openCallWindow(key, mode); // synchronous, inside the click
    if (!w) setToast({ text: t('call.popup_blocked'), retry: () => { setToast(null); startCall(key, mode); } });
    return !!w;
  };

  return (
    <>
      <a href="#inbox-h" className="skip" onClick={e => { e.preventDefault(); document.getElementById('inbox-h')?.focus(); }}>{t('app.skip')}</a>
      <TopBar state={state} conn={conn} reconnect={reconnect} names={names} onReset={() => setToast({ text: t('reset.done') })} onResetFail={() => setToast({ text: t('reset.failed') })} />
      <main className="grid">
        <section className="panel" aria-labelledby="crew-h">
          <h2 id="crew-h" tabIndex={-1}>{t('crew.heading')}</h2>
          {state ? <CrewBoard state={state} names={names} startCall={startCall} focusItem={id => inboxRef.current?.focusItem(id)} /> : <Skeleton n={5} />}
        </section>
        <section className="panel" aria-labelledby="inbox-h">
          {state ? <CommandInbox ref={inboxRef} state={state} names={names} conn={conn} updatedAt={updatedAt} startCall={startCall} />
            : <><h2 id="inbox-h" tabIndex={-1}>{t('inbox.heading')}</h2><Skeleton n={2} /></>}
        </section>
        <aside className="panel standby" aria-labelledby="standby-h">
          <h2 id="standby-h">{t('standby.heading')}</h2>
          {state ? <StandbyPanel standby={state.standby} names={names} startCall={startCall} /> : <Skeleton n={2} />}
        </aside>
        {/* DOM order stays crew → inbox → standby → log (tab order §5.3); CSS places the log under the inbox. */}
        <LiveLog log={state?.log ?? null} history={state?.orphanDecisions ?? []} names={names} />
      </main>
      {toast && <div className="toast" role="status"><span>{toast.text}</span>
        {toast.retry && <button className="sm btn-primary" onClick={toast.retry}>{t('inbox.retry')}</button>}
        <button className="sm" aria-label="סגור הודעה" onClick={() => setToast(null)}>✕</button></div>}
    </>
  );
}

function Skeleton({ n }: { n: number }) {
  return <ul className="cards" role="list" aria-busy="true" aria-label="טוען">{Array.from({ length: n }, (_, i) => <li key={i} className="card" style={{ blockSize: 72, opacity: .5 }} />)}</ul>;
}

/* ---------- TopBar ---------- */
function TopBar({ state, conn, reconnect, onReset, onResetFail, names }: { state: ConsoleState | null; conn: Conn; reconnect: () => void; onReset: () => void; onResetFail: () => void; names: Names }) {
  const now = useNow(30000);
  const [open, setOpen] = useState(false);
  const dlg = useRef<HTMLDialogElement>(null); const resetBtn = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const r = state?.readiness;
  const lvl = r ? ({ ok: ['c-ok', '✓'], risk: ['c-warn', '⚠'], no_go: ['c-danger', '✕'] } as const)[r.level] : null;
  const connView = { connecting: ['c-warn', 'מתחבר…'], live: ['c-ok', t('conn.live')], reconnecting: ['c-warn', t('conn.reconnecting')], down: ['c-danger', t('conn.down')] }[conn];
  const doReset = async () => {
    setBusy(true);
    try { await post('/api/reset'); dlg.current?.close(); onReset(); document.getElementById('crew-h')?.focus(); }
    catch { onResetFail(); } finally { setBusy(false); }
  };
  void names;
  const canReset = state?.meta.resetEnabled ?? true;
  return (
    <header className="top">
      <h1>{t('app.title')} <span className="tag" aria-label={t('app.sim')} lang="en" dir="ltr">SIM</span></h1>
      {r && lvl && <div className="rel">
        <span className="sub">{t('readiness.line', { b: r.briefed, t: r.total, c: r.inCall, p: r.pending })} </span>
        <button className={`sm ${lvl[0]}`} aria-expanded={open} aria-controls="readiness-pop" onClick={() => setOpen(o => !o)}
          onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}>
          <span aria-hidden="true">{lvl[1]}</span> {t(`readiness.${r.level}`)}
        </button>
        {open && <div id="readiness-pop" className="popover" role="region" aria-label="סיבות למצב המוכנות">
          {r.reasons.length ? <ul>{r.reasons.map(x => <li key={x}>{x}</li>)}</ul> : <p className="sub">אין בקשות פתוחות ואין דגלים.</p>}
        </div>}
      </div>}
      <span className="spacer" />
      <time className="muted" aria-hidden="true">{hhmm(new Date(now).toISOString())}</time>
      <span className={`conn ${connView[0]}`}><span className="dot" aria-hidden="true" />
        <span role={conn === 'down' ? 'status' : undefined}>{connView[1]}</span></span>
      {conn === 'down' && <button className="sm" onClick={reconnect}>{t('conn.retry')}</button>}
      {/* Disabled-but-focusable in live mode without MBC_ALLOW_LIVE_RESET (UX-SPEC: no raw 403). */}
      <button ref={resetBtn} className="btn-secondary" aria-disabled={!canReset} aria-describedby={canReset ? undefined : 'reset-off'}
        title={canReset ? undefined : t('reset.disabled_live')} onClick={() => { if (canReset) dlg.current?.showModal(); }}>{t('reset.button')}</button>
      {!canReset && <span id="reset-off" className="sr-only">{t('reset.disabled_live')}</span>}
      <dialog ref={dlg} aria-labelledby="reset-t" onClose={() => resetBtn.current?.focus()}>
        <h2 id="reset-t">{t('reset.title')}</h2>
        <p>{t('reset.body')}</p>
        <div className="actions">
          <button autoFocus onClick={() => dlg.current?.close()}>{t('inbox.cancel')}</button>
          <button className="btn-reject" onClick={doReset} disabled={busy} aria-busy={busy}>{busy && <span className="spin" aria-hidden="true" />}{t('reset.confirm')}</button>
        </div>
      </dialog>
    </header>
  );
}

/* ---------- Crew ---------- */
const STATUS: Record<CrewState['status'], [string, string, string]> = {
  not_called: ['c-muted', '○', t('crew.status.not_called')], in_call: ['c-info', '◉', t('crew.status.in_call')],
  briefed: ['c-ok', '✓', t('crew.status.briefed')], replaced: ['c-danger', '⇄', t('crew.status.replaced')],
};

function CrewBoard({ state, names, startCall, focusItem }: { state: ConsoleState; names: Names; startCall: (k: string, m: 'briefing' | 'callup') => boolean; focusItem: (id: string) => void }) {
  const r = state.readiness;
  const notCalled = r.notBriefed.map(k => names.get(k)?.name ?? k);
  const urgent = r.urgentNotBriefed;
  const prevUrgent = useRef(false); const { say } = useAnnounce();
  useEffect(() => { if (urgent && !prevUrgent.current) say(t('alert.unbriefed.urgent', { name: names.get(urgent.key)?.name ?? '', n: urgent.etaMin })); prevUrgent.current = !!urgent; }, [urgent, names, say]);
  const groups = [['כסוף 1', '241'], ['כסוף 2', '255']] as const;
  return (
    <>
      {notCalled.length > 0 && <div className={`banner${urgent ? ' urgent' : ''}`}>
        <p><span aria-hidden="true">⚠ </span>{urgent ? t('alert.unbriefed.urgent', { name: names.get(urgent.key)?.name ?? '', n: urgent.etaMin }) : t('alert.unbriefed', { n: notCalled.length, names: notCalled.join(', ') })}</p>
        <button className="btn-call" onClick={() => startCall(r.notBriefed[0], 'briefing')} aria-label={`${t('alert.call_next')}: ${notCalled[0]}`}>{t('alert.call_next')}</button>
      </div>}
      {groups.map(([cs, ac]) => (
        <div key={cs}>
          <h3 className="group-h">{cs} · <bdi className="mono">{ac}</bdi></h3>
          <ul className="cards" role="list">{state.crew.filter(c => c.member.callsign === cs).map(c => <CrewCard key={c.member.key} c={c} state={state} startCall={startCall} focusItem={focusItem} />)}</ul>
        </div>
      ))}
      <h3 className="group-h">פיקוד</h3>
      <ul className="cards" role="list">{state.crew.filter(c => c.member.role === 'commander').map(c => <CrewCard key={c.member.key} c={c} state={state} startCall={startCall} focusItem={focusItem} />)}</ul>
    </>
  );
}

function CrewCard({ c, state, startCall, focusItem }: { c: CrewState; state: ConsoleState; startCall: (k: string, m: 'briefing' | 'callup') => boolean; focusItem: (id: string) => void }) {
  const m = c.member; const cmd = m.role === 'commander';
  const [opening, setOpening] = useState(false);
  const [flash, setFlash] = useState(false); const prevStatus = useRef(c.status);
  useEffect(() => { if (prevStatus.current !== c.status) { setFlash(true); const x = setTimeout(() => setFlash(false), 650); prevStatus.current = c.status; return () => clearTimeout(x); } }, [c.status]);
  const calls = useRef(c.activeCalls);
  useEffect(() => { if (c.activeCalls > calls.current) setOpening(false); calls.current = c.activeCalls; }, [c.activeCalls]);
  const [cls, icon, label] = c.activeCalls && c.awaitingId ? ['c-warn', '◌', t('crew.awaiting_id')]
    : c.onHold && c.activeCalls ? ['c-info', '◉', t('crew.on_hold')] : STATUS[c.status];
  const items = state.inbox.filter(i => i.crewKey === m.key);
  const qs = items.filter(i => i.kind === 'question' && i.status === 'pending');
  const reqs = items.filter(i => i.kind === 'request');
  const covered = c.topics.filter(x => x.covered).map(x => x.name); const notCov = c.topics.filter(x => !x.covered).map(x => x.name);
  const reqStatus = (i: InboxItem) => ({ pending: 'ממתין', approved: 'אושר', rejected: 'נדחה', forwarded: 'הועבר', answered: 'נענתה', misrouted: 'יעד שגוי' })[i.status];
  const onCall = () => { if (startCall(m.key, 'briefing')) { setOpening(true); setTimeout(() => setOpening(false), 4000); } };
  const sub = [cmd ? 'מפקד' : roleOf(m), m.formationLead ? 'מוביל מבנה' : null, m.callsign].filter(Boolean).join(' · ');
  return (
    <li className={`card${cmd ? ' cmd' : ''}${flash ? ' flash' : ''}`}>
      <div className="card-row">
        <h3 className="grow">{m.name}</h3>
        <span className={`pill ${cls}`}><span aria-hidden="true">{icon}</span>{label}</span>
        {c.activeCalls > 0 && <span className="pill c-info">{t('crew.active_call')}</span>}
        <button className={cmd ? 'btn-secondary' : 'btn-call'} onClick={onCall} disabled={opening} aria-busy={opening} aria-label={`${t('crew.call')} עם ${m.name}`}>
          {opening ? <><span className="spin" aria-hidden="true" />{t('crew.call.opening')}</> : <><span aria-hidden="true">📞</span>{t('crew.call')}</>}
        </button>
      </div>
      <div className="card-row sub">
        <span className="grow">{sub}{m.aircraft && <> · <bdi className="mono">{m.aircraft}</bdi></>} · <bdi className="mono" dir="ltr">{m.key}</bdi></span>
        {c.etaMin !== undefined && <span className="num">{c.etaMin < 5 ? t('crew.eta.arrived') : t('crew.eta', { n: c.etaMin })}</span>}
      </div>
      {!cmd && <div className="chips" aria-label={`נושאים שכוסו: ${covered.join(', ') || 'אין'}. טרם כוסו: ${notCov.join(', ') || 'אין'}`} role="group">
        <span className="muted" aria-hidden="true">{t('crew.topics')}:</span>
        {c.topics.map(x => <span key={x.name} aria-hidden="true" className={`chip ${x.covered ? 'on' : 'off'}`}>{x.name} {x.covered ? '✓' : '–'}</span>)}
      </div>}
      {(qs.length > 0 || reqs.length > 0 || c.flags.length > 0) && <div className="counters">
        {qs.length > 0 && <button onClick={() => focusItem(qs[0].id)}><span aria-hidden="true">❓ </span>{t('crew.questions', { n: qs.length })}</button>}
        {reqs.length > 0 && <button onClick={() => focusItem(reqs[0].id)}><span aria-hidden="true">📋 </span>{t('crew.requests', { n: reqs.length, status: reqStatus(reqs[0]) })}</button>}
        {c.flags.map(f => <span key={f} className="c-warn"><span aria-hidden="true">⚠ </span>{f}</span>)}
      </div>}
    </li>
  );
}

/* ---------- Inbox ---------- */
const FORWARD_TO = ['לקצין אג״ם', 'לרופא טייסת', 'לקצין מודיעין'];

const CommandInbox = forwardRef<{ focusItem: (id: string) => void }, { state: ConsoleState; names: Names; conn: Conn; updatedAt: Date | null; startCall: (k: string, m: 'briefing' | 'callup') => boolean }>(
  function CommandInbox({ state, names, conn, updatedAt, startCall }, ref) {
    const [tab, setTab] = useState<'pending' | 'done'>('pending');
    const [lingering, setLingering] = useState<Record<string, number>>({}); // id → until (ms)
    const [focusInside, setFocusInside] = useState<string | null>(null);
    const now = useNow(1000);
    const prev = useRef(new Map(state.inbox.map(i => [i.id, i.status])));
    useEffect(() => {
      const add: Record<string, number> = {};
      for (const i of state.inbox) if (prev.current.get(i.id) === 'pending' && i.status !== 'pending') add[i.id] = Date.now() + 4000;
      prev.current = new Map(state.inbox.map(i => [i.id, i.status]));
      if (Object.keys(add).length) setLingering(l => ({ ...l, ...add }));
    }, [state.inbox]);
    const showInPending = (i: InboxItem) => i.status === 'pending' || i.status === 'misrouted' || (lingering[i.id] ?? 0) > now || focusInside === i.id;
    const pending = state.inbox.filter(showInPending); const done = state.inbox.filter(i => !showInPending(i));
    const list = tab === 'pending' ? pending : done;
    useImperativeHandle(ref, () => ({ focusItem: (id: string) => {
      const it = state.inbox.find(i => i.id === id); if (!it) return;
      setTab(showInPending(it) ? 'pending' : 'done');
      requestAnimationFrame(() => { const el = document.getElementById(`item-${id}`); el?.scrollIntoView({ block: 'nearest' }); el?.focus(); });
    } }));
    const seq = useMemo(() => new Map([...state.inbox].sort((a, b) => a.at.localeCompare(b.at)).map((i, n) => [i.id, n + 1])), [state.inbox]);
    const tabs: ['pending' | 'done', string, number][] = [['pending', t('inbox.pending'), state.readiness.pending], ['done', t('inbox.done'), done.length]];
    const onTabKey = (e: React.KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const next = tab === 'pending' ? 'done' : 'pending'; setTab(next); // two tabs: either arrow toggles (RTL-safe)
      requestAnimationFrame(() => document.getElementById(`tab-${next}`)?.focus());
    };
    return (
      <>
        <h2 id="inbox-h" tabIndex={-1}>{t('inbox.heading')} <span className="num muted">({state.readiness.pending})</span></h2>
        {conn === 'down' && <p className="err" role="status">אין חיבור לערוץ הפיקוד. מנסה שוב… {updatedAt && <>עודכן לאחרונה <time>{hhmm(updatedAt.toISOString())}</time></>}</p>}
        <div role="tablist" aria-label={t('inbox.heading')} className="tabs" onKeyDown={onTabKey}>
          {tabs.map(([k, label, n]) => <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls="inbox-panel" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{label} (<span className="num">{n}</span>)</button>)}
        </div>
        <div id="inbox-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {list.length === 0 ? <p className="muted">{tab === 'pending' ? t('inbox.empty') : t('inbox.done_empty')}</p>
            : <ul className="cards" role="list">{list.map(i => <InboxCard key={i.id} i={i} seq={seq.get(i.id) ?? 0} names={names} state={state} now={now} offline={conn === 'down'} startCall={startCall} onFocusIn={() => setFocusInside(i.id)} onFocusOut={() => setFocusInside(f => (f === i.id ? null : f))} />)}</ul>}
        </div>
      </>
    );
  });

export function InboxCard({ i, seq, names, state, now, offline, startCall, onFocusIn, onFocusOut }: { i: InboxItem; seq: number; names: Names; state: ConsoleState; now: number; offline: boolean; startCall: (k: string, m: 'briefing' | 'callup') => boolean; onFocusIn: () => void; onFocusOut: () => void }) {
  const [sending, setSending] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [failed, setFailed] = useState<null | (() => void)>(null);
  const [mode, setMode] = useState<null | 'reject' | 'forward' | 'reply'>(null);
  const [text, setText] = useState('');
  const ctaRef = useRef<HTMLButtonElement>(null); const wantCta = useRef(false);
  const who = names.get(i.crewKey); const whoName = who?.name ?? i.crewKey;
  const repl = i.suggestedReplacement ? state.standby.find(s => s.member.key === i.suggestedReplacement) : undefined;
  const send = (action: 'approve' | 'reject' | 'forward' | 'answer', extra: { note?: string; to?: string } = {}) => {
    const run = async () => {
      setSending(action); setSentAt(Date.now()); setFailed(null);
      try {
        await post('/api/decisions', { requestId: i.id, action, ...extra }); setMode(null);
        if (action === 'approve' && repl) wantCta.current = true; // focus goes to the call-up CTA once the channel confirms
        else requestAnimationFrame(() => focusAfterDecision(i.id)); // buttons are gone: move focus, don't drop it to <body>
      }
      catch { setFailed(() => run); } finally { setSending(null); }
    };
    run();
  };
  // "Approved" is rendered only from channel state (i.decision), never from the HTTP response.
  useEffect(() => { if (i.decision && wantCta.current) { wantCta.current = false; requestAnimationFrame(() => ctaRef.current?.focus()); } }, [i.decision]);
  const time = i.decision ? hhmm(i.decision.at) : '';
  const decided = i.decision && ({
    approved: t('inbox.approved', { time, name: whoName }), rejected: t('inbox.rejected', { time }),
    forwarded: `${t('inbox.forwarded', { time })}${i.decision.note ? ` · ${i.decision.note}` : ''}`, answered: t('inbox.answered', { time }), pending: '',
    misrouted: t('inbox.misrouted', { to: i.decision.crewKey }),
  })[i.status];
  const disabled = !!sending || offline;
  // Slow path (UX-SPEC 3a): after 10 s "waiting for the channel", after 30 s a muted note. No retry until the server itself fails.
  const waited = sending ? now - sentAt : 0;
  const busy = (a: string, label: string) => sending === a ? <><span className="spin" aria-hidden="true" />{waited > 10000 ? t('inbox.waiting_channel') : t('inbox.sending')}</> : label;
  return (
    <li id={`item-${i.id}`} data-req={i.id} title={i.id} tabIndex={-1} className={`item st-${i.status}`} onFocus={onFocusIn} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) onFocusOut(); }}
      aria-labelledby={`item-${i.id}-h`}>
      <div className="card-row">
        <h3 id={`item-${i.id}-h`} className="grow"><span aria-hidden="true">{i.kind === 'request' ? '📋 ' : '❓ '}</span>
          <bdi>{t(i.kind === 'request' ? 'inbox.seq_request' : 'inbox.seq_question', { n: seq })}</bdi>{i.type && ` · ${i.type}`} <span className="sr-only">מ{whoName}</span></h3>
        {/גבוה/.test(i.urgency) && <span className="pill c-danger"><span aria-hidden="true">!</span>{t('inbox.urgent')}</span>}
        <time dateTime={i.at} title={hhmmss(i.at)} className="sub">{ago(i.at, now)}</time>
      </div>
      <div className="sub">{t('inbox.from', { name: whoName, callsign: who?.callsign ?? '' })}</div>
      <blockquote>״{i.text}״</blockquote>
      {i.suggestedReplacement !== undefined && (repl
        ? <div className="repl"><span className="label">{t('inbox.replacement')}: </span>{repl.member.name} · {roleOf(repl.member)}{repl.member.availableAt && <> · התייצבות <time>{repl.member.availableAt}</time></>}</div>
        : <div className="repl c-warn">{t('inbox.no_standby')}</div>)}
      {decided && <p className={i.status === 'rejected' || i.status === 'misrouted' ? 'c-danger' : 'c-ok'} style={{ margin: 0 }}>{decided}{i.decision?.note && i.status !== 'forwarded' && ` · ${i.decision.note}`}{i.delivered && <> · <span className="pill c-ok">✓ {t('inbox.delivered')}</span></>}</p>}
      {i.status === 'approved' && repl && repl.status !== 'called' &&
        <button ref={ctaRef} className="btn-call" onClick={() => startCall(repl.member.key, 'callup')}><span aria-hidden="true">📞</span>{t('inbox.call_replacement', { name: repl.member.name })}</button>}
      {i.status === 'pending' && <>
        {mode === null && <div className="actions">
          {i.kind === 'request' ? <>
            <button className="btn-approve" disabled={disabled} aria-busy={sending === 'approve'} onClick={() => send('approve')} aria-label={`${t('inbox.approve')} בקשה של ${whoName}`} title={offline ? t('inbox.offline') : undefined}>{busy('approve', `✓ ${t('inbox.approve')}`)}</button>
            <button className="btn-outline-danger" disabled={disabled} onClick={() => { setMode('reject'); setText(''); }} aria-label={`${t('inbox.reject')} בקשה של ${whoName}`}>✕ {t('inbox.reject')}</button>
          </> : <button className="btn-primary" disabled={disabled} onClick={() => { setMode('reply'); setText(''); }} aria-label={`${t('inbox.reply')} לשאלה של ${whoName}`}>{t('inbox.reply')}</button>}
          <button disabled={disabled} onClick={() => setMode('forward')} aria-label={`${t('inbox.forward')} ${i.kind === 'request' ? 'בקשה' : 'שאלה'} של ${whoName}`}><span aria-hidden="true" style={{ display: 'inline-block', transform: 'scaleX(-1)' }}>↗</span>{t('inbox.forward')}</button>
        </div>}
        {(mode === 'reject' || mode === 'reply') && <form className="actions" onSubmit={e => { e.preventDefault(); send(mode === 'reject' ? 'reject' : 'answer', { note: text.trim() || undefined }); }}
          onKeyDown={e => { if (e.key === 'Escape') setMode(null); }}>
          <label style={{ inlineSize: '100%' }}>{mode === 'reject' ? t('inbox.reject_reason') : t('inbox.reply_label')}
            <textarea autoFocus rows={2} value={text} onChange={e => setText(e.target.value)} required={mode === 'reply'} maxLength={500} /></label>
          <button type="submit" className={mode === 'reject' ? 'btn-reject' : 'btn-primary'} disabled={disabled} aria-busy={!!sending}>{busy(mode === 'reject' ? 'reject' : 'answer', mode === 'reject' ? t('inbox.send_reject') : t('inbox.send_reply'))}</button>
          <button type="button" onClick={() => setMode(null)}>{t('inbox.cancel')}</button>
        </form>}
        {mode === 'forward' && <div className="menu" role="group" aria-label={`${t('inbox.forward')} אל`} onKeyDown={e => { if (e.key === 'Escape') setMode(null); }}>
          {FORWARD_TO.map((to, n) => <button key={to} autoFocus={n === 0} disabled={disabled} onClick={() => send('forward', { to: to.replace(/^ל/, '') })}>{busy('forward', to)}</button>)}
          <button onClick={() => setMode(null)}>{t('inbox.cancel')}</button>
        </div>}
        {sending && waited > 30000 && <p className="muted" style={{ margin: 0 }}>{t('inbox.slow_flow')}</p>}
        {failed && <p className="err" role="alert">{t('inbox.failed')} <button className="sm" onClick={failed}>{t('inbox.retry')}</button></p>}
      </>}
    </li>
  );
}

/* ---------- Standby ---------- */
function StandbyPanel({ standby, names, startCall }: { standby: StandbyState[]; names: Names; startCall: (k: string, m: 'briefing' | 'callup') => boolean }) {
  if (!standby.length) return <p className="muted">{t('standby.empty')}</p>;
  return <ul className="cards" role="list">{standby.map(s => {
    const m = s.member; const replaces = s.replacesKey ? names.get(s.replacesKey) : undefined;
    const assigned = ['c-warn', '⇄', t('standby.assigned', { name: replaces ? `${replaces.name} · ${replaces.callsign ?? ''}` : '' })];
    const st = s.status !== 'in_callup' && s.awaitingId && !s.callup ? ['c-warn', '◌', t('crew.awaiting_id')]
      : s.callup ? ['c-ok', '✓', t('standby.called')] // only from the channel's "הקפצה מכוננות" record
      : { available: ['c-ok', '●', isFemale(m.name) ? 'זמינה' : 'זמין'], assigned, in_callup: ['c-info', '◉', t('standby.in_callup')], called: assigned }[s.status];
    const primary = s.status === 'assigned';
    return <li key={m.key} className="card">
      <div className="card-row"><h3 className="grow">{m.name}</h3><span className={`pill ${st[0]}`}><span aria-hidden="true">{st[1]}</span>{st[2]}</span></div>
      <div className="sub">{roleOf(m)}{m.qualifications?.length ? ` · ${m.qualifications.join(', ')}` : ''}</div>
      {m.availableAt && <div className="sub">{t('standby.report', { time: '' })}<time>{m.availableAt}</time></div>}
      <div><button className={primary ? 'btn-call' : ''} onClick={() => startCall(m.key, 'callup')} aria-label={`${t('standby.call')} ל${m.name}`}><span aria-hidden="true">📞</span>{t('standby.call')}</button></div>
    </li>;
  })}</ul>;
}

/* ---------- Live log ---------- */
type Filter = 'all' | 'requests' | 'decisions' | 'questions';
export function LiveLog({ log, history, names }: { log: LogEntry[] | null; history: DecisionRec[]; names: Names }) {
  const seq = useMemo(() => new Map((log ?? []).filter(e => e.kind === 'request' || e.kind === 'question').sort((a, b) => a.at.localeCompare(b.at)).map((e, n) => [e.id, n + 1])), [log]);
  const [open, setOpen] = useState(false); const [paused, setPaused] = useState(false); const [filter, setFilter] = useState<Filter>('all');
  const body = useRef<HTMLDivElement>(null); const atEnd = useRef(true); const seen = useRef(0); const [unseen, setUnseen] = useState(0);
  const rows = (log ?? []).filter(e => filter === 'all' || (filter === 'requests' && e.kind === 'request') || (filter === 'decisions' && e.kind === 'decision') || (filter === 'questions' && e.kind === 'question'));
  useEffect(() => {
    const el = body.current; if (!el) return;
    if (atEnd.current && !paused) { el.scrollTop = el.scrollHeight; seen.current = rows.length; setUnseen(0); }
    else setUnseen(rows.length - seen.current);
  }, [rows.length, paused]);
  const onScroll = () => { const el = body.current!; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8; if (atEnd.current) { seen.current = rows.length; setUnseen(0); } };
  const who = (k: string) => <><b>{names.get(k)?.name ?? k}</b> (<bdi className="mono" dir="ltr">{k}</bdi>)</>;
  return (
    <section className={`panel log${open ? ' open' : ''}`} aria-labelledby="log-h">
      <div className="log-h">
        <h2 id="log-h">{t('log.heading')}</h2>
        <button className="sm" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? t('log.collapse') : t('log.expand')}</button>
        <label className="sub chk"><input type="checkbox" className="chk24" aria-label={t('log.pause')} checked={paused} onChange={e => setPaused(e.target.checked)} /> {t('log.pause')}</label>
        <label className="sub">{t('log.filter')}: <select style={{ inlineSize: 'auto' }} value={filter} onChange={e => setFilter(e.target.value as Filter)}>
          <option value="all">{t('log.all')}</option><option value="requests">{t('log.requests')}</option><option value="decisions">{t('log.decisions')}</option><option value="questions">{t('log.questions')}</option>
        </select></label>
      </div>
      <div className="log-body" ref={body} onScroll={onScroll} tabIndex={0} aria-label={t('log.heading')}>
        {log === null ? <p className="muted">ממתין להודעות…</p> : rows.length === 0 ? <p className="muted">{t('log.empty')}</p> :
          <div role="log" aria-live="off"><ol role="list">{rows.flatMap(e => {
            const req = (id?: string | null) => id && seq.has(id) ? <> · <bdi data-req={id} title={id}>בקשה #{seq.get(id)}</bdi></> : null;
            const tm = <time className="muted" dateTime={e.at}>{hhmmss(e.at)}</time>;
            if (e.kind === 'turn') return [
              <li key={e.id + 'q'}>{tm}<span>{who(e.crewKey)} › ״{e.question}״</span></li>,
              <li key={e.id + 'a'} className="agent"><span>סוכן › {e.answer.slice(0, 220)}{e.answer.length > 220 ? '…' : ''}</span></li>];
            if (e.kind === 'request') return [<li key={e.id + 'r'}>{tm}<span className="pill c-warn">בקשה לאישור</span><span>{who(e.crewKey)}{req(e.id)} · {e.text}</span></li>];
            if (e.kind === 'question') return [<li key={e.id + 'o'}>{tm}<span className="pill c-info">שאלה פתוחה</span><span>{who(e.crewKey)} · {e.text}</span></li>];
            if (e.kind === 'decision') return [<li key={e.id} className="decision">{tm}<span className="pill c-cmd">החלטת מפקד</span><span>{who(e.crewKey)}{req(e.reqId)} · {e.status}{e.note && ` · ${e.note}`}</span></li>];
            if (e.kind === 'callup') return [<li key={e.id} className="decision">{tm}<span className="pill c-ok">הקפצה מכוננות</span><span>{who(e.crewKey)} מחליף/ה את {who(e.replaces)}{req(e.reqId)}{e.reportAt && ` · התייצבות ${e.reportAt}`}</span></li>];
            return [<li key={e.id} className="system">{tm}<span>{e.text}</span></li>];
          })}</ol></div>}
        {history.length > 0 && <details className="history">
          {/* Orphan decisions (no matching ⟪REQ⟫): history only, muted, no actions. Closed by default. */}
          <summary>{t('log.history', { n: history.length })}</summary>
          <ol aria-live="off">{history.map(e => <li key={e.id} className="muted"><time dateTime={e.at}>{hhmmss(e.at)}</time><span>{who(e.crewKey)} · {e.topic} · {e.status}{e.note && ` · ${e.note}`}</span></li>)}</ol>
        </details>}
        {unseen > 0 && <div className="newmsgs"><button className="sm btn-primary" onClick={() => { const el = body.current!; el.scrollTop = el.scrollHeight; }}>{t('log.new', { n: unseen })}</button></div>}
      </div>
    </section>
  );
}
