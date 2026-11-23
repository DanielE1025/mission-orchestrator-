import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InProgress } from '../web/src/App';
import { callAgain, noAnswer, busTime, NO_ANSWER_MS } from '../web/src/callup';
import { genderOf as gWeb, gw as webWording } from '../web/src/gender';
import { genderOf as gSrv, gw as serverWording } from '../server/bus/gender.js';
import { roleOf, t } from '../web/src/en';
import { parseAll } from '../server/bus/parse.js';
import { reduce } from '../server/bus/reduce.js';
import { ROSTER } from '../server/config.js';
import { MockBus, SCRIPT } from '../server/mock.js';
import { arrivalSentence } from '../server/live.js';

const T0 = new Date('2026-11-20T03:00:00Z');
const approved = () => {
  const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance());
  bus.decide('P-241', 'REQ-1', 'approved', ''); bus.callup('SN-1', 'REQ-1', 'Capt. Maya Brooks', '241', 'Silver 1', 'Capt. Daniel Carter, pilot', '17:10');
  return { bus, s: reduce(ROSTER, parseAll(bus.list())) };
};
const render = (s: ReturnType<typeof reduce>, now?: number) => {
  const names = new Map(ROSTER.map(m => [m.key, { name: m.name, callsign: m.callsign }]));
  return renderToStaticMarkup(<InProgress items={s.inbox.filter(i => i.group === 'in_progress')} names={names} state={s as never} startCall={() => true} now={now} />);
};
afterEach(() => { vi.useRealTimers(); });

describe('"In progress" card (Rollo)', () => {
  it('just approved: "Call Capt. Nora Adler" uses the secondary button', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const { s } = approved();
    const h = render(s);
    expect(h).toContain('Call Capt. Nora Adler'); expect(h).not.toContain('again');
    expect(h).toMatch(/class="btn-secondary"[^>]*>.*Call/); expect(h).not.toContain('btn-call');
  });
  it('after a call to the replacement has ended: "Call Capt. Nora Adler again"', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const { bus } = approved();
    vi.advanceTimersByTime(60_000);
    bus.push({ sender_name: 'SN-1', text: 'Type: Briefing log\nTime: SIM\nCrew: Standby | Capt. Nora Adler | standby_navigator | operational\nQuestion: q\nAnswer: a' }); // the call reached the agent, now closed
    const h = render(reduce(ROSTER, parseAll(bus.list())));
    expect(h).toContain('Call Capt. Nora Adler again'); expect(h).toMatch(/class="btn-secondary"[^>]*>.*again/);
  });
  it('5 minutes after the call-up with no answer: "Call again"; at 4:59 still "Call"', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const { s } = approved();
    const since = busTime(s.inbox.find(i => i.id === 'REQ-1')!.callup!.since); // mock bus stamps are T0 + n ms
    vi.setSystemTime(since + NO_ANSWER_MS - 1000); expect(render(s)).toContain('Call'); expect(render(s)).not.toContain('again'); // 4:59
    vi.setSystemTime(since + NO_ANSWER_MS); expect(render(s)).toMatch(/Call .* again/);                                       // 5:00
  });
  it('callAgain: a turn before the call-up or an open call is not an ended call', () => {
    const since = '2026-11-20 15:00:00.000000 UTC'; const t0 = busTime(since);
    expect(callAgain({ since }, { status: 'called' }, t0)).toBe(false);                                                    // just approved
    expect(callAgain({ since }, { status: 'called', lastTurnAt: '2026-11-20 14:59:00.000000 UTC' }, t0 + 1000)).toBe(false); // pre-call-up chat
    expect(callAgain({ since }, { status: 'in_callup', lastTurnAt: '2026-11-20 15:01:00.000000 UTC' }, t0 + 61_000)).toBe(false); // call still open
    expect(callAgain({ since }, { status: 'called', lastTurnAt: '2026-11-20 15:01:00.000000 UTC' }, t0 + 61_000)).toBe(true);   // call ended
    expect(callAgain({ since }, { status: 'called' }, t0 + NO_ANSWER_MS - 1)).toBe(false);
    expect(callAgain({ since }, { status: 'called' }, t0 + NO_ANSWER_MS)).toBe(true);
  });
  it('card titles inside the "In progress" group are h4 under the h3 group heading', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const h = render(approved().s);
    expect(h).toMatch(/<h3 id="inprog-h"/); expect(h).toMatch(/<h4 id="item-REQ-1-h"/); expect(h).not.toMatch(/<h3 id="item-/);
  });
  it('"No answer to call-up" only after 5 minutes with no arrival answer (fake timers, item timestamp)', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const { bus, s } = approved();
    expect(render(s)).not.toContain('No answer to call-up');
    vi.advanceTimersByTime(NO_ANSWER_MS - 1000); expect(render(s)).not.toContain('No answer to call-up');
    vi.advanceTimersByTime(2000); expect(render(s)).toContain('No answer to call-up');
    // an answer (late time) ends the "no answer" state even after 5 minutes
    bus.push({ sender_name: 'SN-1', text: 'Type: Briefing log\nTime: SIM\nCrew: Standby | Capt. Nora Adler | standby_navigator | operational\nQuestion: q\nAnswer: a\nARRIVAL CONFIRMATION: ⟦SN-1⟧ ⟪REQ-1⟫ | ETA: 17:30 | Target: 17:10 | Status: late' });
    expect(render(reduce(ROSTER, parseAll(bus.list())))).not.toContain('No answer to call-up');
  });
  it('noAnswer reads Langflow bus timestamps and ignores other phases', () => {
    const since = '2026-11-20 10:14:52.815589 UTC'; const t0 = busTime(since);
    expect(Number.isFinite(t0)).toBe(true);
    expect(noAnswer({ phase: 'callup_pending', since }, t0 + NO_ANSWER_MS - 1)).toBe(false);
    expect(noAnswer({ phase: 'callup_pending', since }, t0 + NO_ANSWER_MS)).toBe(true);
    expect(noAnswer({ phase: 'late', since }, t0 + 10 * NO_ANSWER_MS)).toBe(false);
    expect(noAnswer({ phase: 'callup_pending' }, t0 + 10 * NO_ANSWER_MS)).toBe(false);
  });
});

describe('neutral English wording', () => {
  it.each([...ROSTER.map(member => member.name), 'Alex Adler', ''])('uses neutral gender and wording for %j', name => {
    expect(gSrv(name)).toBe('n');
    expect(gWeb(name)).toBe('n');
    expect(serverWording(name, 'she', 'he', 'they')).toBe('they');
    expect(webWording(name, 'she', 'he', 'they')).toBe('they');
  });

  it('uses neutral English wording even when a legacy name reaches the web helper', () => {
    const name = '\u05de\u05d0\u05d9\u05d4';
    expect([gWeb(name), webWording(name, 'she', 'he', 'they')]).toEqual(['n', 'they']);
  });

  it('uses the same role wording for every name', () => {
    for (const name of ['Capt. Nora Adler', 'Capt. Daniel Carter', 'Alex Adler']) {
      expect(roleOf({ role: 'pilot', name })).toBe('Pilot');
      expect(roleOf({ role: 'navigator', name })).toBe('Navigator');
      expect(t('alert.unbriefed.urgent', { name, n: 3 })).toBe(`${name}: arrival in 3 min, still not briefed`);
    }
  });

  it.each(['Nora', 'Alex'])('uses the same late ETA wording for %s', firstName => {
    const roster = ROSTER.map(member => member.key === 'SN-1'
      ? { ...member, firstName, name: `Capt. ${firstName} Adler` }
      : member);
    const { bus } = approved();
    bus.push({ sender_name: 'SN-1',
      text: `Type: Briefing log\nTime: SIM\nCrew: Standby | Capt. ${firstName} Adler | standby_navigator | operational\nQuestion: What time will you arrive?\nAnswer: 17:30\nARRIVAL CONFIRMATION: ⟦SN-1⟧ ⟪REQ-1⟫ | ETA: 17:30 | Target: 17:10 | Status: late` });
    const question = reduce(roster, parseAll(bus.list())).inbox.find(item => item.id === 'REQ-1~ETA');
    expect(question?.text).toBe(`Capt. ${firstName} Adler can only make it by 17:30 (target 17:10)`);
  });

  it('uses neutral arrival sentences for every legacy gender argument', () => {
    for (const [name, gender] of [['Nora', 'f'], ['Grant', 'm'], ['Alex', 'n']]) {
      expect(arrivalSentence('REQ-1', 'arrival_confirmed', name, '17:05', 'P-241', gender))
        .toBe(`Arrival confirmation on ⟪REQ-1⟫ for ⟦P-241⟧: ${name} arrives at 17:05.`);
      expect(arrivalSentence('REQ-1', 'accept_eta', name, '17:30', 'P-241', gender))
        .toBe(`Arrival confirmation on ⟪REQ-1⟫ for ⟦P-241⟧: ${name} arrives at 17:30. The commander approves the late arrival.`);
    }
  });
});
