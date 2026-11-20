/** Where keyboard focus goes after a decision removes the card's action buttons (WCAG 2.4.3).
 *  Next still-pending card after the current one, else the previous pending one, else null (caller falls back to #inbox-h). */
export function nextFocusId(items: { id: string; pending: boolean }[], current: string): string | null {
  const i = items.findIndex(x => x.id === current);
  const after = items.slice(i + 1).find(x => x.pending && x.id !== current);
  const before = items.slice(0, Math.max(i, 0)).reverse().find(x => x.pending && x.id !== current);
  return (after ?? before)?.id ?? null;
}

function firstActionableButton(root: HTMLElement): HTMLButtonElement | null {
  const visible = (el: Element) => {
    const e = el as HTMLElement;
    return !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  };
  const ok = (b: HTMLButtonElement) => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && visible(b);
  const prefer = root.querySelectorAll<HTMLButtonElement>('.actions button, .menu button');
  for (const b of prefer) if (ok(b)) return b;
  const any = root.querySelectorAll<HTMLButtonElement>('button');
  for (const b of any) if (ok(b)) return b;
  return null;
}

export function focusAfterDecision(current: string, doc: Document = document): void {
  const cards = [...doc.querySelectorAll<HTMLElement>('#inbox-panel li.item')];
  const items = cards.map(el => ({ id: el.dataset.req ?? '', pending: el.classList.contains('st-pending') }));
  const id = nextFocusId(items, current);
  const card = (id && doc.getElementById(`item-${id}`)) as HTMLElement | null;
  const el = (card && firstActionableButton(card)) || doc.getElementById('inbox-h');
  el?.focus();
}
