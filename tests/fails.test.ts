import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseAll, parseMessage, redactCodes, CODE_MASK } from '../server/bus/parse.js';
import { reduce } from '../server/bus/reduce.js';
import { ROSTER, CREW_KEY_RE, assertCopiesSafe, ORIGINALS } from '../server/config.js';
import type { BusMessage } from '../server/bus/types.js';

const load = (f: string): BusMessage[] => { const d = JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8')); return Array.isArray(d) ? d : d.messages; };
// SIM codes from BRIEF/QA (test-only data).
const CODES = ['1791', '2186', '7468', '2542', '6305', '9779', '3471'];

describe('FAIL 1: crew keys come from config and match the flow', () => {
  it('every roster key matches ⟦[A-Z]+-\\d+⟧ and standby keys are SN-1/SP-1', () => {
    for (const m of ROSTER) expect(m.key).toMatch(CREW_KEY_RE);
    expect(ROSTER.filter(m => m.standby).map(m => m.key).sort()).toEqual(['SN-1', 'SP-1']);
  });
  it('every sender in the v3 fixture is a roster key', () => {
    const keys = new Set(ROSTER.map(m => m.key));
    for (const m of load('bus-v3.json')) expect(keys.has(m.sender_name)).toBe(true);
  });
  it('refuses copies that point at originals (SCP-03)', () => {
    expect(() => assertCopiesSafe({ flowId: ORIGINALS.flowId, agentId: '', toolId: '', busSession: 'mbc-console-bus' })).toThrow();
    expect(() => assertCopiesSafe({ flowId: '', agentId: '', toolId: '', busSession: 'mbc-command-bus' })).toThrow();
  });
});

describe('English v3 fixture: request, question, decision, call-up', () => {
  const st = reduce(ROSTER, parseAll(load('bus-v3.json')), new Set());
  it('Maya request approved with Nora; Nora assigned via call-up record and called', () => {
    const req = st.inbox.find(i => i.id === 'REQ-121508241')!;
    expect(req.status).toBe('approved');
    const nora = st.standby.find(s => s.member.key === 'SN-1')!;
    expect(nora.callup?.reqId).toBe('REQ-121508241');
    expect(nora.replacesKey).toBe('N-241');
    expect(nora.status).toBe('called');
    expect(st.crew.find(c => c.member.key === 'N-241')!.status).toBe('replaced');
  });
  it('Grant chatted before any call-up: not marked called', () => {
    expect(st.standby.find(s => s.member.key === 'SP-1')!.status).toBe('available');
  });
  it('open question with ⟪REQ⟫ is an inbox item, no orphans (RACE-13)', () => {
    expect(st.inbox.find(i => i.id === 'REQ-121521255')?.kind).toBe('question');
    expect(st.orphanDecisions).toEqual([]);
  });
  it('a decision on the open question resolves it, not orphan', () => {
    const extra: BusMessage = { id: 'x1', timestamp: '2099-01-01T00:00:00Z', sender: 'Machine', sender_name: 'P-255', session_id: 'mbc-console-bus',
      text: 'Type: Commander decision\nCOMMANDER DECISION: ⟦P-255⟧ ⟪REQ-121521255⟫ | Subject: Refueling | Status: answered | Note: No refueling is planned' } as BusMessage;
    const s2 = reduce(ROSTER, parseAll([...load('bus-v3.json'), extra]), new Set());
    expect(s2.inbox.find(i => i.id === 'REQ-121521255')!.status).toBe('answered');
    expect(s2.orphanDecisions).toEqual([]);
  });
});

describe('orphans: history only', () => {
  it('legacy decisions without REQ are not in inbox or main log', () => {
    const st = reduce(ROSTER, parseAll(load('bus-legacy.json')), new Set());
    expect(st.orphanDecisions).toHaveLength(1);
    expect(st.inbox).toHaveLength(1);
    expect(st.inbox[0]).toMatchObject({ kind: 'request', status: 'pending' });
    expect(st.log.some(e => e.kind === 'decision')).toBe(false);
  });
});

describe('FAIL 3: redaction everywhere, server side', () => {
  it('uses the English PIN mask', () => expect(CODE_MASK).toBe('‹PIN›'));
  it.each([
    ['My PIN is 1791', true], ['4 8 2 1', true], ['48-21', true], ['4-8-2-1', true], ['48 21', true],
    ['four eight two one', true],
    ['Report time 05:10', false], ['2026-11-19 12:15:56', false], ['aircraft 241', false], ['REQ-121508241', false], ['P-241', false],
  ])('%s → masked=%s', (s, masked) => { expect(redactCodes(s).includes(CODE_MASK)).toBe(masked); });

  // The digit-word separator does not recognize the English conjunction.
  it('masks spoken PINs with an English conjunction', () => {
    expect(redactCodes('My PIN is four, eight, two and one')).toBe('My PIN is ‹PIN›');
  });

  it('no roster code survives anywhere in the serialized state (NTK-07)', () => {
    const dirty: BusMessage[] = load('bus-v3.json').map((m, i) => i === 3 ? { ...m,
      text: m.text.replace('Question:', 'Question: Daniel::1791').replace('[Content:', '[Content: PIN 7468 ·').replace('Crew:', 'Crew: 2186') + '\nOPEN QUESTION: ⟪REQ-9⟫ PIN 7 2 9 0' } : m);
    dirty.push({ ...dirty[0], id: 'd2', timestamp: '2099-01-01T00:00:00Z', text: 'Type: Commander decision\nCOMMANDER DECISION: ⟦P-241⟧ ⟪REQ-9⟫ | Subject: 6305 | Status: answered | Note: one nine five eight / 61-42 / 3471' });
    const state = reduce(ROSTER, parseAll(dirty), new Set());
    expect(state.inbox.find(i => i.id === 'REQ-9')).toMatchObject({
      status: 'answered', text: 'PIN ‹PIN›', decision: { topic: '‹PIN›', note: '‹PIN› / ‹PIN› / ‹PIN›' },
    });
    const json = JSON.stringify(state);
    for (const c of CODES) expect(json).not.toContain(c);
    expect(json).not.toMatch(/one nine five eight|7 2 9 0|61-42/);
  });
});

describe('identification comes from the channel (id_rejected fail-closed)', () => {
  it('open call without a record → awaitingId, not in_call; record after start → in_call', () => {
    const at = '2026-11-20T10:00:00.000Z';
    const s0 = reduce(ROSTER, [], { calls: [{ crewKey: 'P-241', mode: 'briefing', onHold: false, startedAt: at }] });
    const d0 = s0.crew.find(c => c.member.key === 'P-241')!;
    expect(d0.status).toBe('not_called'); expect(d0.awaitingId).toBe(true);
    const [turn] = parseMessage({ id: 't1', timestamp: '2026-11-20T10:01:00.000Z', sender_name: 'P-241',
      session_id: 'mbc-console-bus', text: 'Type: Briefing log\nTime: SIM\nCrew: Silver 1 | Capt. Daniel Carter | pilot | operational\nQuestion: Weather?\nAnswer: Clear.' });
    const d1 = reduce(ROSTER, [turn], { calls: [{ crewKey: 'P-241', mode: 'briefing', onHold: false, startedAt: at }] }).crew.find(c => c.member.key === 'P-241')!;
    expect(d1.status).toBe('in_call'); expect(d1.awaitingId).toBe(false);
    const old = { ...turn, at: '2026-11-20T09:00:00.000Z' };
    const d2 = reduce(ROSTER, [old], { calls: [{ crewKey: 'P-241', mode: 'briefing', onHold: false, startedAt: at }] }).crew.find(c => c.member.key === 'P-241')!;
    expect(d2.awaitingId).toBe(true); // a record from an earlier session doesn't identify a new call
  });
  it('standby call-up window stays "awaiting" until the callee has a record', () => {
    const at = '2026-11-20T10:00:00.000Z';
    const s = reduce(ROSTER, [], { calls: [{ crewKey: 'SN-1', mode: 'callup', onHold: false, startedAt: at }] }).standby.find(x => x.member.key === 'SN-1')!;
    expect(s.status).toBe('available'); expect(s.awaitingId).toBe(true);
  });
});
