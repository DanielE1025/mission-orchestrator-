import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('Branding + reduced motion', () => {
  it('TopBar renders local logos with alt text (not focusable)', () => {
    const src = readFileSync(new URL('../web/src/App.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/src="\/brand\/idf-placeholder\.svg" alt="צה״ל"/);
    expect(src).toMatch(/src="\/brand\/jeen-on-dark\.svg" alt="Jeen"/);
    expect(src).not.toMatch(/tabIndex=\{0\}[^}]*brand/);
  });
  it('Jeen logo assets are local SVGs in the brand palette (light + on-dark + mark)', () => {
    for (const f of ['jeen.svg', 'jeen-on-dark.svg', 'jeen-mark.svg']) {
      const svg = readFileSync(new URL(`../web/public/brand/${f}`, import.meta.url), 'utf8');
      for (const c of ['#E7B5EA', '#E25B4D', '#F4A955']) expect(svg).toContain(c);
      expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    }
    expect(readFileSync(new URL('../web/public/brand/jeen-on-dark.svg', import.meta.url), 'utf8')).toContain('fill="#FFFFFF"');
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

