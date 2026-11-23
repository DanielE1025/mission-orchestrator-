import { describe, expect, it } from 'vitest';
import { asciiDigits } from '../server/bus/digits.js';
import { etaDecision } from '../server/bus/eta.js';
import { parseMessage } from '../server/bus/parse.js';

describe('\\p{Nd} digit normalization in the console parser (Floki QA: REQ-173535١)', () => {
  it('maps Arabic-Indic, Persian and fullwidth digits to ASCII', () => {
    expect(asciiDigits('REQ-173535١')).toBe('REQ-1735351');
    expect(asciiDigits('۱۲:۳۰ ٠٥:٠٥ ０５:００')).toBe('12:30 05:05 05:00');
  });
  it('a REQ id with an Arabic-Indic digit is parsed as the ASCII id', () => {
    const [r] = parseMessage({ id: 'x', timestamp: 't', session_id: 's', sender_name: 'P-241',
      text: 'Type: Briefing log\nTime: SIM\nCrew: Silver 1 | Capt. Daniel Carter | pilot | operational\nQuestion: q\nAnswer: a\nREQUEST FOR APPROVAL: ⟪REQ-173535١⟫ [Category: personnel] [Urgency: high] [Content: x]' }).filter(e => e.kind === 'request');
    expect(r).toMatchObject({ id: 'REQ-1735351' });
  });
  it('a decision with mixed digits targets the ASCII REQ', () => {
    const [d] = parseMessage({ id: 'x', timestamp: 't', session_id: 's', sender_name: 'P-241',
      text: 'Type: Commander decision\nCOMMANDER DECISION: ⟦P-241⟧ ⟪REQ-١٢⟫ | Subject: Replacement | Status: approved | Note: SIM' });
    expect(d).toMatchObject({ kind: 'decision', reqId: 'REQ-12' });
  });
});

describe('ETA mirror (English speech, target 17:10)', () => {
  const d = (s: string) => etaDecision(s, '17:10');
  it.each(['17:05', '5:05', 'I will arrive at 17:00', 'five in the afternoon', '5 pm', '16:50', '05:00', '05', 'five in the morning', '١٧:٠٥', '１７:００'])('earlier/equal confirms: %s', s => expect(d(s).action).toBe('callup_confirmed'));
  it.each(['17:10', '5:10', 'five ten', 'ten minutes past five', '5:10 pm', 'yes', 'on time'])('equal confirms at 17:10: %s', s => expect(d(s)).toEqual({ action: 'callup_confirmed', arrival: '17:10' }));
  it.each([['17:30', '17:30'], ['half past five', '17:30'], ['5:30', '17:30'], ['18:00', '18:00'], ['18', '18:00'], ['six pm', '18:00'], ['quarter to six', '17:45'], ['۱۸:۰۰', '18:00'], ['٥:٣٠', '17:30']])('later → open question: %s', (s, a) => expect(d(s)).toEqual({ action: 'late_question', arrival: a }));
  it('12h time with minutes reads in the half-day nearest the target (hour-flip guard)', () => {
    expect(etaDecision('half past five', '05:10')).toEqual({ action: 'late_question', arrival: '05:30' });
    expect(etaDecision('5:05', '05:10')).toEqual({ action: 'callup_confirmed', arrival: '05:05' });
    expect(etaDecision('05:30', '17:10')).toEqual({ action: 'callup_confirmed', arrival: '05:30' }); // leading zero = literal 24h
  });
  it.each([['five', 5], ['by five', 5], ['Please tell them I can only arrive by five', 5], ['5', 5], ['at six', 6], ['٥', 5]])('ambiguous hour → one clarification: %s', (s, h) => expect(d(s)).toEqual({ action: 'clarify', hour: h }));
  it('qualifiers resolve the hour', () => { expect(d('five in the afternoon')).toMatchObject({ arrival: '17:00' }); expect(d('5 pm')).toMatchObject({ arrival: '17:00' }); expect(d('5 am')).toMatchObject({ arrival: '05:00' }); });
  it.each(['no', "no I can't", "I won't come", "I won't make it"])('decline: %s', s => expect(d(s).action).toBe('callup_declined'));
  it.each(['What?', 'Maybe', ''])('unclear: %s', s => expect(d(s).action).toBe('unclear'));
});
