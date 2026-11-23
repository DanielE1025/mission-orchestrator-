import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAll } from '../server/bus/parse.js';
import { lineOf, reduce } from '../server/bus/reduce.js';
import { ROSTER } from '../server/config.js';
import { MockBus, SCRIPT } from '../server/mock.js';

describe('parser on the English legacy bus fixture (no REQ ids)', () => {
  const ev = parseAll(JSON.parse(readFileSync('tests/fixtures/bus-legacy.json', 'utf8')));
  it('finds turns, the request and the routed decision', () => {
    expect(ev.filter(e => e.kind === 'turn')).toHaveLength(6);
    const req = ev.find(e => e.kind === 'request');
    expect(req).toMatchObject({ crewKey: 'P-241', type: 'personnel', urgency: 'high' });
    const dec = ev.filter(e => e.kind === 'decision');
    expect(dec).toHaveLength(1);
    expect(dec[0]).toMatchObject({ crewKey: 'P-241', reqId: null, status: 'approved' });
  });
  it('strips machine lines from spoken answers', () => {
    expect(ev.some(e => e.kind === 'turn' && /REQUEST FOR APPROVAL:|COMMANDER DECISION:/.test(e.answer))).toBe(false);
  });
  it('legacy decision without REQ id is an orphan, never guessed', () => {
    const s = reduce(ROSTER, ev);
    expect(s.inbox[0].status).toBe('pending');
    expect(s.orphanDecisions).toHaveLength(1);
  });
});

describe('REQ-n flow on the mock bus', () => {
  it('request → replacement suggestion → approval resolves exactly REQ-1', () => {
    const bus = new MockBus(); SCRIPT.forEach(() => bus.advance());
    let s = reduce(ROSTER, parseAll(bus.list()));
    const item = s.inbox.find(i => i.id === 'REQ-1')!;
    expect(item).toMatchObject({ status: 'pending', suggestedReplacement: 'SN-1', replacesKey: 'N-241' });
    expect(s.questions.map(q => q.id)).toEqual(['REQ-2']);
    bus.decide('P-241', 'REQ-1', 'approved', 'Replacement approved');
    s = reduce(ROSTER, parseAll(bus.list()));
    expect(s.inbox.find(i => i.id === 'REQ-1')!.status).toBe('approved');
    const covered = s.crew.find(c => c.member.key === 'P-241')!.topics.filter(t => t.covered).map(t => t.name);
    expect(covered).toEqual(expect.arrayContaining(['Weather', 'Threats']));
    expect(s.crew.find(c => c.member.key === 'N-241')!.status).toBe('replaced');
    expect(s.standby.find(x => x.member.key === 'SN-1')).toMatchObject({ status: 'assigned', replacesKey: 'N-241' });
    // Maya replaced → 3 active; Ethan's open question keeps readiness at risk.
    expect(s.readiness).toMatchObject({ briefed: 0, total: 3, pending: 1, level: 'risk' });
  });
});

import { parseMessage, redactCodes } from '../server/bus/parse.js';
describe('REQ token variants and code redaction', () => {
  const dec = (tok: string) => parseMessage({ id: 'x', timestamp: 't', session_id: 's', sender_name: 'P-241',
    text: `Type: Commander decision\nCOMMANDER DECISION: ⟦P-241⟧ ${tok} | Subject: Replacement | Status: approved | Note: SIM` })[0];
  it.each(['⟪REQ-3⟫', '⟦REQ-3⟧', '#REQ-3'])('%s → target P-241, req REQ-3', tok => {
    expect(dec(tok)).toMatchObject({ crewKey: 'P-241', reqId: 'REQ-3' });
  });
  it('redacts 4-digit codes but keeps times and aircraft numbers', () => {
    expect(redactCodes('Daniel 1791, aircraft 241 at 05:10')).toBe('Daniel ‹PIN›, aircraft 241 at 05:10');
  });
});

describe('readiness rules', () => {
  it('rejected replacement → no_go; second request for same role → no standby', () => {
    const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance());
    bus.decide('P-241', 'REQ-1', 'rejected', '');
    let s = reduce(ROSTER, parseAll(bus.list()));
    expect(s.readiness.level).toBe('no_go');
    const b2 = new MockBus(); SCRIPT.slice(0, 3).forEach(() => b2.advance());
    b2.decide('P-241', 'REQ-1', 'approved', '');
    b2.push({ sender_name: 'P-255', text: 'Type: Briefing log\nTime: SIM\nCrew: Silver 2 | Capt. Ethan Cole | pilot | operational\nQuestion: Ryan is sick\nAnswer: Forwarded.\nREQUEST FOR APPROVAL: ⟪REQ-5⟫ [Category: personnel] [Urgency: high] [Content: Lt. Ryan Hayes, the navigator, is sick]' });
    s = reduce(ROSTER, parseAll(b2.list()));
    expect(s.inbox.find(i => i.id === 'REQ-5')).toMatchObject({ replacesKey: 'N-255', suggestedReplacement: null });
    expect(s.readiness.level).toBe('no_go');
  });
  it('marks a decision delivered after the agent relays it', () => {
    const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance());
    bus.decide('P-241', 'REQ-1', 'approved', '');
    bus.decide('P-241', 'REQ-1', 'arrival confirmed', 'Nora Adler confirmed arrival at 17:05'); // v6 B3: a replacement approval is relayed only after the arrival decision
    bus.push({ sender_name: 'P-241', text: 'Type: Briefing log\nTime: SIM\nCrew: Silver 1 | Capt. Daniel Carter | pilot | operational\nQuestion: Any update from command?\nAnswer: Update from Mission Command: Nora Adler confirmed arrival at 17:05.' });
    expect(reduce(ROSTER, parseAll(bus.list())).inbox[0].delivered).toBe(true);
  });
});

describe('decision target must be the requester (QA REG-01a/b)', () => {
  const run = () => { const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance()); return bus; };
  it('⟦N-241⟧ on REQ-1 → misrouted, not approved, no standby, readiness risk', () => {
    const bus = run(); bus.decide('N-241', 'REQ-1', 'approved', 'Replacement approved');
    const s = reduce(ROSTER, parseAll(bus.list()));
    const item = s.inbox.find(i => i.id === 'REQ-1')!;
    expect(item.status).toBe('misrouted');
    expect(item.decision!.crewKey).toBe('N-241');
    expect(item.decision!.status).not.toMatch(/approved/);
    expect(s.standby.find(x => x.member.key === 'SN-1')!.status).toBe('available');
    expect(s.crew.find(c => c.member.key === 'N-241')!.status).not.toBe('replaced');
    expect(s.readiness.level).not.toBe('ok');
    expect(s.readiness.reasons.some(r => r.includes('wrong crew member (N-241)'))).toBe(true);
  });
  it('a later correctly-addressed record supersedes the misrouted one; not the other way round', () => {
    const bus = run(); bus.decide('N-241', 'REQ-1', 'approved', ''); bus.decide('P-241', 'REQ-1', 'approved', '');
    expect(reduce(ROSTER, parseAll(bus.list())).inbox.find(i => i.id === 'REQ-1')!.status).toBe('approved');
    const b2 = run(); b2.decide('P-241', 'REQ-1', 'approved', ''); b2.decide('N-241', 'REQ-1', 'rejected', '');
    expect(reduce(ROSTER, parseAll(b2.list())).inbox.find(i => i.id === 'REQ-1')!.status).toBe('approved');
  });
});

describe('caller line from the fourth Crew field', () => {
  const speaker = 'Silver 1 | Capt. Daniel Carter | pilot';
  const records = (...lines: string[]) => lines.map((line, i) => ({
    id: `turn-${i}`, timestamp: `2026-11-22T17:0${i}:00Z`, session_id: 'mbc-console-bus', sender_name: 'P-241',
    text: `Type: Briefing log\nTime: SIM\nCrew: ${speaker}${line}\nQuestion: When do I report?\nAnswer: At 17:00.`,
  }));
  const pilot = (...lines: string[]) => reduce(ROSTER, parseAll(records(...lines))).crew.find(c => c.member.key === 'P-241');

  it.each([
    [' | operational', 'operational', 'full'],
    [' | Operational line ', 'operational', 'full'],
    [' | civilian', 'civilian', 'logistics'],
    [' | personal (civilian) phone', 'civilian', 'logistics'],
    [' | unknown number (unverified)', 'unknown', 'logistics'],
  ] as const)('maps %s to line %s and access %s', (suffix, line, access) => {
    expect(lineOf(speaker + suffix)).toBe(line);
    expect(pilot(suffix)).toMatchObject({ line, access });
  });

  it.each(['', ' | '])('leaves line and access unset when the line is missing (%j)', suffix => {
    expect(lineOf(speaker + suffix)).toBeUndefined();
    const crew = pilot(suffix)!;
    expect(crew.line).toBeUndefined();
    expect(crew.access).toBeUndefined();
  });

  it('uses the most recent recorded line and keeps it when a later legacy record omits the line', () => {
    expect(pilot(' | operational', ' | civilian', '')).toMatchObject({ line: 'civilian', access: 'logistics' });
    expect(pilot(' | unknown', ' | operational')).toMatchObject({ line: 'operational', access: 'full' });
  });
});
