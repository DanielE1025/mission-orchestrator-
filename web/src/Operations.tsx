import { forwardRef, type ReactNode, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ago, hhmm, hhmmss, openCallWindow, post, useConsoleState, useMissionState, type Conn, type ConsoleState, type CrewState, type InboxItem, type LogEntry, type StandbyState, type DecisionRec } from './api';
import { useAnnounce } from './announce';
import { lineLabel, roleOf, t, type Key } from './en';
import type { Line } from './types-v2';
import { callAgain, noAnswer } from './callup';
import { focusAfterDecision } from './focus';
import { deriveHeroCounters } from './hero';
import { Icon, JeenLogo } from './brand';
import type { Risk } from './types-v2';
import { takePublishedToast } from './toastflag';

type Names = Map<string, { name: string; callsign?: string }>;

export function OperationsPage() { return <Console />; }

function useNow(ms = 1000) { const [n, setN] = useState(Date.now()); useEffect(() => { const i = setInterval(() => setN(Date.now()), ms); return () => clearInterval(i); }, [ms]); return n; }

function Console() {
  const { state, conn, updatedAt, reconnect } = useConsoleState();
  const { mission } = useMissionState();
  const { say, alert } = useAnnounce();
  const [toast, setToast] = useState<{ text: string; retry?: () => void } | null>(() => { const x = takePublishedToast(); return x ? { text: x } : null; });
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
      if (!o) say(`${i.kind === 'request' ? 'New request' : 'New open question'} from ${who}: ${i.text.slice(0, 60)}`);
      else if (!o.decision && i.decision) (i.status === 'misrouted' ? alert : say)(i.status === 'approved' ? `Request approved. ${who} will be updated.` : i.status === 'misrouted' ? `${t('inbox.misrouted', { to: i.decision.crewKey })}. ${who} will not be updated.` : `Decision recorded. ${who} will be updated.`);
    }
    for (const i of state.inbox) { // v6 call-up: polite on confirmation, assertive once on refusal (VOICE-COPY-v6 §7)
      const o = old.get(i.id); if (!o || i.kind !== 'request') continue;
      const sk = i.callup?.standbyKey ?? o.callup?.standbyKey; const nm = names.get(sk ?? '')?.name.split(' ').slice(1).join(' ') ?? '';
      if (o.callup?.phase !== 'callup_confirmed' && i.callup?.phase === 'callup_confirmed') say(`${nm} ${t('inbox.callup_confirmed', { eta: i.callup.eta ?? '' })}`);
      if (i.declinedBy.length > o.declinedBy.length) { const d = names.get(i.declinedBy[i.declinedBy.length - 1])?.name.split(' ').slice(1).join(' ') ?? ''; alert(`${d} cannot arrive. Request returned to inbox.`); }
    }
    if (p.readiness.level !== state.readiness.level) say(`Squadron readiness: ${t(`readiness.${state.readiness.level}`)}`);
  }, [state, names, say, alert]);
  useEffect(() => { if (conn === 'down') alert(`${t('conn.down')}. ${t('inbox.offline')}.`); }, [conn, alert]);

  const startCall = (key: string, mode: 'briefing' | 'callup', line: Line = 'operational') => {
    const w = openCallWindow(key, mode, line); // synchronous, inside the click
    if (!w) setToast({ text: t('call.popup_blocked'), retry: () => { setToast(null); startCall(key, mode, line); } });
    return !!w;
  };

  return (
    <>
      <a
        href="#crew-h"
        className="skip"
        onClick={e => {
          e.preventDefault();
          document.getElementById('crew-h')?.focus();
        }}
      >
        {t('app.skip')}
      </a>
      <TopBar state={state} conn={conn} reconnect={reconnect} names={names} onReset={() => setToast({ text: t('reset.done') })} onResetFail={() => setToast({ text: t('reset.failed') })} />
      <MissionStrip mission={mission} squadronReadiness={state?.readiness.level} />
      <HeroStrip state={state} />
      <main id="main" className="grid" tabIndex={-1}>
        <section className="panel" aria-labelledby="crew-h">
          <h2 id="crew-h" tabIndex={-1}>{t('crew.heading')}</h2>
          {state ? (
            <CrewBoard state={state} names={names} startCall={startCall} focusItem={id => inboxRef.current?.focusItem(id)} />
          ) : <Skeleton n={5} />}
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
      <footer className="page-footer">
        <div className="disclaimer" dir="ltr" lang="en">Developed by Jeen · Chat responses may contain errors. Verify before use.</div>
        {state?.meta.mode === 'mock' && <DemoBar />}
      </footer>
      {toast && <div className="toast" role="status"><span>{toast.text}</span>
        {toast.retry && <button className="sm btn-primary" onClick={toast.retry}>{t('inbox.retry')}</button>}
        <button className="sm" aria-label={t('close')} onClick={() => setToast(null)}><Icon name="x" /></button></div>}
    </>
  );
}

/** Mock mode only: a quiet, plain-Hebrew status bar instead of a "SIM" tag in the title. */
export function DemoBar() {
  return <div className="demo-bar"><span className="dot" aria-hidden="true" /><strong>{t('app.demo')}</strong><span>· {t('app.demo_note')}</span></div>;
}

/** Group counter "(n)": no inner spaces, number isolated for RTL (Rollo). */
export function Count({ n, muted }: { n: number; muted?: boolean }) {
  return <span className={`count${muted ? ' muted' : ''}`}>(<bdi>{n}</bdi>)</span>;
}

function Skeleton({ n }: { n: number }) {
  return <ul className="cards" role="list" aria-busy="true" aria-label={t('loading')}>{Array.from({ length: n }, (_, i) => <li key={i} className="card" style={{ blockSize: 72, opacity: .5 }} />)}</ul>;
}

/* ---------- Hero strip ---------- */
function HeroStrip({ state }: { state: ConsoleState | null }) {
  const c = state ? deriveHeroCounters(state) : null;
  const level = c?.readiness.level ?? 'ok';
  const label = c?.readiness.label ?? '…';
  const briefed = c?.briefed.briefed ?? 0;
  const total = c?.briefed.total ?? 0;
  const pendingReqs = c?.pendingRequests ?? 0;
  const inCall = c?.inCall ?? 0;
  const standbyAvail = c?.standbyAvailable ?? 0;
  const statusCls = level === 'ok' ? 'c-ok' : level === 'warn' ? 'c-warn' : 'c-danger';
  const readinessIcon = level === 'ok'
    ? <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20a10 10 0 0 0 0-20Zm-1.1 13.2l-3.1-3.1l1.4-1.4l1.7 1.7l4-4l1.4 1.4l-5.4 5.4Z" /></svg>
    : level === 'warn'
      ? <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M1 21h22L12 2 1 21Zm12-3h-2v-2h2v2Zm0-4h-2v-4h2v4Z" /></svg>
      : <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20a10 10 0 0 0 0-20Zm3.6 13.2l-1.4 1.4L12 13.4l-2.2 2.2l-1.4-1.4L10.6 12L8.4 9.8l1.4-1.4L12 10.6l2.2-2.2l1.4 1.4L13.4 12l2.2 2.2Z" /></svg>;
  return (
    <section className="hero" aria-labelledby="ready-h">
      <div className={`hero-status ${statusCls}`} role="group" aria-label={`${t('mission.readiness')}: ${label}`}>
        <div className="hero-icon">{readinessIcon}</div>
        <div>
          <div id="ready-h" className="hero-k">{t('mission.readiness')}:</div>
          <div className="hero-v">{label}</div>
        </div>
      </div>
      <div className="hero-counters" aria-label="Status counters">
        <div className="hero-m" role="group" aria-label={`Briefed: ${briefed} of ${total}`}>
          <div className="hero-n num">{briefed}/{total}</div>
          <div className="hero-l muted">Briefed</div>
        </div>
        <div className="hero-m" role="group" aria-label={`Pending: ${pendingReqs}`}>
          <div className={`hero-n num${pendingReqs > 0 ? ' c-cmd' : ''}`}>{pendingReqs}</div>
          <div className="hero-l muted">Pending</div>
        </div>
        <div className="hero-m" role="group" aria-label={`On call: ${inCall}`}>
          <div className="hero-n num">{inCall}</div>
          <div className="hero-l muted">On call</div>
        </div>
        <div className="hero-m" role="group" aria-label={`Standby: ${standbyAvail}`}>
          <div className="hero-n num">{standbyAvail}</div>
          <div className="hero-l muted">Standby</div>
        </div>
      </div>
    </section>
  );
}

/* ---------- TopBar ---------- */
export function TopBar({ state, conn, reconnect, onReset, onResetFail, names }: { state: ConsoleState | null; conn: Conn; reconnect: () => void; onReset: () => void; onResetFail: () => void; names: Names }) {
  const now = useNow(30000);
  const dlg = useRef<HTMLDialogElement>(null); const resetBtn = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const badge =
    state?.meta.mode === 'mock' ? { cls: 'demo', text: t('app.demo') }
      : conn === 'live' ? { cls: 'live', text: t('conn.live') }
        : conn === 'connecting' || conn === 'reconnecting' ? { cls: 'warn', text: t('conn.reconnecting') }
          : { cls: 'down', text: t('conn.down') };
  const doReset = async () => {
    setBusy(true);
    try { await post('/api/reset'); dlg.current?.close(); onReset(); document.getElementById('crew-h')?.focus(); }
    catch { onResetFail(); } finally { setBusy(false); }
  };
  void names;
  const canReset = state?.meta.resetEnabled ?? true;
  return (
    <>
      <header className="top">
        <div className="top-title">
          <JeenLogo size={28} />
          <span className="vdiv" aria-hidden="true" />
          <img className="brand" src="/brand/idf-placeholder.svg" alt="" aria-hidden="true" height={28} width={120} />
          <div className="top-hgroup">
            <div className="top-h1row">
              <h1>{t('app.title')}</h1>
              <span className={`tag ${badge.cls}`} role="status" aria-live="polite" aria-atomic="true">{badge.text}</span>
            </div>
            <span className="sub-title">{t('app.product')}</span>
          </div>
        </div>
        <span className="spacer" />
        <time className="muted" aria-hidden="true">{hhmm(new Date(now).toISOString())}</time>
        {conn === 'down' && <button className="sm" onClick={reconnect}>{t('conn.retry')}</button>}
        {/* Disabled-but-focusable in live mode without MBC_ALLOW_LIVE_RESET (UX-SPEC: no raw 403). */}
        <button ref={resetBtn} className="btn-secondary" aria-disabled={!canReset} aria-describedby={canReset ? undefined : 'reset-off'}
          title={canReset ? undefined : t('reset.disabled_live')} onClick={() => { if (canReset) dlg.current?.showModal(); }}><Icon name="reset" />{t('reset.button')}</button>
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
      <div className="top-grad" aria-hidden="true" />
    </>
  );
}

const urgentText = (name: string, n: number | undefined) => t('alert.unbriefed.urgent', { name, n: n ?? '' });
/* ---------- Crew ---------- */
const S16 = ({ children }: { children: ReactNode }) => <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16">{children}</svg>;
const ICON = {
  empty: <S16><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" /></S16>,
  dot: <S16><circle cx="8" cy="8" r="5" fill="currentColor" /></S16>,
  hourglass: <S16><path fill="currentColor" d="M4 1h8v2c0 1.5-1.2 2.7-2.7 3L9 6.1V7l.3.1C10.8 7.3 12 8.5 12 10v2H4v-2c0-1.5 1.2-2.7 2.7-3L7 7V6.1L6.7 6C5.2 5.7 4 4.5 4 3V1Zm2 2c0 .7.6 1.3 1.3 1.4L8 4.6l.7-.2C9.4 4.3 10 3.7 10 3H6Zm4 8c0-.7-.6-1.3-1.3-1.4L8 9.4l-.7.2C6.6 9.7 6 10.3 6 11h4Z"/></S16>,
  pause: <S16><path fill="currentColor" d="M4.5 3h2v10h-2V3Zm5 0h2v10h-2V3Z" /></S16>,
  wave: <S16><path fill="currentColor" d="M3 10V6h2v4H3Zm4 2V4h2v8H7Zm4-1V5h2v6h-2Z" /></S16>,
  check: <S16><path fill="currentColor" d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Zm-.8 9.2L4.8 7.8l1.4-1.4l1 1l2.6-2.6l1.4 1.4l-4 4Z" /></S16>,
  swap: <S16><path fill="currentColor" d="M4.5 3.5h6.2L9.3 2.1l1.4-1.4L14.4 4.4l-3.7 3.7l-1.4-1.4l1.4-1.4H4.5v-2Zm7 9H5.3l1.4 1.4l-1.4 1.4L1.6 11.6l3.7-3.7l1.4 1.4l-1.4 1.4h6.2v2Z"/></S16>,
  triangle: <S16><path fill="currentColor" d="M8 1.5L15 14H1L8 1.5Zm1 9.5H7v2h2v-2Zm0-6H7v5h2V5Z"/></S16>,
  bolt: <S16><path fill="currentColor" d="M9.5 1L3 9h4l-1 6l6.5-8H9.3l.2-6Z" /></S16>,
} as const;

type StartCall = (k: string, m: 'briefing' | 'callup', line?: Line) => boolean;

function CrewEmpty() {
  return <p className="muted crew-none">{t('crew.empty.line')} <a href="#/documents">{t('crew.empty.link')}</a></p>;
}

export function RiskChip({ risks }: { risks: Risk[] | undefined }) {
  const crit = (risks ?? []).filter(r => r.severity === 'critical').length;
  const warn = (risks ?? []).filter(r => r.severity === 'warning').length;
  if (crit + warn === 0) return null;
  return (
    <a className={`pill ${crit > 0 ? 'c-danger' : 'c-warn'} ms-risks num`} href="#/intel" aria-label={`Risks: ${crit} critical, ${warn} warning. Mission intel`}>
      <Icon name={crit > 0 ? 'x' : 'alert'} size={14} />
      Risks: <span className="sev-crit"><Icon name="x" size={12} /> {crit} critical</span> · <span className="sev-warn"><Icon name="alert" size={12} /> {warn} warning</span>
    </a>
  );
}

function MissionStrip({ mission, squadronReadiness }: { mission: ReturnType<typeof useMissionState>['mission']; squadronReadiness?: string }) {
  const m = mission?.mission;
  const pub = mission?.published;
  const wx = mission?.weather;
  const readiness = mission?.readiness;
  if (!m && !pub) return null;
  const np = t('crew.not_provided');
  const lvl = readiness?.level;
  const lvlCls = lvl === 'ready' ? 'ok' : lvl === 'warnings' ? 'warn' : 'danger';
  const lvlLabel = lvl === 'ready' ? t('docs.readiness.ready') : lvl === 'warnings' ? t('docs.readiness.warnings') : t('docs.readiness.blocked');
  return (
    <section className="mission-strip" aria-label="Mission status">
      {m && (
        <>
          <div className="ms-title">
            <span className="ms-code mono">{m.id}</span>
            <strong className="ms-name">{m.name || np}</strong>
          </div>
          <dl className="ms-facts">
            <div><dt>{t('mission.takeoff')}</dt><dd className="num">{m.takeoff ?? np}</dd></div>
            <div><dt>{t('mission.report_label')}</dt><dd className="num">{m.reportTime ?? np}</dd></div>
            <div><dt>{t('mission.base_label')}</dt><dd>{m.base.name}</dd></div>
          </dl>
        </>
      )}
      <div className="ms-chips">
        <span className="pill c-muted ms-pkg num">
          <Icon name="clipboard" size={14} />
          {pub ? t('mission.header.package', { n: pub.version, time: hhmm(pub.at) }) : t('mission.header.not_published')}
        </span>
        {readiness && (
          <a className={`pill c-${lvlCls}`} href="#/documents" aria-label={`${t('mission.readiness')}: ${lvlLabel}. ${t('nav.documents')}`}>
            <Icon name={lvl === 'ready' ? 'check' : lvl === 'warnings' ? 'alert' : 'x'} size={14} />
            {t('mission.readiness')}: {lvlLabel}
          </a>
        )}

        {wx?.ok ? (
          <span className="pill c-info num" title={wx.summary}>
            {t('mission.weather')}: {wx.tempC != null ? `${Math.round(wx.tempC)}°C` : '—'}{wx.windKt != null ? ` · ${wx.windDirDeg != null ? `${Math.round(wx.windDirDeg)}° ` : ''}${Math.round(wx.windKt)} kt` : ''}
          </span>
        ) : squadronReadiness ? null : (
          <span className="pill c-muted">{t('docs.weather.unavailable')}</span>
        )}
      </div>
    </section>
  );
}

const natCmp = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
const CREW_ROLE_ORDER = ['pilot', 'navigator'];
const STANDBY_ROLE_ORDER = ['navigator', 'pilot'];
const roleRank = (role: string, order: string[]) => { const i = order.indexOf(role); return i < 0 ? order.length : i; };

export function CrewBoard({ state, names, startCall, focusItem }: { state: ConsoleState; names: Names; startCall: StartCall; focusItem: (id: string) => void }) {
  const r = state.readiness;
  const notCalled = r.notBriefed.map(k => names.get(k)?.name ?? k);
  const urgent = r.urgentNotBriefed;
  const prevUrgent = useRef(false); const { say } = useAnnounce();
  useEffect(() => { if (urgent && !prevUrgent.current) say(urgentText(names.get(urgent.key)?.name ?? '', urgent.etaMin)); prevUrgent.current = !!urgent; }, [urgent, names, say]);
  // Groups come from the published roster (callsign + aircraft), never hard-coded.
  const groups = [...new Map(state.crew.filter(c => c.member.role !== 'commander' && c.member.callsign).map(c => [c.member.callsign!, c.member.aircraft ?? ''] as const)).entries()]
    .sort((a, b) => natCmp(a[0], b[0]));
  const inGroup = (cs: string) => state.crew.filter(c => c.member.callsign === cs && c.member.role !== 'commander').sort((a, b) => roleRank(a.member.role, CREW_ROLE_ORDER) - roleRank(b.member.role, CREW_ROLE_ORDER) || natCmp(a.member.name, b.member.name));
  const command = state.crew.filter(c => c.member.role === 'commander').sort((a, b) => natCmp(a.member.name, b.member.name));
  return (
    <>
      {notCalled.length > 0 && <div className={`banner${urgent ? ' urgent' : ''}`}>
        <p><Icon name="alert" />{urgent ? urgentText(names.get(urgent.key)?.name ?? '', urgent.etaMin) : t('alert.unbriefed', { n: notCalled.length, names: notCalled.join(', ') })}</p>
        <button className="btn-call" onClick={() => startCall(r.notBriefed[0], 'briefing')} aria-label={`${t('alert.call_next')}: ${notCalled[0]}`}>{t('alert.call_next')}</button>
      </div>}
      {groups.map(([cs, ac]) => (
        <div key={cs}>
          <h3 className="group-h">{cs} · <bdi className="mono">{ac}</bdi></h3>
          <ul className="cards" role="list">{inGroup(cs).map(c => <CrewCard key={c.member.key} c={c} state={state} startCall={startCall} focusItem={focusItem} />)}</ul>
        </div>
      ))}
      {state.crew.length === 0 ? <CrewEmpty /> : <>
      <h3 className="group-h">{t('group.command')}</h3>
      <ul className="cards" role="list">{command.map(c => <CrewCard key={c.member.key} c={c} state={state} startCall={startCall} focusItem={focusItem} />)}</ul>
      </>}
    </>
  );
}

type CrewExtras = CrewState & { line?: Line; access?: 'full' | 'logistics' | 'none' };

/** Start-call button for crew: opens an inline line picker inside the card (never clipped by the panel's scroll box). */
function LineCallButton({ name, open, onToggle }: { name: string; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="btn-call" aria-expanded={open} aria-controls={`line-pick-${name.replace(/\W+/g, '-')}`} onClick={onToggle} aria-label={`${t('crew.call')} ${name}`}>
      <Icon name="phone" />{t('crew.call')}
    </button>
  );
}
function LinePicker({ name, onPick, onClose }: { name: string; onPick: (line: Line) => void; onClose: () => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const opts: [Line, Key, string][] = [['operational', 'crew.call.line_operational', 'Full briefing after PIN'], ['civilian', 'crew.call.line_civilian', 'Logistics only'], ['unknown', 'crew.call.line_unknown', 'Logistics only']];
  return (
    <div className="line-pick" id={`line-pick-${name.replace(/\W+/g, '-')}`} role="group" aria-label={t('crew.call.line_menu')} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <p className="line-pick-h"><span>{t('crew.call.line_menu')}</span><button type="button" className="link" onClick={onClose}>Cancel</button></p>
      <div className="line-pick-opts">
        {opts.map(([line, key, hint], i) => (
          <button key={line} ref={i === 0 ? first : undefined} type="button" className={`line-opt${i === 0 ? ' primary' : ''}`} onClick={() => onPick(line)}>
            <span className="line-opt-t"><Icon name="phone" size={14} />{t(key)}</span>
            <span className="line-opt-h">{hint}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function CrewCard({ c, state, startCall, focusItem }: { c: CrewExtras; state: ConsoleState; startCall: StartCall; focusItem: (id: string) => void }) {
  const m = c.member; const cmd = m.role === 'commander';
  const [opening, setOpening] = useState(false);
  const [flash, setFlash] = useState(false); const prevStatus = useRef(c.status);
  useEffect(() => { if (prevStatus.current !== c.status) { setFlash(true); const x = setTimeout(() => setFlash(false), 650); prevStatus.current = c.status; return () => clearTimeout(x); } }, [c.status]);
  const calls = useRef(c.activeCalls);
  useEffect(() => { if (c.activeCalls > calls.current) setOpening(false); calls.current = c.activeCalls; }, [c.activeCalls]);
  const view = c.activeCalls && c.awaitingId ? { cls: 'c-warn', icon: ICON.hourglass, label: t('crew.awaiting_id') }
    : c.onHold && c.activeCalls ? { cls: 'c-info', icon: ICON.pause, label: t('crew.on_hold'), tint: true }
      : c.status === 'not_called' ? { cls: 'c-muted', icon: ICON.empty, label: t('crew.status.not_called') }
        : c.status === 'in_call' ? { cls: 'c-info', icon: ICON.wave, label: t('crew.status.in_call'), tint: true }
          : c.status === 'briefed' ? { cls: 'c-ok', icon: ICON.check, label: t('crew.status.briefed') }
            : { cls: 'c-muted', icon: ICON.swap, label: t('crew.status.replaced') };
  const replaced = c.status === 'replaced';
  const inCall = c.activeCalls > 0 || c.status === 'in_call';
  const coveredCount = c.topics.filter(x => x.covered).length;
  const topicSummary = `Topics: ${coveredCount} of ${c.topics.length} covered`;
  const flashTint = view.cls === 'c-ok' ? 'var(--ok-tint)'
    : view.cls === 'c-warn' ? 'var(--warn-tint)'
      : view.cls === 'c-danger' ? 'var(--danger-tint)'
        : view.cls === 'c-info' ? 'var(--info-tint)'
          : 'var(--raised)';
  const [picking, setPicking] = useState(false);
  const onCall = (line: Line = 'operational') => { setPicking(false); if (startCall(m.key, 'briefing', line)) { setOpening(true); setTimeout(() => setOpening(false), 4000); } };
  const access = c.access;
  const lineUsed = c.line;
  const sub = [roleOf(m), m.formationLead ? 'Formation lead' : null, m.callsign].filter(Boolean).join(' · ');
  return (
    <li className={`card${cmd ? ' cmd' : ''}${flash ? ' flash' : ''}${inCall ? ' in-call' : ''}`} style={flash ? ({ ['--flash' as any]: flashTint } as any) : undefined}>
      <div className="card-row">
        {inCall && <span className="crew-wave" aria-hidden="true">{ICON.wave}</span>}
        <h4 className={`grow${replaced ? ' strike' : ''}`}>{m.name}</h4>
        <span className={`pill ${view.cls}${view.tint ? ' tint' : ''}`}>{view.icon}{view.label}</span>
        {cmd ? (
          <button type="button" className="btn-secondary" onClick={() => onCall('operational')} disabled={opening} aria-busy={opening} aria-label={`${t('crew.call')} ${m.name}`}>
            {opening ? <><span className="spin" aria-hidden="true" />{t('crew.call.opening')}</> : <><Icon name="phone" />{t('crew.call')}</>}
          </button>
        ) : (
          opening ? <button type="button" className="btn-call" disabled aria-busy="true"><span className="spin" aria-hidden="true" />{t('crew.call.opening')}</button>
            : <LineCallButton name={m.name} open={picking} onToggle={() => setPicking(p => !p)} />
        )}
      </div>
      <div className="card-row sub">
        <span className="grow">{sub}{m.aircraft && <> · <bdi className="mono">{m.aircraft}</bdi></>} · <bdi className="mono" dir="ltr">{m.key}</bdi></span>
        {lineUsed && <span className="pill c-info"><Icon name="phone" size={12} />{lineLabel(lineUsed)}</span>}
        {access && <span className={`pill ${access === 'full' ? 'c-ok' : access === 'logistics' ? 'c-warn' : 'c-muted'}`}><Icon name={access === 'full' ? 'check' : access === 'logistics' ? 'alert' : 'x'} size={12} />{t((`crew.access.${access}`) as Key)}</span>}
        {c.etaMin !== undefined && <span className="num">{c.etaMin < 5 ? t('crew.eta.arrived') : t('crew.eta', { n: c.etaMin })}</span>}
      </div>
      {picking && !cmd && <LinePicker name={m.name} onPick={onCall} onClose={() => setPicking(false)} />}
      {!cmd && c.topics.length > 0 && <div className="topic-dots" role="group" aria-label={topicSummary}>
        <span className="sr-only">{topicSummary}</span>
        {c.topics.map(x => <span key={x.name} className={`topic-dot ${x.covered ? 'on' : 'off'}`} title={x.name} aria-hidden="true" />)}
      </div>}
    </li>
  );
}

/* ---------- Inbox ---------- */
const FORWARD_TO = [t('forward.agam'), t('forward.flight_surgeon'), t('forward.intel')];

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
    const inProgress = state.inbox.filter(i => i.group === 'in_progress'); // approved, waiting for the standby's arrival (§7)
    const pending = state.inbox.filter(i => i.group !== 'in_progress' && showInPending(i)); const done = state.inbox.filter(i => i.group !== 'in_progress' && !showInPending(i));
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
        <h2 id="inbox-h" tabIndex={-1}>{t('inbox.heading')} <Count n={state.readiness.pending} muted /></h2>
        {conn === 'down' && <p className="err" role="status">{t('inbox.offline')}. Retrying… {updatedAt && <>Last update <time>{hhmm(updatedAt.toISOString())}</time></>}</p>}
        <div role="tablist" aria-label={t('inbox.heading')} className="tabs" onKeyDown={onTabKey}>
          {tabs.map(([k, label, n]) => <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls="inbox-panel" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{label} <Count n={n} /></button>)}
        </div>
        <div id="inbox-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {list.length === 0 ? <p className="muted">{tab === 'pending' ? t('inbox.empty') : t('inbox.done_empty')}</p>
            : <ul className="cards" role="list">{list.map(i => <InboxCard key={i.id} i={i} seq={seq.get(i.id) ?? 0} names={names} state={state} now={now} offline={conn === 'down'} startCall={startCall} onFocusIn={() => setFocusInside(i.id)} onFocusOut={() => setFocusInside(f => (f === i.id ? null : f))} />)}</ul>}
          {tab === 'pending' && inProgress.length > 0 && <InProgress items={inProgress} names={names} state={state} startCall={startCall} now={now} />}
        </div>
      </>
    );
  });

/** Group "בתהליך" (VOICE-COPY-v6 §7): approved replacements waiting for the standby's arrival. Muted, no decision buttons. */
const pendingCta: { id: string | null } = { id: null };
export function CallCta({ i, sb, startCall, now = Date.now() }: { i: InboxItem; sb: StandbyState; startCall: (k: string, m: 'briefing' | 'callup') => boolean; now?: number }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (pendingCta.id === i.id) { pendingCta.id = null; requestAnimationFrame(() => ref.current?.focus()); } }, [i.id]);
  return <button ref={ref} className="btn-secondary" onClick={() => startCall(sb.member.key, 'callup')}><Icon name="phone" />{t(callAgain(i.callup, sb, now) ? 'inbox.call_again' : 'inbox.call_replacement', { name: sb.member.name })}</button>;
}
export function InProgress({ items, names, state, startCall, now = Date.now() }: { items: InboxItem[]; names: Names; state: ConsoleState; startCall: (k: string, m: 'briefing' | 'callup') => boolean; now?: number }) {
  return <>
    <h3 id="inprog-h" className="sub">{t('inbox.in_progress')} <Count n={items.length} /></h3>
    <ul className="cards" role="list" aria-labelledby="inprog-h">{items.map(i => {
      const c = i.callup!; const sb = names.get(c.standbyKey)?.name ?? c.standbyKey; const who = names.get(i.crewKey)?.name ?? i.crewKey;
      return <li key={i.id} id={`item-${i.id}`} data-req={i.id} tabIndex={-1} className="item st-in_progress muted" aria-labelledby={`item-${i.id}-h`}>
        <div className="card-row"><h4 id={`item-${i.id}-h`} className="grow">{sb} <span className="sr-only">· from {who}</span></h4>
          {c.phase === 'late' && c.eta
            ? <span className="pill c-warn"><Icon name="clock" size={14} /> <Icon name="alert" size={14} /> {t('inbox.callup_late', { eta: c.eta, target: c.target })}</span>
            : <span className="pill c-warn"><Icon name="clock" size={14} /> {t('inbox.callup_pending')} <bdi className="mono">{c.target}</bdi></span>}
          {noAnswer(c, now) && <span className="pill c-warn"><Icon name="clock" size={14} /> <Icon name="alert" size={14} /> {t('inbox.no_answer')}</span>}
        </div>
        <div className="sub">{t('inbox.from', { name: who, callsign: names.get(i.crewKey)?.callsign ?? '' })}</div>
        {(() => { const s = state.standby.find(x => x.member.key === c.standbyKey); return s && s.status !== 'in_callup' ? <CallCta i={i} sb={s} startCall={startCall} now={now} /> : null; })()}
      </li>;
    })}</ul>
  </>;
}

export function InboxCard({ i, seq, names, state, now, offline, startCall, onFocusIn, onFocusOut }: { i: InboxItem; seq: number; names: Names; state: ConsoleState; now: number; offline: boolean; startCall: (k: string, m: 'briefing' | 'callup') => boolean; onFocusIn: () => void; onFocusOut: () => void }) {
  const [sending, setSending] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [failed, setFailed] = useState<null | (() => void)>(null);
  const [mode, setMode] = useState<null | 'reject' | 'forward' | 'reply'>(null);
  const [text, setText] = useState('');
  const ctaRef = useRef<HTMLButtonElement>(null);
  const [focusReq, setFocusReq] = useState<null | 'after' | 'cta'>(null);
  const who = names.get(i.crewKey); const whoName = who?.name ?? i.crewKey;
  const repl = i.suggestedReplacement ? state.standby.find(s => s.member.key === i.suggestedReplacement) : undefined;
  const send = (action: 'approve' | 'reject' | 'forward' | 'answer', extra: { note?: string; to?: string } = {}) => {
    if (offline || sending) return;
    const run = async () => {
      const immediateFocus = action !== 'approve' && mode !== null;
      if (immediateFocus) { setMode(null); setFocusReq('after'); }
      setSending(action); setSentAt(Date.now()); setFailed(null);
      try {
        await post('/api/decisions', { requestId: i.id, action, ...extra });
        if (action === 'approve' && repl) pendingCta.id = i.id; // v6: the card moves to "בתהליך": its call CTA takes focus there
        if (action === 'approve' && repl) setFocusReq('cta'); // focus moves to the call-up CTA once it's rendered
        else if (!immediateFocus) setFocusReq('after'); // once the acted-on buttons are gone, move focus immediately (never to <body>)
      }
      catch { setFailed(() => run); } finally { setSending(null); }
    };
    run();
  };
  useLayoutEffect(() => {
    if (!sending) return;
    let alive = true;
    const ensure = () => {
      if (!alive) return;
      const ae = document.activeElement as HTMLElement | null;
      if (ae && ae.tagName.toLowerCase() !== 'body') return;
      const root = document.getElementById(`item-${i.id}`);
      const btn = root?.querySelector<HTMLButtonElement>('button[aria-busy="true"], .actions button, .menu button, button');
      btn?.focus();
    };
    // Some browsers drop focus to <body> on React re-commit while a focused button is "busy".
    // Re-check briefly during the in-flight period so focus never becomes <body>.
    ensure();
    const hs = [0, 30, 80, 150, 300, 600].map(ms => setTimeout(ensure, ms));
    return () => { alive = false; hs.forEach(clearTimeout); };
  }, [sending, i.id]);
  useLayoutEffect(() => {
    if (focusReq !== 'after') return;
    focusAfterDecision(i.id);
    setFocusReq(null);
  }, [focusReq, i.id]);
  useLayoutEffect(() => {
    if (focusReq !== 'cta') return;
    // "Approved" is rendered only from channel state (i.decision), never from the HTTP response.
    if (i.status === 'approved' && repl && repl.status !== 'called' && ctaRef.current) { ctaRef.current.focus(); setFocusReq(null); return; }
    // If the CTA won't render, fall back to the normal focus rule.
    if (i.decision && (!repl || repl.status === 'called')) { focusAfterDecision(i.id); setFocusReq(null); }
  }, [focusReq, i.decision, i.status, i.id, repl?.status]);
  const time = i.decision ? hhmm(i.decision.at) : '';
  const decided = i.decision && ({
    approved: t('inbox.approved', { time, name: whoName }), rejected: t('inbox.rejected', { time }),
    forwarded: `${t('inbox.forwarded', { time })}${i.decision.note ? ` · ${i.decision.note}` : ''}`, answered: t('inbox.answered', { time }), pending: '',
    misrouted: t('inbox.misrouted', { to: i.decision.crewKey }),
  })[i.status];
  const disabled = !!sending || offline;
  const acceptEta = () => {
    const run = async () => {
      setSending('accept_eta'); setSentAt(Date.now()); setFailed(null);
      try { await post('/api/accept-eta', { requestId: i.etaFor, eta: i.lateEta!.eta }); requestAnimationFrame(() => focusAfterDecision(i.id)); }
      catch { setFailed(() => run); } finally { setSending(null); }
    };
    run();
  };
  // Slow path (UX-SPEC 3a): after 10 s "waiting for the channel", after 30 s a muted note. No retry until the server itself fails.
  const waited = sending ? now - sentAt : 0;
  const busy = (a: string, label: string) => sending === a ? <><span className="spin" aria-hidden="true" />{waited > 10000 ? t('inbox.waiting_channel') : t('inbox.sending')}</> : label;
  return (
    <li id={`item-${i.id}`} data-req={i.id} title={i.id} tabIndex={-1} className={`item kind-${i.kind} st-${i.status}`} onFocus={onFocusIn} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) onFocusOut(); }}
      aria-labelledby={`item-${i.id}-h`}>
      <div className="card-row">
        <h3 id={`item-${i.id}-h`} className="grow"><Icon name={i.kind === 'request' ? 'clipboard' : 'help'} />
          <bdi>{t(i.kind === 'request' ? 'inbox.seq_request' : 'inbox.seq_question', { n: seq })}</bdi>{i.type && ` · ${i.type}`} <span className="sr-only">from {whoName}</span></h3>
        {/high/i.test(i.urgency) && <span className="pill c-danger">{ICON.triangle}{t('inbox.urgent')}</span>}
        <time dateTime={i.at} title={hhmmss(i.at)} className="sub">{ago(i.at, now)}</time>
      </div>
      {i.suggestedReplacement !== undefined && (repl
        ? <div className="repl"><span className="label">{t('inbox.replacement')}: </span>{repl.member.name} · {roleOf(repl.member)}{repl.member.availableAt && <> · Report <time>{repl.member.availableAt}</time></>}</div>
        : <div className="repl c-warn">{t('inbox.no_standby')}</div>)}
      <div className="sub">{t('inbox.from', { name: whoName, callsign: who?.callsign ?? '' })}</div>
      <blockquote>"{i.text}"</blockquote>
      {decided && <p className={i.status === 'rejected' || i.status === 'misrouted' ? 'c-danger' : 'c-ok'} style={{ margin: 0 }}>{decided}{i.decision?.note && i.status !== 'forwarded' && ` · ${i.decision.note}`}{i.delivered && <> · <span className="pill c-ok"><Icon name="check" size={14} /> {t('inbox.delivered')}</span></>}</p>}
      {i.status === 'approved' && repl && repl.status !== 'called' &&
        <button ref={ctaRef} className="btn-call" onClick={() => startCall(repl.member.key, 'callup')}><Icon name="phone" />{t('inbox.call_replacement', { name: repl.member.name })}</button>}
      {i.declinedBy.length > 0 && i.status === 'pending' && <span className="pill c-danger"><Icon name="x" size={14} /> {t('inbox.declined')}</span>}
      {i.callup?.phase === 'callup_confirmed' && <span className="pill c-ok"><Icon name="check" size={14} /> {names.get(i.callup.standbyKey)?.name} {t('inbox.callup_confirmed', { eta: i.callup.eta ?? '' })}</span>}
      {i.etaFor && i.status === 'pending' && <div className="actions">
        {i.lateEta ? <button className="btn-approve" disabled={disabled} aria-busy={sending === 'accept_eta'} onClick={acceptEta}>{busy('accept_eta', t('inbox.accept_eta', { eta: i.lateEta.eta }))}</button>
          : <p className="muted" style={{ margin: 0 }}>{t('inbox.no_eta')}</p>}
      </div>}
      {i.status === 'pending' && !i.etaFor && <>
        {mode === null && <div className="actions">
          {i.kind === 'request' ? <>
            <button className="btn-approve" aria-disabled={disabled} aria-busy={sending === 'approve'} onClick={() => send('approve')} aria-label={`${t('inbox.approve')} ${whoName}`} title={offline ? t('inbox.offline') : undefined}>{busy('approve', t('inbox.approve'))}</button>
            <button className="btn-outline-danger" aria-disabled={disabled} onClick={() => { if (!disabled) { setMode('reject'); setText(''); } }} aria-label={`${t('inbox.reject')} ${whoName}`}><Icon name="x" size={14} /> {t('inbox.reject')}</button>
          </> : <button className="btn-primary" aria-disabled={disabled} onClick={() => { if (!disabled) { setMode('reply'); setText(''); } }} aria-label={`${t('inbox.reply')} ${whoName}`}>{t('inbox.reply')}</button>}
          <button aria-disabled={disabled} onClick={() => { if (!disabled) setMode('forward'); }} aria-label={`${t('inbox.forward')} ${whoName}`}><Icon name="forward" />{t('inbox.forward')}</button>
        </div>}
        {(mode === 'reject' || mode === 'reply') && <form className="actions" onSubmit={e => { e.preventDefault(); send(mode === 'reject' ? 'reject' : 'answer', { note: text.trim() || undefined }); }}
          onKeyDown={e => { if (e.key === 'Escape') setMode(null); }}>
          <label style={{ inlineSize: '100%' }}>{mode === 'reject' ? t('inbox.reject_reason') : t('inbox.reply_label')}
            <textarea autoFocus rows={2} value={text} onChange={e => setText(e.target.value)} required={mode === 'reply'} maxLength={500} /></label>
          <button type="submit" className={mode === 'reject' ? 'btn-reject' : 'btn-primary'} aria-disabled={disabled} aria-busy={!!sending}>{busy(mode === 'reject' ? 'reject' : 'answer', mode === 'reject' ? t('inbox.send_reject') : t('inbox.send_reply'))}</button>
          <button type="button" onClick={() => setMode(null)}>{t('inbox.cancel')}</button>
        </form>}
        {mode === 'forward' && <div className="menu" role="group" aria-label={t('inbox.forward')} onKeyDown={e => { if (e.key === 'Escape') setMode(null); }}>
          {FORWARD_TO.map((to, n) => <button key={to} autoFocus={n === 0} aria-disabled={disabled} aria-busy={sending === 'forward'} onClick={() => send('forward', { to: to.replace(/^To /i, '') })}>{busy('forward', to)}</button>)}
          <button onClick={() => setMode(null)}>{t('inbox.cancel')}</button>
        </div>}
        {sending && waited > 30000 && <p className="muted" style={{ margin: 0 }}>{t('inbox.slow_flow')}</p>}
        {failed && <p className="err" role="alert">{t('inbox.failed')} <button className="sm" onClick={failed}>{t('inbox.retry')}</button></p>}
      </>}
    </li>
  );
}

/* ---------- Standby ---------- */
export function StandbyPanel({ standby, names, startCall }: { standby: StandbyState[]; names: Names; startCall: (k: string, m: 'briefing' | 'callup') => boolean }) {
  if (!standby.length) return <p className="muted">{t('standby.empty')}</p>;
  const sorted = [...standby].sort((a, b) => roleRank(a.member.role, STANDBY_ROLE_ORDER) - roleRank(b.member.role, STANDBY_ROLE_ORDER) || natCmp(a.member.name, b.member.name));
  return <ul className="cards" role="list">{sorted.map(s => {
    const m = s.member; const replaces = s.replacesKey ? names.get(s.replacesKey) : undefined;
    const assigned = { cls: 'c-warn', icon: ICON.swap, label: t('standby.assigned', { name: replaces ? `${replaces.name} · ${replaces.callsign ?? ''}` : '' }) };
    const st = s.status !== 'in_callup' && s.awaitingId && !s.callup ? { cls: 'c-warn', icon: ICON.hourglass, label: t('crew.awaiting_id') }
      : s.callup ? { cls: 'c-accent', icon: ICON.bolt, label: t('standby.called') } // only from the channel's "הקפצה מכוננות" record
        : {
          available: { cls: 'c-ok', icon: ICON.dot, label: t('standby.available') },
          assigned,
          in_callup: { cls: 'c-info', icon: ICON.wave, label: t('standby.in_callup'), tint: true },
          called: assigned,
        }[s.status];
    const primary = s.status === 'assigned';
    return <li key={m.key} className="card">
      <div className="card-row"><h3 className="grow">{m.name}</h3><span className={`pill ${st.cls}${(st as any).tint ? ' tint' : ''}`}>{st.icon}{st.label}</span></div>
      <div className="sub">{roleOf(m)}{m.qualifications?.length ? ` · ${m.qualifications.join(', ')}` : ''}</div>
      {m.availableAt && <div className="sub">{t('standby.report', { time: '' })}<time>{m.availableAt}</time></div>}
      <div><button className={primary ? 'btn-call' : ''} onClick={() => startCall(m.key, 'callup')} aria-label={`${t('standby.call')} ${m.name}`}><Icon name="phone" />{t('standby.call')}</button></div>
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
        {log === null ? <p className="muted">{t('loading')}</p> : rows.length === 0 ? <p className="muted">{t('log.empty')}</p> :
          <div role="log" aria-live="off"><ol role="list">{rows.flatMap(e => {
            const req = (id?: string | null) => id && seq.has(id) ? <> · <bdi data-req={id} title={id}>{t('inbox.request')} #{seq.get(id)}</bdi></> : null;
            const tm = <time className="muted" dateTime={e.at}>{hhmmss(e.at)}</time>;
            if (e.kind === 'turn') return [
              <li key={e.id + 'q'}>{tm}<span>{who(e.crewKey)} › "{e.question}״</span></li>,
              <li key={e.id + 'a'} className="agent"><span>Agent › {e.answer.slice(0, 220)}{e.answer.length > 220 ? '…' : ''}</span></li>];
            if (e.kind === 'request') return [<li key={e.id + 'r'}>{tm}<span className="pill c-warn">{t('log.request_pill')}</span><span>{who(e.crewKey)}{req(e.id)} · {e.text}</span></li>];
            if (e.kind === 'question') return [<li key={e.id + 'o'}>{tm}<span className="pill c-info">{t('log.question_pill')}</span><span>{who(e.crewKey)} · {e.text}</span></li>];
            if (e.kind === 'decision') return [<li key={e.id} className="decision">{tm}<span className="pill c-cmd">{t('log.decision_pill')}</span><span>{who(e.crewKey)}{req(e.reqId)} · {e.status}{e.note && ` · ${e.note}`}</span></li>];
            if (e.kind === 'arrival') return [<li key={e.id} className="decision">{tm}<span className="pill c-info">{t('log.arrival_pill')}</span><span>{who(e.crewKey)}{req(e.reqId)} · {e.status}{e.eta && e.eta !== '-' && <> · <bdi className="mono">{e.eta}</bdi></>}</span></li>];
            if (e.kind === 'callup') return [<li key={e.id} className="decision">{tm}<span className="pill c-ok">{t('log.callup_pill')}</span><span>{who(e.crewKey)} replacing {who(e.replaces)}{req(e.reqId)}{e.reportAt && ` · report ${e.reportAt}`}</span></li>];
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
