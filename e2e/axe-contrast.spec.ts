import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('axe: 0 violations on console + call pages (full ruleset, mock)', async ({ page, request }) => {
  const h = { 'X-MBC-Console': '1', 'Content-Type': 'application/json' };
  await request.post('/api/reset', { headers: h, data: {} });
  for (let i = 0; i < 5; i++) await request.post('/api/mock/advance', { headers: h, data: {} });

  const tags = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] as const;
  const analyze = async (path: string, waitMs = 1200) => {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(waitMs);
    return new AxeBuilder({ page }).withTags([...tags]).analyze();
  };

  const consoleRes = await analyze('/');
  expect(consoleRes.violations, `console violations: ${consoleRes.violations.map(v => v.id).join(', ')}`).toEqual([]);

  const call = await request.post('/api/calls', { headers: h, data: { crewKey: 'P-241', mode: 'briefing' } });
  const callId = (await call.json()).callId as string | undefined;
  expect(callId).toBeTruthy();

  const callRes = await analyze(`/call.html?id=${callId}`, 1500);
  expect(callRes.violations, `call violations: ${callRes.violations.map(v => v.id).join(', ')}`).toEqual([]);
});

