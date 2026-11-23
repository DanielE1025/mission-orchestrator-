import { describe, it, expect, afterEach } from 'vitest';
import { assertAllowed, GuardError } from '../server/guard.js';
import { COPIES, DO_NOT_USE, LANGFLOW_BASE, JEEN_TALK_BASE } from '../server/config.js';
import { commanderSentence, greetingText } from '../server/live.js';
import { parseMessage } from '../server/bus/parse.js';

const LF = `${LANGFLOW_BASE}/api/v1`;
afterEach(() => { delete process.env.MBC_ALLOW_LIVE_RESET; });

describe('live guard', () => {
  it('copy ids from PHASE1 are loaded', () => {
    expect(COPIES.flowId).toBe('982efe25-9dae-4c35-aa41-40aef042d6c0');
    expect(COPIES.agentId).toBe('69bd87e5-c1f0-4cfc-9dd9-33bebd722f25');
  });
  it('run on the copy flow is allowed', () => { expect(() => assertAllowed('POST', `${LF}/run/${COPIES.flowId}?stream=false`, '{}')).not.toThrow(); });
  it('bus DELETE is blocked until MBC_ALLOW_LIVE_RESET=1', () => {
    const u = `${LF}/monitor/messages/session/mbc-console-bus`;
    expect(() => assertAllowed('DELETE', u)).toThrow(GuardError);
    process.env.MBC_ALLOW_LIVE_RESET = '1';
    expect(() => assertAllowed('DELETE', u)).not.toThrow();
    expect(() => assertAllowed('DELETE', `${LF}/monitor/messages/session/mbc-command-bus`)).toThrow(GuardError);
  });
  it('LiveKit token only for the copy agent; DO-NOT-USE agent always blocked', () => {
    const u = `${JEEN_TALK_BASE}/livekit/token`;
    expect(() => assertAllowed('POST', u, JSON.stringify({ participant_name: 'user', agent_id: COPIES.agentId, mode: 'voice' }))).not.toThrow();
    expect(() => assertAllowed('POST', u, JSON.stringify({ participant_name: 'user', agent_id: DO_NOT_USE[0], mode: 'voice' }))).toThrow(GuardError);
    expect(() => assertAllowed('POST', u, JSON.stringify({ participant_name: 'user', agent_id: 'other', mode: 'voice' }))).toThrow(GuardError);
  });
});

describe('commander sentence', () => {
  it('carries the REQ id verbatim and no code', () => {
    const s = commanderSentence('REQ-121508241', 'approve', '', 'Capt. Nora Adler');
    expect(s).toContain('⟪REQ-121508241⟫'); expect(s).toContain('approved'); expect(s).not.toMatch(/::/);
  });
});

describe('lenient request content', () => {
  it('accepts [Type: …] instead of [Category: …]', () => {
    const events = parseMessage({ id: 'm', timestamp: 't', sender_name: 'P-241', session_id: 'mbc-console-bus',
      text: 'Type: Briefing log\nTime: SIM\nCrew: Silver 1 | Capt. Daniel Carter | pilot | operational\nQuestion: Can you tell the commander Maya is unwell?\nAnswer: I have sent the alert.\nREQUEST FOR APPROVAL: ⟪REQ-1⟫ [Type: personnel] [Urgency: high] [Content: Maya is not feeling well]' });
    expect(events.find(e => e.kind === 'request')).toMatchObject({ id: 'REQ-1', type: 'personnel', urgency: 'high', text: 'Maya is not feeling well' });
  });

  // The old report alias now falls through to returning the whole machine line.
  it('accepts [Report: …] instead of [Content: …]', () => {
    const ev = parseMessage({ id: 'm', timestamp: 't', sender_name: 'P-241', session_id: 'mbc-console-bus',
      text: 'Type: Briefing log\nTime: SIM\nCrew: Silver 1 | Capt. Daniel Carter | pilot | operational\nQuestion: Can you tell the commander Maya is unwell?\nAnswer: I have sent the alert.\nREQUEST FOR APPROVAL: ⟪REQ-1⟫ [Category: personnel] [Urgency: high] [Report: Maya is not feeling well]' });
    expect(ev.find(e => e.kind === 'request')).toMatchObject({ id: 'REQ-1', text: 'Maya is not feeling well' });
  });
});

describe('pre-verification greeting by caller line', () => {
  it('identifies the line and asks the caller to confirm it', () => {
    expect(greetingText('Daniel', 'first')).toBe(
      "Hi Daniel, this is Mission Command. This is urgent. I see you're calling from your operational phone. Is that correct?");
    expect(greetingText('Daniel', 'update', 'civilian')).toBe(
      "Hi Daniel, this is Mission Command. I have an update for you. I see you're calling from your personal phone. Is that correct?");
  });
  it('asks who is calling on an unknown line without naming the expected caller', () => {
    expect(greetingText('Daniel', 'callup', 'unknown')).toBe(
      "This is Mission Command. I don't recognize this number. Who am I speaking with?");
  });
});

describe('assertCopiesSafe blocks the DO-NOT-USE agent and the original tool', async () => {
  const { assertCopiesSafe } = await import('../server/config.js');
  const base = { flowId: '', agentId: '', toolId: '', busSession: 'mbc-console-bus' };
  it('1179b875 as agent → refuse', () => { expect(() => assertCopiesSafe({ ...base, agentId: '1179b875-90d1-4ec0-ba45-740d1864a298' })).toThrow(); });
  it('84e5e04a as tool → refuse', () => { expect(() => assertCopiesSafe({ ...base, toolId: '84e5e04a-6dcf-441e-a9bd-ae2d87c74d88' })).toThrow(); });
});

describe('timestamps', async () => {
  const { normTs } = await import('../server/bus/parse.js');
  it('Langflow UTC format → ISO parseable by Date', () => {
    const iso = normTs('2026-11-20 10:15:38.120320 UTC');
    expect(iso).toBe('2026-11-20T10:15:38.120Z'); expect(Number.isNaN(new Date(iso).getTime())).toBe(false);
  });
});

import { parseAll as _parseAll } from '../server/bus/parse.js';
import { reduce as _reduce } from '../server/bus/reduce.js';
import { ROSTER as _ROSTER } from '../server/config.js';
import { MockBus as _MockBus, SCRIPT as _SCRIPT } from '../server/mock.js';
describe('decision target derived from the REQ owner (REG-01/REG-08)', () => {
  it('Daniel reports Maya → sentence targets ⟦P-241⟧, never ⟦N-241⟧', () => {
    const bus = new _MockBus(); _SCRIPT.slice(0, 3).forEach(() => bus.advance());
    const item = _reduce(_ROSTER, _parseAll(bus.list())).inbox.find(i => i.id === 'REQ-1')!;
    expect(item).toMatchObject({ crewKey: 'P-241', replacesKey: 'N-241' });
    const s = commanderSentence(item.id, 'approve', '', 'Capt. Nora Adler', item.crewKey);
    expect(s).toContain('⟦P-241⟧'); expect(s).not.toContain('⟦N-241⟧'); expect(s).toContain('⟪REQ-1⟫');
  });
  it('rejects a free-text target', () => {
    expect(() => commanderSentence('REQ-1', 'approve', '', undefined, 'P-241⟧ ⟦N-241')).toThrow();
  });
});
