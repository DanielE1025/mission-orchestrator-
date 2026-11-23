import type { CrewMember } from '../config.js';
import type { ArrivalRec, BusEvent, CallupRec, DecisionRec, QuestionRec, RequestRec, Turn } from './types.js';
import { etaDecision } from './eta.js';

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
  /** v6 two-stage call-up (VOICE-COPY-v6 §7). Set once a replacement is approved. */
  /** since = bus timestamp of the call-up (approval or call-up record); drives the 5-minute 'no answer' pill. */
  callup?: { standbyKey: string; phase: CallupPhase; target: string; eta?: string; since?: string };
  /** 'in_progress' = approved, waiting for the standby's arrival confirmation (inbox group "בתהליך"). */
  group: 'pending' | 'in_progress' | 'done';
  /** Standby members who declined this request's call-up: never suggested again. */
  declinedBy: string[];
  /** The 'אישור הגעה' decision that tells the requester (only after callup_confirmed). */
  arrivalDecision?: DecisionRec;
  /** Synthetic open question about a late / unclear arrival; etaFor = the request it belongs to. */
  etaFor?: string; lateEta?: { eta: string; target: string; standbyKey: string };
}
export type CallupPhase = 'callup_pending' | 'late' | 'unclear' | 'callup_confirmed';
export interface CrewState {
  member: CrewMember; status: CrewStatus; onHold: boolean; activeCalls: number;
  /** An open call with no briefing record for this key since it started: identification not proven by the channel. */
  awaitingId: boolean;
  topics: { name: string; covered: boolean }[]; turns: number; lastTurnAt?: string;
  etaMin?: number; flags: string[];
  /** Line and access of the latest verified turn (from the flow's own record, not from the console's call picker). */
  line?: Line; access?: Access;
}
export interface StandbyState { member: CrewMember; status: StandbyStatus; replacesKey?: string; called: boolean; callup?: CallupRec; awaitingId: boolean;
  /** Bus time of this standby's latest briefing-channel record (a call that reached the agent). */
  lastTurnAt?: string;
  arrival?: { phase: CallupPhase; eta?: string; target: string }; declined: boolean; line?: Line; access?: Access }
export type Line = 'operational' | 'civilian' | 'unknown';
export type Access = 'full' | 'logistics';
export const lineOf = (speaker: string): Line | undefined => {
  const l = speaker.split('|')[3]?.trim().toLowerCase();
  return !l ? undefined : l.startsWith('operational') ? 'operational' : /civilian|personal/.test(l) ? 'civilian' : 'unknown';
};
export interface SystemEvent { kind: 'system'; id: string; at: string; crewKey: string; text: string }
export type LogEntry = Turn | RequestRec | QuestionRec | DecisionRec | CallupRec | ArrivalRec | SystemEvent;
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
  ['Assignment', /assign|who(?:'s| is| am i)? fly|flying with|lead|crew|partner/i], ['Target', /target|route|objective|waypoint|destination/i],
  ['Weather', /weather|haze|visibility|wind|forecast|cloud/i], ['Threats', /threat|risk|danger|hazard|sam\b/i],
  ['Aircraft', /aircraft|plane|jet|ready|readiness|ground crew|crew chief/i], ['Summary', /summar|sum up|end (?:the )?briefing|wrap up/i],
];
const statusOf = (s: string): ItemStatus =>
  /approv/i.test(s) ? 'approved' : /reject/i.test(s) ? 'rejected' : /forward|in progress|acknowledged/i.test(s) ? 'forwarded' : /answer/i.test(s) ? 'answered' : 'pending';
const lastName = (m: CrewMember) => m.lastName ?? m.name.split(' ').slice(-1)[0];
const firstName = (m: CrewMember) => m.firstName ?? m.name.split(' ').slice(-2, -1)[0] ?? m.name;
const has = (text: string, word: string) => !!word && new RegExp(`(?<![A-Za-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`, 'i').test(text);
const HHMM = /([0-9]{2}:[0-9]{2})/;
const ACCEPTED = /commander approved (?:the )?arrival at\s*([0-9]{2}:[0-9]{2})/i;

export function reduce(roster: CrewMember[], events: BusEvent[], extras: Extras | Set<string> = {}): ConsoleState {
  const ex: Extras = extras instanceof Set ? { calls: [...extras].map(k => ({ crewKey: k, mode: 'briefing', onHold: false })) } : extras;
  const elapsed = ex.minutesElapsed ?? 0;
  const byKey = new Map(roster.map(m => [m.key, m]));
  const crew = new Map(roster.filter(m => !m.standby).map(m => [m.key, {
    member: m, status: 'not_called', onHold: false, activeCalls: 0, awaitingId: false, turns: 0, flags: [],
    topics: TOPICS.map(([name]) => ({ name, covered: false })),
    etaMin: m.etaMin === undefined ? undefined : Math.max(0, m.etaMin - elapsed),
  } as CrewState]));
  const standby = new Map(roster.filter(m => m.standby).map(m => [m.key, { member: m, status: 'available', called: false, awaitingId: false, declined: false } as StandbyState]));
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
      const ln = lineOf(e.speaker);
      if (s) { if (ln) { s.line = ln; s.access = ln === 'operational' ? 'full' : 'logistics'; } s.lastTurnAt = e.at; if (s.callup || s.status === 'assigned') s.called = true; continue; } // a pre-callup chat is not a call-up
      if (!c) continue;
      c.turns++; c.lastTurnAt = e.at;
      if (ln) { c.line = ln; c.access = ln === 'operational' ? 'full' : 'logistics'; }
      if (c.status === 'not_called') c.status = 'in_call';
      for (const t of c.topics) { const re = TOPICS.find(([n]) => n === t.name)![1]; if (re.test(e.question)) t.covered = true; }
      if (c.topics.find(t => t.name === 'Summary')!.covered && c.status !== 'replaced') c.status = 'briefed';
      for (const f of e.answer.match(/\b(?:haze|low visibility|crosswind|thunderstorm)s?\b[^.\n]{0,24}?\b\d{2}:\d{2}\b/gi) ?? []) { const flag = f.charAt(0).toUpperCase() + f.slice(1); if (!c.flags.some(x => x.toLowerCase() === flag.toLowerCase())) c.flags.push(flag); }
      // Delivery: the agent relays a decision to its target in that person's next turn.
      if (/Update from Mission Command/i.test(e.answer))
        for (const i of inbox.values()) if (i.crewKey === e.crewKey && i.decision && !i.delivered && (!i.callup || i.arrivalDecision)) i.delivered = true;
    } else if (e.kind === 'request' || e.kind === 'question') {
      const item: InboxItem = {
        id: e.id, kind: e.kind, at: e.at, crewKey: e.crewKey, text: e.text, status: 'pending', delivered: false, group: 'pending', declinedBy: [],
        type: e.kind === 'request' ? e.type : '', urgency: e.kind === 'request' ? e.urgency : '',
      };
      if (e.kind === 'request' && /personnel|replac|substitut|sick|unwell|not feeling well/i.test(e.type + ' ' + e.text)) {
        const replaced = roster.find(m => !m.standby && m.key !== e.crewKey && has(e.text, lastName(m)))
          ?? roster.find(m => !m.standby && m.key !== e.crewKey && has(e.text, firstName(m)));
        item.replacesKey = replaced?.key;
        const role = replaced?.role ?? (/navigator|nav\b/i.test(e.text) ? 'navigator' : /pilot/i.test(e.text) ? 'pilot' : undefined);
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
        sb.replacesKey = item?.replacesKey ?? roster.find(m => !m.standby && has(e.replaces, lastName(m)))?.key;
        const r = sb.replacesKey ? crew.get(sb.replacesKey) : undefined;
        if (r) r.status = 'replaced';
        if (item) {
          const acc = e.note.match(ACCEPTED);
          item.callup = acc ? { standbyKey: e.crewKey, phase: 'callup_confirmed', target: item.callup?.target ?? e.reportAt, eta: acc[1], since: item.callup?.since ?? e.at }
            : { standbyKey: e.crewKey, phase: item.callup?.phase ?? 'callup_pending', target: e.reportAt || item.callup?.target || sb.member.availableAt || '', eta: item.callup?.eta, since: item.callup?.since ?? e.at };
        }
      }
    } else if (e.kind === 'arrival') {
      // Only the called standby's own record counts, and it binds to HER open call-up (the line's REQ is not trusted).
      const sb = standby.get(e.crewKey);
      const open = [...inbox.values()].reverse().filter(i => i.callup?.standbyKey === e.crewKey && i.callup.phase !== 'callup_confirmed');
      // Prefer the call-up whose REQ the line names; fall back to her latest open call-up (the LLM may garble the REQ id).
      const item = open.find(i => i.id === e.reqId) ?? open[0];
      if (!sb || !item?.callup) continue;
      const c = item.callup;
      // The time decides (deterministic vs the target); the agent's label is used only for refusal. Anything else is unclear.
      const d = /^[0-9]{1,2}:[0-9]{2}$/.test(e.eta ?? '') ? etaDecision(e.eta!, c.target)
        : /declin|refus/i.test(e.status) ? { action: 'callup_declined' as const } : { action: 'unclear' as const };
      if (d.action === 'callup_confirmed') { c.phase = 'callup_confirmed'; c.eta = d.arrival; }
      else if (d.action === 'late_question') { c.phase = 'late'; c.eta = d.arrival; }
      else if (d.action === 'callup_declined') {
        // Refusal returns the request to the command inbox; the standby is free again but never suggested for it again.
        item.declinedBy.push(e.crewKey); item.callup = undefined; item.status = 'pending'; item.decision = undefined;
        sb.status = 'available'; sb.callup = undefined; sb.called = false; sb.declined = true;
        const r = item.replacesKey ? crew.get(item.replacesKey) : undefined;
        if (r && r.status === 'replaced') r.status = r.turns ? 'in_call' : 'not_called';
        sb.replacesKey = undefined;
        const role = item.replacesKey ? byKey.get(item.replacesKey)?.role : undefined;
        const free = [...standby.values()].find(s => s.member.role === role && s.status === 'available' && !item.declinedBy.includes(s.member.key));
        item.suggestedReplacement = role ? (free?.member.key ?? null) : item.suggestedReplacement;
      } else if (c.phase !== 'late') c.phase = 'unclear';
    } else {
      const item = e.reqId ? inbox.get(e.reqId) : undefined;
      if (!item) { orphans.push(e); continue; }
      log.push(e);
      // Fail-closed on the target: only a decision addressed to the requester counts. A wrong ⟦key⟧ means the
      // requester will never be told, so the item is flagged, not shown as approved, and no standby is assigned.
      if (e.crewKey !== item.crewKey) {
        if (!item.decision || item.status === 'misrouted') { item.status = 'misrouted'; item.decision = { ...e, status: 'wrong target' }; }
        continue;
      }
      if (/arrival confirmed/i.test(e.status)) {
        item.arrivalDecision = e;
        if (item.callup) { item.callup.phase = 'callup_confirmed'; item.callup.eta = e.note.match(HHMM)?.[1] ?? item.callup.eta; }
        continue;
      }
      item.status = statusOf(e.status); item.decision = e;
      if (item.status === 'approved' && item.suggestedReplacement) {
        const s = standby.get(item.suggestedReplacement);
        if (s && !s.callup) { s.status = 'assigned'; s.replacesKey = item.replacesKey; }
        if (s && !item.callup) item.callup = { standbyKey: s.member.key, phase: 'callup_pending', target: s.member.availableAt ?? '', since: e.at };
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
  for (const i of [...inbox.values()]) {
    const c = i.callup;
    i.group = c && c.phase !== 'callup_confirmed' && i.status === 'approved' ? 'in_progress' : i.status === 'pending' || i.status === 'misrouted' ? 'pending' : 'done';
    if (c) { const s = standby.get(c.standbyKey); if (s) s.arrival = { phase: c.phase, eta: c.eta, target: c.target }; }
    if (c && i.group === 'in_progress' && (c.phase === 'late' || c.phase === 'unclear')) {
      const m = byKey.get(c.standbyKey); const nm = m?.name || c.standbyKey;
      inbox.set(`${i.id}~ETA`, { id: `${i.id}~ETA`, kind: 'question', at: i.decision?.at ?? i.at, crewKey: c.standbyKey, type: '', urgency: 'high',
        text: c.phase === 'late' ? `${nm} can only make it by ${c.eta} (target ${c.target})` : `${nm}: no clear arrival time yet (target ${c.target})`,
        status: 'pending', delivered: false, group: 'pending', declinedBy: [], etaFor: i.id,
        lateEta: c.phase === 'late' && c.eta ? { eta: c.eta, target: c.target, standbyKey: c.standbyKey } : undefined });
    }
  }
  log.sort((a, b) => a.at.localeCompare(b.at));

  const active = [...crew.values()].filter(c => c.member.role !== 'commander' && c.status !== 'replaced');
  const notBriefed = active.filter(c => c.status === 'not_called');
  const pending = [...inbox.values()].filter(i => i.status === 'pending');
  const urgent = notBriefed.filter(c => c.etaMin !== undefined && c.etaMin < 10).sort((a, b) => a.etaMin! - b.etaMin!)[0];
  const shortage = [...inbox.values()].filter(i => i.replacesKey && (i.status === 'rejected' || (i.status !== 'approved' && i.suggestedReplacement === null)));
  const reasons: string[] = [];
  for (const i of shortage) reasons.push(`Crew member missing with no approved replacement: ${byKey.get(i.replacesKey!)?.name ?? ''}`);
  const misrouted = [...inbox.values()].filter(i => i.status === 'misrouted');
  for (const i of misrouted) reasons.push(`Decision recorded for the wrong crew member (${i.decision!.crewKey}) instead of ${byKey.get(i.crewKey)?.name ?? i.crewKey}`);
  for (const i of pending) reasons.push(`Open ${i.kind === 'request' ? 'request' : 'question'} from ${byKey.get(i.crewKey)?.name ?? i.crewKey}`);
  const inProgress = [...inbox.values()].filter(i => i.group === 'in_progress');
  for (const i of inProgress) reasons.push(`Awaiting arrival confirmation: ${byKey.get(i.callup!.standbyKey)?.name ?? i.callup!.standbyKey}`);
  if (urgent) reasons.push(`${urgent.member.name} arrives in ${urgent.etaMin} min and has not been briefed`);
  const level: Readiness['level'] = shortage.length ? 'no_go' : pending.length || misrouted.length || urgent || inProgress.length ? 'risk' : 'ok';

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
