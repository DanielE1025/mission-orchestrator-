/** VOICE-COPY-v6 §7: "אין מענה להקפצה" after 5 minutes in callup_pending with no arrival answer.
 *  Driven by the item's bus timestamp and the caller's clock (Date.now by default), so it is testable with fake timers. */
export const NO_ANSWER_MS = 5 * 60 * 1000;
/** Bus timestamps look like "2026-11-20 10:14:52.815589 UTC" (Langflow) or ISO (mock). */
export function busTime(ts: string | undefined): number {
  if (!ts) return NaN;
  const iso = ts.replace(' UTC', 'Z').replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1');
  return Date.parse(iso);
}
/** Rollo UX review: the "בתהליך" card's call button reads "קרא ל{שם}" until a call to that replacement has happened
 *  and ended (a channel record after the call-up, no call open now), or NO_ANSWER_MS passed since the call-up with
 *  no answer; then "התקשר שוב ל{שם}". */
export function callAgain(c: { since?: string } | undefined, s: { status: string; lastTurnAt?: string } | undefined, now: number = Date.now()): boolean {
  if (!c || !s) return false;
  const since = busTime(c.since); const turn = busTime(s.lastTurnAt);
  const ended = s.status !== 'in_callup' && Number.isFinite(turn) && (!Number.isFinite(since) || turn >= since);
  return ended || (Number.isFinite(since) && now - since >= NO_ANSWER_MS);
}
export function noAnswer(c: { phase: string; since?: string } | undefined, now: number = Date.now()): boolean {
  if (!c || c.phase !== 'callup_pending') return false;
  const t = busTime(c.since);
  return Number.isFinite(t) && now - t >= NO_ANSWER_MS;
}
