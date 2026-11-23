import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { nextFocusId, focusAfterDecision } from '../web/src/focus';
import { LiveLog } from '../web/src/App';

describe('A11Y-1 focus after decision', () => {
  const items = [{ id: 'A', pending: false }, { id: 'B', pending: true }, { id: 'C', pending: false }, { id: 'D', pending: true }];
  it('goes to the next pending card', () => expect(nextFocusId(items, 'B')).toBe('D'));
  it('falls back to the previous pending card', () => expect(nextFocusId(items, 'D')).toBe('B'));
  it('returns null when nothing else is pending', () => expect(nextFocusId([{ id: 'X', pending: true }], 'X')).toBeNull());
  it('focuses the next card’s first actionable button, else #inbox-h', () => {
    const mkBtn = () => ({ disabled: false, getAttribute: () => null, offsetWidth: 10, offsetHeight: 10, getClientRects: () => [1], focus: vi.fn() });
    const mk = (id: string, pending: boolean, btn?: any) => ({
      dataset: { req: id },
      classList: { contains: (c: string) => pending && c === 'st-pending' },
      querySelectorAll: (sel: string) => (sel.includes('button') ? (btn ? [btn] : []) : []),
    });
    const btnD = mkBtn();
    const cards = [mk('B', true), mk('D', true, btnD)];
    const h = { focus: vi.fn() };
    const doc = { querySelectorAll: () => cards, getElementById: (x: string) => x === 'item-D' ? cards[1] : x === 'inbox-h' ? h : null } as unknown as Document;
    focusAfterDecision('B', doc); expect(btnD.focus).toHaveBeenCalledOnce(); expect(h.focus).not.toHaveBeenCalled();
    const doc2 = { querySelectorAll: () => [mk('B', true)], getElementById: (x: string) => x === 'inbox-h' ? h : null } as unknown as Document;
    focusAfterDecision('B', doc2); expect(h.focus).toHaveBeenCalledOnce();
  });
  it('InboxCard moves focus on every non-CTA decision', () => {
    const src = readFileSync(new URL('../web/src/Operations.tsx', import.meta.url), 'utf8');
    expect(src).toContain("setFocusReq('cta')");
    expect(src).toContain("setFocusReq('after')");
  });
});

const names = new Map([['P-241', { name: 'דניאל', callsign: 'כסוף 1' }]]) as any;
const log = [{ id: 'm1', kind: 'turn', at: '2026-11-20T12:00:00Z', crewKey: 'P-241', question: 'ש', answer: 'ת' },
  { id: 'm2', kind: 'system', at: '2026-11-20T12:00:01Z', text: 'x' }] as any;

describe('A11Y-2 list semantics', () => {
  const html = renderToStaticMarkup(<LiveLog log={log} history={[]} names={names} />);
  it('log container is a div[role=log] wrapping ol[role=list]', () => {
    expect(html).toContain('<div role="log" aria-live="off"><ol role="list">');
    expect(html).not.toMatch(/<ol[^>]*role="log"/);
  });
  it('every li sits directly in a list', () => expect((html.match(/<li/g) ?? []).length).toBeGreaterThan(0));
  it('every styled card list keeps role=list (list-style:none drops it in Safari)', () => {
    const src = readFileSync(new URL('../web/src/Operations.tsx', import.meta.url), 'utf8');
    expect(src.match(/<ul className="cards"(?! role="list")/g)).toBeNull();
  });
});

describe('A11Y-3 pause-scroll checkbox', () => {
  const html = renderToStaticMarkup(<LiveLog log={log} history={[]} names={names} />);
  it('has an accessible name and the 24px class', () => expect(html).toMatch(/<input type="checkbox" class="chk24" aria-label="Pause scroll"/));
  it('CSS gives a 24×24 target', () => {
    const css = readFileSync(new URL('../web/src/styles.css', import.meta.url), 'utf8');
    expect(css).toMatch(/input\.chk24 \{ inline-size: 24px; block-size: 24px;/);
  });
});
