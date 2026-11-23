import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { DemoBar } from '../web/src/App';
import { t } from '../web/src/en';

describe('header copy (v2 English)', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  it('title strings and lang=en', () => {
    expect(t('app.title')).toBe('Operations');
    expect(html).toMatch(/lang="en"/);
    expect(html).toMatch(/dir="ltr"/);
    expect(html.match(/<title>(.*?)<\/title>/)![1]).not.toMatch(/SIM/);
  });
  it('product name on ops page', () => {
    expect(t('app.product')).toBe('Agent 03 · Mission Briefing Companion');
  });
  it('demo mode status bar in mock', () => {
    const h = renderToStaticMarkup(<DemoBar />);
    expect(h).toContain('Demo mode');
    expect(h).not.toContain('SIM');
  });
});