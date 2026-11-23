import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { t } from '../web/src/en';

describe('line picker (SIM)', () => {
  const src = readFileSync(new URL('../web/src/Operations.tsx', import.meta.url), 'utf8');
  it('passes line in openCallWindow and POST /api/calls', () => {
    expect(src).toContain("openCallWindow(key, mode, line)");
    expect(src).toContain('crew.call.line_menu');
    expect(t('crew.call.line_menu')).toBe('Simulated caller line (SIM)');
  });
  it('call window URL carries line query param', () => {
    const api = readFileSync(new URL('../web/src/api.ts', import.meta.url), 'utf8');
    expect(api).toMatch(/call\.html\?id=\$\{callId\}&line=\$\{line\}/);
  });
});