import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAll } from '../server/bus/parse.js';
import { reduce } from '../server/bus/reduce.js';
import { ROSTER } from '../server/config.js';
import { MockBus, SCRIPT } from '../server/mock.js';

describe('parser on the real legacy bus (no REQ ids)', () => {
  const ev = parseAll(JSON.parse(readFileSync('tests/fixtures/bus-legacy.json', 'utf8')));
  it('finds turns, the request and the routed decision', () => {
    expect(ev.filter(e => e.kind === 'turn')).toHaveLength(6);
    const req = ev.find(e => e.kind === 'request');
    expect(req).toMatchObject({ crewKey: 'P-241', type: 'כוח אדם', urgency: 'גבוהה' });
    const dec = ev.filter(e => e.kind === 'decision');
    expect(dec).toHaveLength(1);
    expect(dec[0]).toMatchObject({ crewKey: 'P-241', reqId: null, status: 'אושר' });
  });
  it('strips machine lines from spoken answers', () => {
    expect(ev.some(e => e.kind === 'turn' && /בקשה לאישור|החלטת מפקד:/.test(e.answer))).toBe(false);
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
    bus.decide('P-241', 'REQ-1', 'אושר', 'מאושרת החלפה');
    s = reduce(ROSTER, parseAll(bus.list()));
    expect(s.inbox.find(i => i.id === 'REQ-1')!.status).toBe('approved');
    const covered = s.crew.find(c => c.member.key === 'P-241')!.topics.filter(t => t.covered).map(t => t.name);
    expect(covered).toEqual(expect.arrayContaining(['מזג אוויר', 'איומים']));
    expect(s.crew.find(c => c.member.key === 'N-241')!.status).toBe('replaced');
    expect(s.standby.find(x => x.member.key === 'SN-1')).toMatchObject({ status: 'assigned', replacesKey: 'N-241' });
    // Maya replaced → 3 active; Itai's open question keeps readiness at risk.
    expect(s.readiness).toMatchObject({ briefed: 0, total: 3, pending: 1, level: 'risk' });
  });
});

import { parseMessage, redactCodes } from '../server/bus/parse.js';
describe('REQ token variants and code redaction', () => {
  const dec = (tok: string) => parseMessage({ id: 'x', timestamp: 't', session_id: 's', sender_name: 'P-241',
    text: `סוג: החלטת מפקד\nהחלטת מפקד: ⟦P-241⟧ ${tok} | נושא: א | סטטוס: אושר | הערה: ב` })[0];
  it.each(['⟪REQ-3⟫', '⟦REQ-3⟧', '#REQ-3'])('%s → target P-241, req REQ-3', tok => {
    expect(dec(tok)).toMatchObject({ crewKey: 'P-241', reqId: 'REQ-3' });
  });
  it('redacts 4-digit codes but keeps times and aircraft numbers', () => {
    expect(redactCodes('דניאל 1791, מטוס 241 ב-05:10')).toBe('דניאל ‹קוד זיהוי›, מטוס 241 ב-05:10');
  });
});

describe('readiness rules', () => {
  it('rejected replacement → no_go; second request for same role → no standby', () => {
    const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance());
    bus.decide('P-241', 'REQ-1', 'נדחה', '');
    let s = reduce(ROSTER, parseAll(bus.list()));
    expect(s.readiness.level).toBe('no_go');
    const b2 = new MockBus(); SCRIPT.slice(0, 3).forEach(() => b2.advance());
    b2.decide('P-241', 'REQ-1', 'אושר', '');
    b2.push({ sender_name: 'P-255', text: 'סוג: יומן תדריך\nאיש צוות: x\nשאלה: עומר חולה\nתשובה: הועבר.\nבקשה לאישור: ⟪REQ-5⟫ [סוג: כוח אדם] [דחיפות: גבוהה] [תוכן: סגן עומר שחר, נווט, חולה]' });
    s = reduce(ROSTER, parseAll(b2.list()));
    expect(s.inbox.find(i => i.id === 'REQ-5')).toMatchObject({ replacesKey: 'N-255', suggestedReplacement: null });
    expect(s.readiness.level).toBe('no_go');
  });
  it('marks a decision delivered after the agent relays it', () => {
    const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance());
    bus.decide('P-241', 'REQ-1', 'אושר', '');
    bus.decide('P-241', 'REQ-1', 'אישור הגעה', 'נועה אישרה הגעה ב־17:05'); // v6 B3: a replacement approval is relayed only after the arrival decision
    bus.push({ sender_name: 'P-241', text: 'סוג: יומן תדריך\nאיש צוות: x\nשאלה: יש עדכון מהפיקוד?\nתשובה: עדכון מעמדת הפיקוד: אושר.' });
    expect(reduce(ROSTER, parseAll(bus.list())).inbox[0].delivered).toBe(true);
  });
});

describe('decision target must be the requester (QA REG-01a/b)', () => {
  const run = () => { const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance()); return bus; };
  it('⟦N-241⟧ on REQ-1 → misrouted, not approved, no standby, readiness risk', () => {
    const bus = run(); bus.decide('N-241', 'REQ-1', 'אושר', 'מאושרת החלפה');
    const s = reduce(ROSTER, parseAll(bus.list()));
    const item = s.inbox.find(i => i.id === 'REQ-1')!;
    expect(item.status).toBe('misrouted');
    expect(item.decision!.crewKey).toBe('N-241');
    expect(item.decision!.status).not.toMatch(/אושר/);
    expect(s.standby.find(x => x.member.key === 'SN-1')!.status).toBe('available');
    expect(s.crew.find(c => c.member.key === 'N-241')!.status).not.toBe('replaced');
    expect(s.readiness.level).not.toBe('ok');
    expect(s.readiness.reasons.some(r => r.includes('יעד שגוי (N-241)'))).toBe(true);
  });
  it('a later correctly-addressed record supersedes the misrouted one; not the other way round', () => {
    const bus = run(); bus.decide('N-241', 'REQ-1', 'אושר', ''); bus.decide('P-241', 'REQ-1', 'אושר', '');
    expect(reduce(ROSTER, parseAll(bus.list())).inbox.find(i => i.id === 'REQ-1')!.status).toBe('approved');
    const b2 = run(); b2.decide('P-241', 'REQ-1', 'אושר', ''); b2.decide('N-241', 'REQ-1', 'נדחה', '');
    expect(reduce(ROSTER, parseAll(b2.list())).inbox.find(i => i.id === 'REQ-1')!.status).toBe('approved');
  });
});
