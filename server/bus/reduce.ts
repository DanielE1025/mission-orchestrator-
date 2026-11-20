import type { CrewMember } from '../config.js';
import type { BusEvent, CallupRec, DecisionRec, QuestionRec, RequestRec, Turn } from './types.js';

/** misrouted: a decision for this REQ was recorded with a target other than the requester (the flow/LLM wrote the wrong ⟦key⟧). */
export type ItemStatus = 'pending' | 'approved' | 'rejected' | 'forwarded' | 'answered' | 'misrouted';
export type CrewStatus = 'not_called' | 'in_call' | 'briefed' | 'replaced';
export type StandbyStatus = 'available' | 'assigned' | 'in_callup' | 'called';

export interface InboxItem {
  id: string; kind: 'request' | 'question'; at: string; crewKey: string;
  type: string; urgency: string; text: string; status: ItemStatus;
  decision?: DecisionRec; delivered: boolean;
  /** Standby member suggested for a personnel request; null = role has no free standby. */
  suggestedReplacement?: string | null; replacesKey?: string;
}
export interface CrewState {
  member: CrewMember; status: CrewStatus; onHold: boolean; activeCalls: number;
  /** An open call with no briefing record for this key since it started: identification not proven by the channel. */
  awaitingId: boolean;
  topics: { name: string; covered: boolean }[]; turns: number; lastTurnAt?: string;
  etaMin?: number; flags: string[];
}
export interface StandbyState { member: CrewMember; status: StandbyStatus; replacesKey?: string; called: boolean; callup?: CallupRec; awaitingId: boolean }
export interface SystemEvent { kind: 'system'; id: string; at: string; crewKey: string; text: string }
export type LogEntry = Turn | RequestRec | QuestionRec | DecisionRec | CallupRec | SystemEvent;
export interface Readiness {
  briefed: number; total: number; inCall: number; pending: number;
  level: 'ok' | 'risk' | 'no_go'; reasons: string[]; notBriefed: string[]; urgentNotBriefed?: { key: string; etaMin: number };
}
export interface ConsoleState {
  crew: CrewState[]; standby: StandbyState[]; inbox: InboxItem[];
  /** Decisions that match no known request (e.g. legacy records without REQ): history only, never the inbox or main log. */
  orphanDecisions: DecisionRec[];
  log: LogEntry[]; readiness: Readiness;
  /** Kept for the tests and the API contract; same items as inbox.filter(kind === 'question'). */
  questions: InboxItem[];
}
export interface CallInfo { crewKey: string; mode: 'briefing' | 'callup'; onHold: boolean; startedAt?: string }
export interface Extras { calls?: CallInfo[]; system?: SystemEvent[]; minutesElapsed?: number }

export const TOPICS: [string, RegExp][] = [
  ['שיבוץ', /שיבוץ|מי טס|מוביל|הרכב/], ['יעד', /יעד|אורן/], ['מזג אוויר', /מזג|אובך|ראות/],
  ['איומים', /איו[םמ]|סיכו[ןנ]|תמר/], ['מטוס', /מכין|המטוס|מטוס שלי/], ['סיכום', /סיכום|סיים תדריך|סיים את התדריך/],
];
const statusOf = (s: string): ItemStatus =>
  /אושר/.test(s) ? 'approved' : /נדח/.test(s) ? 'rejected' : /הועבר|העבר/.test(s) ? 'forwarded' : /נענ/.test(s) ? 'answered' : 'pending';
const lastName = (m: CrewMember) => m.name.split(' ').slice(-1)[0];
const firstName = (m: CrewMember) => m.name.split(' ').slice(1, 2)[0] ?? m.name;

export function reduce(roster: CrewMember[], events: BusEvent[], extras: Extras | Set<string> = {}): ConsoleState {
  const ex: Extras = extras instanceof Set ? { calls: [...extras].map(k => ({ crewKey: k, mode: 'briefing', onHold: false })) } : extras;
  const elapsed = ex.minutesElapsed ?? 0;
  const byKey = new Map(roster.map(m => [m.key, m]));
  const crew = new Map(roster.filter(m => !m.standby).map(m => [m.key, {
    member: m, status: 'not_called', onHold: false, activeCalls: 0, awaitingId: false, turns: 0, flags: [],
    topics: TOPICS.map(([name]) => ({ name, covered: false })),
    etaMin: m.etaMin === undefined ? undefined : Math.max(0, m.etaMin - elapsed),
  } as CrewState]));
  const standby = new Map(roster.filter(m => m.standby).map(m => [m.key, { member: m, status: 'available', called: false, awaitingId: false } as StandbyState]));
  const inbox = new Map<string, InboxItem>();
  const orphans: DecisionRec[] = [];
  const log: LogEntry[] = [];
  const lastTurn = new Map<string, string>(); // crewKey → latest briefing record time

  for (const e of events) {
    if (e.kind !== 'decision') log.push(e);
    if (e.kind === 'turn') {
      lastTurn.set(e.crewKey, e.at);
      const c = crew.get(e.crewKey);
      const s = standby.get(e.crewKey);
      if (s) { if (s.callup || s.status === 'assigned') s.called = true; continue; } // a pre-callup chat is not a call-up
      if (!c) continue;
      c.turns++; c.lastTurnAt = e.at;
      if (c.status === 'not_called') c.status = 'in_call';
      for (const t of c.topics) { const re = TOPICS.find(([n]) => n === t.name)![1]; if (re.test(e.question)) t.covered = true; }
      if (c.topics.find(t => t.name === 'סיכום')!.covered && c.status !== 'replaced') c.status = 'briefed';
      if (/אובך/.test(e.answer) && !c.flags.includes('אובך 07:15')) c.flags.push('אובך 07:15');
      // Delivery: the agent relays a decision to its target in that person's next turn.
      if (/עדכון מעמדת הפיקוד/.test(e.answer))
        for (const i of inbox.values()) if (i.crewKey === e.crewKey && i.decision && !i.delivered) i.delivered = true;
    } else if (e.kind === 'request' || e.kind === 'question') {
      const item: InboxItem = {
        id: e.id, kind: e.kind, at: e.at, crewKey: e.crewKey, text: e.text, status: 'pending', delivered: false,
        type: e.kind === 'request' ? e.type : '', urgency: e.kind === 'request' ? e.urgency : '',
      };
      if (e.kind === 'request' && /כוח אדם|החלפ|חילוף|מחליף/.test(e.type + e.text)) {
        const replaced = roster.find(m => !m.standby && m.key !== e.crewKey && e.text.includes(lastName(m)))
          ?? roster.find(m => !m.standby && m.key !== e.crewKey && e.text.includes(firstName(m)));
        item.replacesKey = replaced?.key;
        const role = replaced?.role ?? (/נווט/.test(e.text) ? 'navigator' : /טייס/.test(e.text) ? 'pilot' : undefined);
        const free = [...standby.values()].find(s => s.member.role === role && s.status === 'available');
        item.suggestedReplacement = role ? (free?.member.key ?? null) : undefined;
      }
      inbox.set(e.id, item);
    } else if (e.kind === 'callup') {
      // Authoritative assignment written by the flow when the commander approves a replacement.
      const sb = standby.get(e.crewKey);
      if (sb) {
        sb.callup = e; sb.status = 'assigned';
        const item = e.reqId ? inbox.get(e.reqId) : undefined;
        sb.replacesKey = item?.replacesKey ?? roster.find(m => !m.standby && e.replaces.includes(lastName(m)))?.key;
        const r = sb.replacesKey ? crew.get(sb.replacesKey) : undefined;
        if (r) r.status = 'replaced';
      }
    } else {
      const item = e.reqId ? inbox.get(e.reqId) : undefined;
      if (!item) { orphans.push(e); continue; }
      log.push(e);
      // Fail-closed on the target: only a decision addressed to the requester counts. A wrong ⟦key⟧ means the
      // requester will never be told, so the item is flagged, not shown as approved, and no standby is assigned.
      if (e.crewKey !== item.crewKey) {
        if (!item.decision || item.status === 'misrouted') { item.status = 'misrouted'; item.decision = { ...e, status: 'יעד שגוי' }; }
        continue;
      }
      item.status = statusOf(e.status); item.decision = e;
      if (item.status === 'approved' && item.suggestedReplacement) {
        const s = standby.get(item.suggestedReplacement);
        if (s && !s.callup) { s.status = 'assigned'; s.replacesKey = item.replacesKey; }
        const r = item.replacesKey ? crew.get(item.replacesKey) : undefined;
        if (r) r.status = 'replaced';
      }
    }
  }

  for (const call of ex.calls ?? []) {
    const c = crew.get(call.crewKey);
    // Identified only once the channel holds a record for this key written after the call opened (fail-closed:
    // a rejected code never produces one, so the board can't show a failed identification as an active call).
    const t = lastTurn.get(call.crewKey);
    const awaiting = !t || (!!call.startedAt && t < call.startedAt);
    if (c) { c.activeCalls++; c.awaitingId = c.awaitingId || awaiting; if (c.status === 'not_called' && !awaiting) c.status = 'in_call'; c.onHold = c.onHold || call.onHold; }
    const s = standby.get(call.crewKey);
    if (s) { s.awaitingId = s.awaitingId || awaiting; if (!awaiting) s.status = 'in_callup'; }
  }
  for (const s of standby.values()) if (s.called && s.status !== 'in_callup') s.status = s.status === 'assigned' || s.replacesKey ? 'called' : s.status;
  for (const se of ex.system ?? []) log.push(se);
  log.sort((a, b) => a.at.localeCompare(b.at));

  const active = [...crew.values()].filter(c => c.member.role !== 'commander' && c.status !== 'replaced');
  const notBriefed = active.filter(c => c.status === 'not_called');
  const pending = [...inbox.values()].filter(i => i.status === 'pending');
  const urgent = notBriefed.filter(c => c.etaMin !== undefined && c.etaMin < 10).sort((a, b) => a.etaMin! - b.etaMin!)[0];
  const shortage = [...inbox.values()].filter(i => i.replacesKey && (i.status === 'rejected' || (i.status !== 'approved' && i.suggestedReplacement === null)));
  const reasons: string[] = [];
  for (const i of shortage) reasons.push(`חסר איש צוות בלי מחליף מאושר: ${byKey.get(i.replacesKey!)?.name ?? ''}`);
  const misrouted = [...inbox.values()].filter(i => i.status === 'misrouted');
  for (const i of misrouted) reasons.push(`החלטה נרשמה עם יעד שגוי (${i.decision!.crewKey}) ל${byKey.get(i.crewKey)?.name ?? i.crewKey}`);
  for (const i of pending) reasons.push(`${i.kind === 'request' ? 'בקשה' : 'שאלה'} פתוחה מ${byKey.get(i.crewKey)?.name ?? i.crewKey}`);
  if (urgent) reasons.push(`${urgent.member.name} מגיע בעוד ${urgent.etaMin} ד׳ וטרם תודרך`);
  const level: Readiness['level'] = shortage.length ? 'no_go' : pending.length || misrouted.length || urgent ? 'risk' : 'ok';

  const all = [...inbox.values()].reverse(); // newest first
  return {
    crew: [...crew.values()], standby: [...standby.values()], inbox: all,
    questions: all.filter(i => i.kind === 'question'), orphanDecisions: orphans, log,
    readiness: {
      briefed: active.filter(c => c.status === 'briefed').length, total: active.length,
      inCall: [...crew.values()].filter(c => c.activeCalls > 0).length, pending: pending.length,
      level, reasons, notBriefed: notBriefed.sort((a, b) => (a.etaMin ?? 99) - (b.etaMin ?? 99)).map(c => c.member.key),
      urgentNotBriefed: urgent ? { key: urgent.member.key, etaMin: urgent.etaMin! } : undefined,
    },
  };
}
