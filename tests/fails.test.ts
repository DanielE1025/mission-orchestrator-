import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseAll, redactCodes, CODE_MASK } from '../server/bus/parse.js';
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
  it('every sender in the real v3 bus is a roster key', () => {
    const keys = new Set(ROSTER.map(m => m.key));
    for (const m of load('bus-v3.json')) expect(keys.has(m.sender_name)).toBe(true);
  });
  it('refuses copies that point at originals (SCP-03)', () => {
    expect(() => assertCopiesSafe({ flowId: ORIGINALS.flowId, agentId: '', toolId: '', busSession: 'mbc-console-bus' })).toThrow();
    expect(() => assertCopiesSafe({ flowId: '', agentId: '', toolId: '', busSession: 'mbc-command-bus' })).toThrow();
  });
});

describe('real v3 bus: request, question, decision, call-up', () => {
  const st = reduce(ROSTER, parseAll(load('bus-v3.json')), new Set());
  it('Maya request approved with Noa; Noa assigned via call-up record and called', () => {
    const req = st.inbox.find(i => i.id === 'REQ-121508241')!;
    expect(req.status).toBe('approved');
    const noa = st.standby.find(s => s.member.key === 'SN-1')!;
    expect(noa.callup?.reqId).toBe('REQ-121508241');
    expect(noa.replacesKey).toBe('N-241');
    expect(noa.status).toBe('called');
    expect(st.crew.find(c => c.member.key === 'N-241')!.status).toBe('replaced');
  });
  it('Gil chatted before any call-up: not marked called', () => {
    expect(st.standby.find(s => s.member.key === 'SP-1')!.status).toBe('available');
  });
  it('open question with ⟪REQ⟫ is an inbox item, no orphans (RACE-13)', () => {
    expect(st.inbox.find(i => i.id === 'REQ-121521255')?.kind).toBe('question');
    expect(st.orphanDecisions).toEqual([]);
  });
  it('a decision on the open question resolves it, not orphan', () => {
    const extra: BusMessage = { id: 'x1', timestamp: '2099-01-01T00:00:00Z', sender: 'Machine', sender_name: 'P-255', session_id: 'mbc-console-bus',
      text: 'סוג: החלטת מפקד\nהחלטת מפקד: ⟦P-255⟧ ⟪REQ-121521255⟫ | נושא: תדלוק | סטטוס: נענתה | הערה: אין תדלוק מתוכנן' } as BusMessage;
    const s2 = reduce(ROSTER, parseAll([...load('bus-v3.json'), extra]), new Set());
    expect(s2.inbox.find(i => i.id === 'REQ-121521255')!.status).toBe('answered');
    expect(s2.orphanDecisions).toEqual([]);
  });
});

describe('orphans: history only', () => {
  it('legacy decisions without REQ are not in inbox or main log', () => {
    const st = reduce(ROSTER, parseAll(load('bus-legacy.json')), new Set());
    expect(st.orphanDecisions.length).toBeGreaterThan(0);
    expect(st.log.some(e => e.kind === 'decision' && st.orphanDecisions.includes(e as never))).toBe(false);
  });
});

describe('FAIL 3: redaction everywhere, server side', () => {
  it.each([
    ['הקוד שלי 1791', true], ['4 8 2 1', true], ['48-21', true], ['4-8-2-1', true], ['48 21', true],
    ['ארבע שמונה שתיים אחת', true], ['ארבע, שמונה, שתיים ואחת', true],
    ['התייצבות 05:10', false], ['2026-11-19 12:15:56', false], ['מטוס 241', false], ['REQ-121508241', false], ['P-241', false],
  ])('%s → masked=%s', (s, masked) => { expect(redactCodes(s).includes(CODE_MASK)).toBe(masked); });

  it('no roster code survives anywhere in the serialized state (NTK-07)', () => {
    const dirty: BusMessage[] = load('bus-v3.json').map((m, i) => i === 3 ? { ...m,
      text: m.text.replace('שאלה:', 'שאלה: דניאל::1791').replace('[תוכן:', '[תוכן: קוד 7468 ·').replace('איש צוות:', 'איש צוות: 2186') + '\nשאלה פתוחה: ⟪REQ-9⟫ הקוד 7 2 9 0' } : m);
    dirty.push({ ...dirty[0], id: 'd2', timestamp: '2099-01-01T00:00:00Z', text: 'סוג: החלטת מפקד\nהחלטת מפקד: ⟦P-241⟧ ⟪REQ-9⟫ | נושא: 6305 | סטטוס: נענתה | הערה: אחת תשע חמש שמונה / 61-42 / 3471' });
    const json = JSON.stringify(reduce(ROSTER, parseAll(dirty), new Set()));
    for (const c of CODES) expect(json).not.toContain(c);
    expect(json).not.toMatch(/אחת תשע חמש שמונה|7 2 9 0|61-42/);
  });
});

describe('identification comes from the channel (id_rejected fail-closed)', async () => {
  const { reduce } = await import('../server/bus/reduce.js');
  const { ROSTER } = await import('../server/config.js');
  it('open call without a record → awaitingId, not in_call; record after start → in_call', () => {
    const at = '2026-11-20T10:00:00.000Z';
    const s0 = reduce(ROSTER, [], { calls: [{ crewKey: 'P-241', mode: 'briefing', onHold: false, startedAt: at }] });
    const d0 = s0.crew.find(c => c.member.key === 'P-241')!;
    expect(d0.status).toBe('not_called'); expect(d0.awaitingId).toBe(true);
    const turn = { kind: 'turn', id: 't1', at: '2026-11-20T10:01:00.000Z', crewKey: 'P-241', question: 'מזג אוויר', answer: 'בהיר' } as any;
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
