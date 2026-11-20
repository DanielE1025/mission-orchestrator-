/** Where keyboard focus goes after a decision removes the card's action buttons (WCAG 2.4.3).
 *  Next still-pending card after the current one, else the previous pending one, else null (caller falls back to #inbox-h). */
export function nextFocusId(items: { id: string; pending: boolean }[], current: string): string | null {
  const i = items.findIndex(x => x.id === current);
  const after = items.slice(i + 1).find(x => x.pending && x.id !== current);
  const before = items.slice(0, Math.max(i, 0)).reverse().find(x => x.pending && x.id !== current);
  return (after ?? before)?.id ?? null;
}

export function focusAfterDecision(current: string, doc: Document = document): void {
  const items = [...doc.querySelectorAll<HTMLElement>('#inbox-panel li.item')].map(el => ({ id: el.dataset.req ?? '', pending: el.classList.contains('st-pending') }));
  const id = nextFocusId(items, current);
  const el = (id && doc.getElementById(`item-${id}`)) || doc.getElementById('inbox-h');
  el?.focus();
}
