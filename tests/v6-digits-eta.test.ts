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
      text: 'סוג: יומן תדריך\nאיש צוות: x\nשאלה: q\nתשובה: a\nבקשה לאישור: ⟪REQ-173535١⟫ [סוג: כוח אדם] [דחיפות: גבוהה] [תוכן: x]' }).filter(e => e.kind === 'request');
    expect(r).toMatchObject({ id: 'REQ-1735351' });
  });
  it('a decision with mixed digits targets the ASCII REQ', () => {
    const [d] = parseMessage({ id: 'x', timestamp: 't', session_id: 's', sender_name: 'P-241',
      text: 'סוג: החלטת מפקד\nהחלטת מפקד: ⟦P-241⟧ ⟪REQ-١٢⟫ | נושא: א | סטטוס: אושר | הערה: ב' });
    expect(d).toMatchObject({ kind: 'decision', reqId: 'REQ-12' });
  });
});

describe('ETA mirror (same vectors as tests_v6/test_logic.py, target 17:10)', () => {
  const d = (s: string) => etaDecision(s, '17:10');
  it.each(['17:05', '5:05', 'אני מגיעה ב-17:00', 'חמש אחר הצהריים', '16:50', '05:00', '05', 'חמש בבוקר', '١٧:٠٥', '１７:００'])('earlier/equal confirms: %s', s => expect(d(s).action).toBe('callup_confirmed'));
  it.each(['17:10', '5:10', 'חמש ועשרה', 'חמש ועשר דקות', '5:10 בערב', 'כן', 'בזמן'])('equal confirms at 17:10: %s', s => expect(d(s)).toEqual({ action: 'callup_confirmed', arrival: '17:10' }));
  it.each([['17:30', '17:30'], ['חמש וחצי', '17:30'], ['5:30', '17:30'], ['18:00', '18:00'], ['18', '18:00'], ['שש בערב', '18:00'], ['רבע לשש', '17:45'], ['۱۸:۰۰', '18:00'], ['٥:٣٠', '17:30']])('later → open question: %s', (s, a) => expect(d(s)).toEqual({ action: 'late_question', arrival: a }));
  it('12h time with minutes reads in the half-day nearest the target (hour-flip guard)', () => {
    expect(etaDecision('חמש וחצי', '05:10')).toEqual({ action: 'late_question', arrival: '05:30' });
    expect(etaDecision('5:05', '05:10')).toEqual({ action: 'callup_confirmed', arrival: '05:05' });
    expect(etaDecision('05:30', '17:10')).toEqual({ action: 'callup_confirmed', arrival: '05:30' }); // leading zero = literal 24h
  });
  it.each([['חמש', 5], ['עד חמש', 5], ['תעדכני שאני אוכל להגיע רק עד חמש', 5], ['5', 5], ['בשש', 6], ['٥', 5]])('ambiguous hour → one clarification: %s', (s, h) => expect(d(s)).toEqual({ action: 'clarify', hour: h }));
  it('qualifiers resolve the hour', () => { expect(d('חמש אחר הצהריים')).toMatchObject({ arrival: '17:00' }); expect(d('5 בבוקר')).toMatchObject({ arrival: '05:00' }); });
  it.each(['לא', 'לא יכולה', 'אני לא אגיע', 'לא אספיק להגיע'])('decline: %s', s => expect(d(s).action).toBe('callup_declined'));
  it.each(['מה?', 'אולי', ''])('unclear: %s', s => expect(d(s).action).toBe('unclear'));
});
