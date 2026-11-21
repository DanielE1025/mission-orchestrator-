import { describe, expect, it } from 'vitest';
import { parseAll } from '../server/bus/parse.js';
import { reduce } from '../server/bus/reduce.js';
import { ROSTER } from '../server/config.js';
import { MockBus, SCRIPT } from '../server/mock.js';

// SCRIPT step 3 = Daniel (P-241) asks to replace Maya (N-241) → REQ-1, suggested standby SN-1 (Noa), available 17:10.
const setup = () => { const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance()); return bus; };
const approve = (bus: MockBus, note = 'SIM') => { bus.decide('P-241', 'REQ-1', 'אושר', ''); bus.callup('SN-1', 'REQ-1', 'סגן מאיה כהן', '241', 'x', 'y', '17:10', note); };
const arrival = (bus: MockBus, eta: string, st: string) => bus.push({ sender_name: 'SN-1', text: `סוג: יומן תדריך\nזמן: SIM\nאיש צוות: כוננות | סרן נועה אדלר | navigator\nשאלה: q\nתשובה: a\nאישור הגעה: ⟦SN-1⟧ ⟪REQ-1⟫ | שעה: ${eta} | יעד: 17:10 | סטטוס: ${st}` });
const S = (bus: MockBus) => reduce(ROSTER, parseAll(bus.list()));
const item = (bus: MockBus, id = 'REQ-1') => S(bus).inbox.find(i => i.id === id)!;

describe('B3 two-stage call-up', () => {
  it('approval → callup_pending, group "בתהליך"', () => {
    const b = setup(); approve(b);
    expect(item(b)).toMatchObject({ status: 'approved', group: 'in_progress', callup: { standbyKey: 'SN-1', phase: 'callup_pending', target: '17:10' } });
  });
  it.each([['17:00', 'בזמן'], ['17:10', 'בזמן']])('ETA %s (≤ target) → callup_confirmed, leaves the group', (eta, st) => {
    const b = setup(); approve(b); arrival(b, eta, st);
    const i = item(b); expect(i.callup).toMatchObject({ phase: 'callup_confirmed', eta }); expect(i.group).not.toBe('in_progress');
  });
  it('the console recomputes the status from the time, not the agent label', () => {
    const b = setup(); approve(b); arrival(b, '17:30', 'בזמן');
    expect(item(b).callup?.phase).toBe('late');
  });
  it('late ETA → stays in progress and opens a synthetic question for the commander', () => {
    const b = setup(); approve(b); arrival(b, '17:30', 'מאוחר');
    expect(item(b)).toMatchObject({ group: 'in_progress', callup: { phase: 'late', eta: '17:30' } });
    const q = item(b, 'REQ-1~ETA'); expect(q).toMatchObject({ kind: 'question', status: 'pending', etaFor: 'REQ-1', lateEta: { eta: '17:30' } });
    expect(q.text).toContain('17:30');
  });
  it('unclear → question without a time to accept', () => {
    const b = setup(); approve(b); arrival(b, '-', 'לא ברור');
    const q = item(b, 'REQ-1~ETA'); expect(q.etaFor).toBe('REQ-1'); expect(q.lateEta).toBeUndefined();
  });
  it('refusal returns the item to the inbox and the decliner is not suggested again', () => {
    const b = setup(); approve(b); arrival(b, '-', 'סירב');
    const s = S(b); const i = s.inbox.find(x => x.id === 'REQ-1')!;
    expect(i).toMatchObject({ status: 'pending', declinedBy: ['SN-1'] }); expect(i.decision).toBeUndefined(); expect(i.callup).toBeUndefined();
    expect(i.suggestedReplacement).not.toBe('SN-1');
    expect(s.crew.find(c => c.member.key === 'N-241')!.status).not.toBe('replaced');
  });
  it('an arrival line from another standby or for a REQ it was not called on is ignored', () => {
    const b = setup(); approve(b);
    b.push({ sender_name: 'SP-1', text: 'סוג: יומן תדריך\nאיש צוות: x\nשאלה: q\nתשובה: a\nאישור הגעה: ⟦SP-1⟧ ⟪REQ-1⟫ | שעה: 17:00 | יעד: 17:10 | סטטוס: בזמן' });
    expect(item(b).callup?.phase).toBe('callup_pending');
  });
  it('the requester is told only after the arrival decision', () => {
    const b = setup(); approve(b);
    const relay = () => b.push({ sender_name: 'P-241', text: 'סוג: יומן תדריך\nאיש צוות: x\nשאלה: עדכון?\nתשובה: עדכון מעמדת הפיקוד: אושר.' });
    relay(); expect(item(b).delivered).toBeFalsy();
    arrival(b, '17:05', 'בזמן'); b.decide('P-241', 'REQ-1', 'אישור הגעה', 'נועה אישרה הגעה ב־17:05');
    expect(item(b)).toMatchObject({ arrivalDecision: expect.anything(), decision: expect.objectContaining({ status: 'אושר' }) });
    relay(); expect(item(b).delivered).toBe(true);
  });
  it('accept_eta: the ACCEPTED call-up note confirms a late arrival and closes the synthetic question', () => {
    const b = setup(); approve(b); arrival(b, '17:30', 'מאוחר');
    b.decide('P-241', 'REQ-1', 'אישור הגעה', 'נועה אישרה הגעה ב־17:30');
    b.callup('SN-1', 'REQ-1', 'סגן מאיה כהן', '241', 'x', 'y', '17:30', 'המפקד אישר הגעה ב־17:30');
    const s = S(b); expect(s.inbox.find(i => i.id === 'REQ-1')!.callup).toMatchObject({ phase: 'callup_confirmed', eta: '17:30' });
    expect(s.inbox.find(i => i.id === 'REQ-1~ETA' && i.status === 'pending')).toBeUndefined();
  });
});
