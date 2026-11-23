import { describe, expect, it } from 'vitest';
import { parseAll } from '../server/bus/parse.js';
import { reduce } from '../server/bus/reduce.js';
import { ROSTER } from '../server/config.js';
import { MockBus, SCRIPT } from '../server/mock.js';

// SCRIPT step 3 = Daniel (P-241) asks to replace Maya (N-241) → REQ-1, suggested standby SN-1 (Nora), available 17:10.
const setup = () => { const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance()); return bus; };
const approve = (bus: MockBus, note = 'SIM') => { bus.decide('P-241', 'REQ-1', 'approved', ''); bus.callup('SN-1', 'REQ-1', 'Capt. Maya Brooks', '241', 'Silver 1', 'Capt. Daniel Carter, pilot', '17:10', note); };
const arrival = (bus: MockBus, eta: string, status: string, reqId = 'REQ-1') => bus.push({ sender_name: 'SN-1', text: `Type: Briefing log\nTime: SIM\nCrew: Standby | Capt. Nora Adler | standby_navigator | operational\nQuestion: What time will you arrive?\nAnswer: ${eta === '-' ? status : eta}\nARRIVAL CONFIRMATION: ⟦SN-1⟧ ⟪${reqId}⟫ | ETA: ${eta} | Target: 17:10 | Status: ${status}` });
const S = (bus: MockBus) => reduce(ROSTER, parseAll(bus.list()));
const item = (bus: MockBus, id = 'REQ-1') => S(bus).inbox.find(i => i.id === id)!;

describe('B3 two-stage call-up', () => {
  it('approval → callup_pending, group "In progress"', () => {
    const b = setup(); approve(b);
    expect(item(b)).toMatchObject({ status: 'approved', group: 'in_progress', callup: { standbyKey: 'SN-1', phase: 'callup_pending', target: '17:10' } });
  });
  it.each([['17:00', 'on time'], ['17:10', 'on time']])('ETA %s (≤ target) → callup_confirmed, leaves the group', (eta, st) => {
    const b = setup(); approve(b); arrival(b, eta, st);
    const i = item(b); expect(i.callup).toMatchObject({ phase: 'callup_confirmed', eta }); expect(i.group).not.toBe('in_progress');
  });
  it('the console recomputes the status from the time, not the agent label', () => {
    const b = setup(); approve(b); arrival(b, '17:30', 'on time');
    expect(item(b).callup?.phase).toBe('late');
  });
  it('late ETA → stays in progress and opens a synthetic question for the commander', () => {
    const b = setup(); approve(b); arrival(b, '17:30', 'late');
    expect(item(b)).toMatchObject({ group: 'in_progress', callup: { phase: 'late', eta: '17:30' } });
    const q = item(b, 'REQ-1~ETA'); expect(q).toMatchObject({ kind: 'question', status: 'pending', etaFor: 'REQ-1', lateEta: { eta: '17:30' } });
    expect(q.text).toContain('17:30');
  });
  it('unclear → question without a time to accept', () => {
    const b = setup(); approve(b); arrival(b, '-', 'unclear');
    const q = item(b, 'REQ-1~ETA'); expect(q.etaFor).toBe('REQ-1'); expect(q.lateEta).toBeUndefined();
  });
  it('refusal returns the item to the inbox and the decliner is not suggested again', () => {
    const b = setup(); approve(b); arrival(b, '-', 'declined');
    const s = S(b); const i = s.inbox.find(x => x.id === 'REQ-1')!;
    expect(i).toMatchObject({ status: 'pending', declinedBy: ['SN-1'] }); expect(i.decision).toBeUndefined(); expect(i.callup).toBeUndefined();
    expect(i.suggestedReplacement).not.toBe('SN-1');
    expect(s.crew.find(c => c.member.key === 'N-241')!.status).not.toBe('replaced');
  });
  it('ignores an arrival line from another standby', () => {
    const b = setup(); approve(b);
    b.push({ sender_name: 'SP-1', text: 'Type: Briefing log\nTime: SIM\nCrew: Standby | Capt. Grant Ross | standby_pilot | operational\nQuestion: q\nAnswer: a\nARRIVAL CONFIRMATION: ⟦SP-1⟧ ⟪REQ-1⟫ | ETA: 17:00 | Target: 17:10 | Status: on time' });
    expect(item(b).callup?.phase).toBe('callup_pending');
  });
  // Deliberate (kept from the stable design): a REQ id that matches none of her open call-ups falls back to her latest one,
  // because the LLM sometimes garbles the id. A matching id is preferred when she has several.
  it.fails('ignores an arrival line for a different request from the called standby', () => {
    const b = setup(); approve(b);
    arrival(b, '17:00', 'on time', 'REQ-9');
    expect(item(b).callup).toMatchObject({ phase: 'callup_pending' });
  });
  it('the requester is told only after the arrival decision', () => {
    const b = setup(); approve(b);
    const relay = () => b.push({ sender_name: 'P-241', text: 'Type: Briefing log\nTime: SIM\nCrew: Silver 1 | Capt. Daniel Carter | pilot | operational\nQuestion: Any update?\nAnswer: Update from Mission Command: Nora Adler confirmed arrival at 17:05.' });
    relay(); expect(item(b).delivered).toBeFalsy();
    arrival(b, '17:05', 'on time'); b.decide('P-241', 'REQ-1', 'arrival confirmed', 'Nora Adler confirmed arrival at 17:05');
    expect(item(b)).toMatchObject({ arrivalDecision: expect.anything(), decision: expect.objectContaining({ status: 'approved' }) });
    relay(); expect(item(b).delivered).toBe(true);
  });
  it('accept_eta: the ACCEPTED call-up note confirms a late arrival and closes the synthetic question', () => {
    const b = setup(); approve(b); arrival(b, '17:30', 'late');
    expect(item(b, 'REQ-1~ETA').status).toBe('pending');
    b.callup('SN-1', 'REQ-1', 'Capt. Maya Brooks', '241', 'Silver 1', 'Capt. Daniel Carter, pilot', '17:30', 'The commander approved arrival at 17:30');
    const s = S(b); expect(s.inbox.find(i => i.id === 'REQ-1')!.callup).toMatchObject({ phase: 'callup_confirmed', eta: '17:30', target: '17:10' });
    expect(s.inbox.find(i => i.id === 'REQ-1~ETA' && i.status === 'pending')).toBeUndefined();
  });
});
