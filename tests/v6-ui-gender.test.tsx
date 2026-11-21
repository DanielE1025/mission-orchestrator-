import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InProgress } from '../web/src/App';
import { callAgain, noAnswer, busTime, NO_ANSWER_MS } from '../web/src/callup';
import { genderOf as gWeb, gw } from '../web/src/gender';
import { genderOf as gSrv } from '../server/bus/gender.js';
import { roleOf, t } from '../web/src/he';
import { parseAll } from '../server/bus/parse.js';
import { reduce } from '../server/bus/reduce.js';
import { ROSTER } from '../server/config.js';
import { MockBus, SCRIPT } from '../server/mock.js';
import { arrivalSentence } from '../server/live.js';

const T0 = new Date('2026-11-20T03:00:00Z');
const approved = (roster = ROSTER) => {
  const bus = new MockBus(); SCRIPT.slice(0, 3).forEach(() => bus.advance());
  bus.decide('P-241', 'REQ-1', 'אושר', ''); bus.callup('SN-1', 'REQ-1', 'סגן מאיה כהן', '241', 'x', 'y', '17:10');
  return { bus, s: reduce(roster, parseAll(bus.list())) };
};
const render = (s: ReturnType<typeof reduce>, now?: number) => {
  const names = new Map(ROSTER.map(m => [m.key, { name: m.name, callsign: m.callsign }]));
  return renderToStaticMarkup(<InProgress items={s.inbox.filter(i => i.group === 'in_progress')} names={names} state={s as never} startCall={() => true} now={now} />);
};
afterEach(() => { vi.useRealTimers(); });

describe('"בתהליך" card (Rollo)', () => {
  it('just approved (no call yet): "קרא ל{שם}", btn-secondary, not the green call style', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const { s } = approved();
    const h = render(s);
    expect(h).toContain('קרא לסרן נועה אדלר'); expect(h).not.toContain('התקשר שוב');
    expect(h).toMatch(/class="btn-secondary"[^>]*>.*קרא ל/); expect(h).not.toContain('btn-call');
  });
  it('after a call to the replacement has ended: "התקשר שוב ל{שם}"', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const { bus } = approved();
    vi.advanceTimersByTime(60_000);
    bus.push({ sender_name: 'SN-1', text: 'סוג: יומן תדריך\nאיש צוות: x\nשאלה: q\nתשובה: a' }); // the call reached the agent, now closed
    const h = render(reduce(ROSTER, parseAll(bus.list())));
    expect(h).toContain('התקשר שוב לסרן נועה אדלר'); expect(h).toMatch(/class="btn-secondary"[^>]*>.*התקשר שוב/);
  });
  it('5 minutes after the call-up with no answer: "התקשר שוב ל"; at 4:59 still "קרא ל"', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const { s } = approved();
    const since = busTime(s.inbox.find(i => i.id === 'REQ-1')!.callup!.since); // mock bus stamps are T0 + n ms
    vi.setSystemTime(since + NO_ANSWER_MS - 1000); expect(render(s)).toContain('קרא לסרן נועה אדלר'); expect(render(s)).not.toContain('התקשר שוב'); // 4:59
    vi.setSystemTime(since + NO_ANSWER_MS); expect(render(s)).toContain('התקשר שוב לסרן נועה אדלר');                                       // 5:00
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
  it('card titles inside the "בתהליך" group are h4 under the h3 group heading', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const h = render(approved().s);
    expect(h).toMatch(/<h3 id="inprog-h"/); expect(h).toMatch(/<h4 id="item-REQ-1-h"/); expect(h).not.toMatch(/<h3 id="item-/);
  });
  it('"אין מענה להקפצה" only after 5 minutes with no arrival answer (fake timers, item timestamp)', () => {
    vi.useFakeTimers(); vi.setSystemTime(T0); const { bus, s } = approved();
    expect(render(s)).not.toContain('אין מענה להקפצה');
    vi.advanceTimersByTime(NO_ANSWER_MS - 1000); expect(render(s)).not.toContain('אין מענה להקפצה');
    vi.advanceTimersByTime(2000); expect(render(s)).toContain('אין מענה להקפצה');
    // an answer (late time) ends the "no answer" state even after 5 minutes
    bus.push({ sender_name: 'SN-1', text: 'סוג: יומן תדריך\nאיש צוות: x\nשאלה: q\nתשובה: a\nאישור הגעה: ⟦SN-1⟧ ⟪REQ-1⟫ | שעה: 17:30 | יעד: 17:10 | סטטוס: מאוחר' });
    expect(render(reduce(ROSTER, parseAll(bus.list())))).not.toContain('אין מענה להקפצה');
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

describe('gender: unknown names get NEUTRAL wording, never masculine by default', () => {
  it('web and server rules are identical', () => {
    for (const n of ['סרן נועה אדלר', 'מאיה', 'סרן דניאל', 'סא״ל רון לוי', 'אלכס', 'סרן שחר טל', '', 'נועם', 'רוני'])
      expect(gSrv(n)).toBe(gWeb(n));
    expect([gWeb('נועה'), gWeb('דניאל'), gWeb('אלכס'), gWeb('נועם'), gWeb('רוני')]).toEqual(['f', 'm', 'n', 'n', 'n']);
    // Ragnar: unisex names are neutral, never masculine by default
    for (const g of [gWeb, gSrv]) { expect(g('סרן גיל רוזן')).toBe('n'); expect(g('סא״ל רון לוי')).toBe('n'); expect(g('גיל')).toBe('n'); expect(g('רון')).toBe('n'); }
    expect(roleOf({ role: 'pilot', name: 'סרן גיל רוזן' })).toBe('טייס/ת');
  });
  it('roles and pills', () => {
    expect(roleOf({ role: 'navigator', name: 'סרן נועה אדלר' })).toBe('נווטת');
    expect(roleOf({ role: 'navigator', name: 'סגן עומר שחר' })).toBe('נווט');
    expect(roleOf({ role: 'navigator', name: 'סרן אלכס' })).toBe('נווט/ת');
    expect(gw('אלכס', 'אישרה', 'אישר', 'אישור הגעה')).toBe('אישור הגעה');
    expect(t('alert.unbriefed.urgent', { name: 'אלכס', n: 3 })).not.toMatch(/מגיע |תודרך$/);
  });
  it('console question text for an unknown-gender standby is neutral', () => {
    const roster = ROSTER.map(m => (m.key === 'SN-1' ? { ...m, name: 'סרן אלכס אדלר' } : m));
    const { bus } = approved(roster);
    bus.push({ sender_name: 'SN-1', text: 'סוג: יומן תדריך\nאיש צוות: x\nשאלה: q\nתשובה: a\nאישור הגעה: ⟦SN-1⟧ ⟪REQ-1⟫ | שעה: 17:30 | יעד: 17:10 | סטטוס: מאוחר' });
    const q = reduce(roster, parseAll(bus.list())).inbox.find(i => i.id === 'REQ-1~ETA')!;
    expect(q.text).toBe('אלכס אדלר: הגעה אפשרית רק ב־17:30 (יעד 17:10)');
    const k = reduce(ROSTER, parseAll(bus.list())).inbox.find(i => i.id === 'REQ-1~ETA')!;
    expect(k.text).toContain('נועה אדלר יכולה רק ב־17:30');
  });
  it('arrival sentence: f / m / neutral', () => {
    expect(arrivalSentence('REQ-1', 'arrival_confirmed', 'נועה', '17:05', 'P-241', 'f')).toContain('נועה מגיעה ב־17:05');
    expect(arrivalSentence('REQ-1', 'arrival_confirmed', 'גיל', '17:05', 'P-241', 'm')).toContain('גיל מגיע ב־17:05');
    const n = arrivalSentence('REQ-1', 'accept_eta', 'אלכס', '17:30', 'P-241', 'n');
    expect(n).toContain('אלכס, הגעה ב־17:30'); expect(n).not.toMatch(/מגיע /);
  });
});
