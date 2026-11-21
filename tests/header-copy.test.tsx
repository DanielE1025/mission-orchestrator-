import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { DemoBar } from '../web/src/App';
import { t } from '../web/src/he';

describe('header copy (Daniel): "לוח בקרה", no MBC / מסוף פיקוד / SIM in visible UI', () => {
  const src = readFileSync(new URL('../web/src/App.tsx', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  it('title strings', () => {
    expect(t('app.title')).toBe('לוח בקרה');
    for (const s of [t('app.title'), t('app.subtitle'), html.match(/<title>(.*?)<\/title>/)![1]]) expect(s).not.toMatch(/MBC|מסוף פיקוד|SIM/);
    expect(src).not.toMatch(/>SIM</);
  });
  it('single H1 ("לוח בקרה") and a main landmark with a skip-link target', () => {
    expect((src.match(/<h1\b/g) ?? []).length).toBe(1);
    // h1 accessible name must be exactly "לוח בקרה" (no badges inside the h1)
    expect(src).toMatch(/<h1>\{t\('app\.title'\)\}<\/h1>/);
    expect(src).toMatch(/<main id="main" className="grid" tabIndex=\{-1\}>/);
    expect(src).toMatch(/href="#crew-h"/);
    expect(src).not.toMatch(/main-cols/);
  });
  it('demo mode: a separate plain-Hebrew status bar, rendered only in mock mode', () => {
    expect(src).toMatch(/state\?\.meta\.mode === 'mock' && <DemoBar \/>/);
    const h = renderToStaticMarkup(<DemoBar />);
    expect(h).toContain('מצב הדגמה'); expect(h).toMatch(/^<div class="demo-bar"/); expect(h).not.toContain('SIM');
  });
});
