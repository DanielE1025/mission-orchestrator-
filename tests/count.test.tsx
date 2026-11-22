import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Count, InProgress } from '../web/src/App';

describe('group counters (Rollo): "(n)" with no inner spaces, number in <bdi>', () => {
  it('Count renders "(n)" tight', () => {
    const h = renderToStaticMarkup(<Count n={2} />);
    expect(h).toBe('<span class="count">(<bdi>2</bdi>)</span>');
    expect(h.replace(/<[^>]+>/g, '')).toBe('(2)');
    expect(renderToStaticMarkup(<Count n={0} muted />)).toBe('<span class="count muted">(<bdi>0</bdi>)</span>');
  });
  it('In progress heading uses it', () => {
    const h = renderToStaticMarkup(<InProgress items={[]} names={new Map()} state={{ standby: [] } as never} startCall={() => true} />);
    expect(h).toContain('In progress <span class="count">(<bdi>0</bdi>)</span>');
    expect(h.replace(/<[^>]+>/g, '')).not.toMatch(/\(\s+\d|\d\s+\)/);
  });
});
