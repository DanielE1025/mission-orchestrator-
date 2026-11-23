import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { t } from '../web/src/en';

beforeEach(() => {
  vi.stubGlobal('EventSource', class {
    addEventListener() {}
    close() {}
    onerror: null = null;
  } as unknown as typeof EventSource);
});

describe('Mission Documents page', () => {
  const src = readFileSync(new URL('../web/src/pages/Documents.tsx', import.meta.url), 'utf8');
  it('includes upload, publish, readiness, and weather sections', () => {
    expect(src).toContain('docs.intro');
    expect(src).toContain('docs.publish');
    expect(src).toContain('docs.readiness');
    expect(src).toContain('docs.weather');
    const api = readFileSync(new URL('../web/src/api.ts', import.meta.url), 'utf8');
    expect(api).toContain("fd.append('files'");
  });
  it('publish flow supports force after 409', () => {
    expect(src).toContain("status === 409");
    expect(src).toContain('publish_force');
    expect(t('docs.publish_force_confirm')).toBe('Publish anyway');
  });
});