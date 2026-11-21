import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

type RGB = { r: number; g: number; b: number };

function clamp01(n: number) { return Math.min(1, Math.max(0, n)); }

function parseHex(hex: string): RGB {
  const h = hex.trim().replace(/^#/, '');
  if (h.length !== 6) throw new Error(`expected #rrggbb, got: ${hex}`);
  const r = Number.parseInt(h.slice(0, 2), 16);
  const g = Number.parseInt(h.slice(2, 4), 16);
  const b = Number.parseInt(h.slice(4, 6), 16);
  return { r, g, b };
}

function parseRgbOrRgba(s: string): { rgb: RGB; a: number } {
  const m = s.trim().match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+)\s*)?\)$/i);
  if (!m) throw new Error(`expected rgb()/rgba(), got: ${s}`);
  const r = Number(m[1]); const g = Number(m[2]); const b = Number(m[3]);
  const a = m[4] == null ? 1 : clamp01(Number(m[4]));
  return { rgb: { r, g, b }, a };
}

function compositeOver(fg: RGB, a: number, bg: RGB): RGB {
  const aa = clamp01(a);
  const r = Math.round(fg.r * aa + bg.r * (1 - aa));
  const g = Math.round(fg.g * aa + bg.g * (1 - aa));
  const b = Math.round(fg.b * aa + bg.b * (1 - aa));
  return { r, g, b };
}

function relLum({ r, g, b }: RGB): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: RGB, b: RGB): number {
  const L1 = relLum(a);
  const L2 = relLum(b);
  const [hi, lo] = L1 >= L2 ? [L1, L2] : [L2, L1];
  return (hi + 0.05) / (lo + 0.05);
}

function mustExtract(css: string, re: RegExp, label: string): string {
  const m = css.match(re);
  if (!m?.[1]) throw new Error(`failed to extract ${label}`);
  return m[1].trim();
}

function resolveVar(value: string, tokens: Record<string, string>): string {
  const m = value.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/i);
  if (!m) return value.trim();
  const tok = tokens[m[1]];
  if (!tok) throw new Error(`unresolved token ${m[1]} for value ${value}`);
  return tok.trim();
}

function extractTokens(css: string): Record<string, string> {
  const root = mustExtract(css, /:root\s*\{([\s\S]*?)\}/m, ':root block');
  const out: Record<string, string> = {};
  // Supports multiple decls per line (`--a:#fff; --b:#000;`)
  for (const m of root.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)\s*;/gi)) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

function extractRule(css: string, sel: string): { background: string; color: string } {
  const escSel = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const body = mustExtract(css, new RegExp(`${escSel}\\s*\\{([^}]*)\\}`, 'm'), `rule ${sel}`);
  const decls: Record<string, string> = {};
  for (const part of body.split(';')) {
    const t = part.trim();
    if (!t) continue;
    const idx = t.indexOf(':');
    if (idx < 0) continue;
    const k = t.slice(0, idx).trim().toLowerCase();
    const v = t.slice(idx + 1).trim();
    decls[k] = v;
  }
  const background = decls['background'];
  const color = decls['color'];
  if (!background) throw new Error(`failed to extract ${sel} background`);
  if (!color) throw new Error(`failed to extract ${sel} color`);
  return { background, color };
}

function resolveColor(expr: string, tokens: Record<string, string>): { rgb: RGB; a: number } {
  const v = resolveVar(expr, tokens);
  if (v.startsWith('#')) return { rgb: parseHex(v), a: 1 };
  if (v.startsWith('rgb')) return parseRgbOrRgba(v);
  throw new Error(`unsupported color: ${expr} → ${v}`);
}

describe('AA contrast: header status badge text vs badge background (from CSS source)', () => {
  it('all badge states meet >= 4.5:1 on #FFFFFF and on --bg', () => {
    const cssPath = path.join(process.cwd(), 'web', 'src', 'styles.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    const tokens = extractTokens(css);
    const bgToken = resolveVar('var(--bg)', tokens);
    expect(bgToken.toUpperCase()).toBe('#F9FAFB');

    const bases = [
      { name: '#FFFFFF', rgb: parseHex('#FFFFFF') },
      { name: '--bg', rgb: parseHex(bgToken) },
    ] as const;

    const states = [
      { name: 'demo', sel: '.tag.demo' },
      { name: 'live', sel: '.tag.live' },
      { name: 'warn', sel: '.tag.warn' },
      { name: 'down', sel: '.tag.down' },
    ] as const;

    for (const st of states) {
      const rule = extractRule(css, st.sel);
      const fg = resolveColor(rule.color, tokens);
      const bg = resolveColor(rule.background, tokens);
      expect(fg.a).toBe(1); // text color should be fully opaque

      for (const base of bases) {
        const bgRgb = bg.a === 1 ? bg.rgb : compositeOver(bg.rgb, bg.a, base.rgb);
        const ratio = contrast(fg.rgb, bgRgb);
        expect(ratio, `${st.name} on ${base.name} = ${ratio.toFixed(2)} (fg=${rule.color}, bg=${rule.background})`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

