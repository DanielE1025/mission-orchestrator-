import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('Branding + reduced motion', () => {
  it('TopBar renders local logos with alt text (not focusable)', () => {
    const src = readFileSync(new URL('../web/src/App.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/src="\/brand\/idf-placeholder\.svg" alt="צה״ל"/);
    expect(src).toMatch(/src="\/brand\/jeen\.svg" alt="Jeen"/);
    expect(src).not.toMatch(/tabIndex=\{0\}[^}]*brand/);
  });
  it('CSS disables animations/transitions under prefers-reduced-motion', () => {
    const css = readFileSync(new URL('../web/src/styles.css', import.meta.url), 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none !important;[\s\S]*transition: none !important;/);
  });
  it('never uses --brand as a text color', () => {
    const css = readFileSync(new URL('../web/src/styles.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/color:\s*var\(--brand\)/);
  });
});

