import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('axe: 0 violations on console + call pages (full ruleset, mock)', async ({ page, request }) => {
  const h = { 'X-MBC-Console': '1', 'Content-Type': 'application/json' };
  await request.post('/api/reset', { headers: h, data: {} });
  for (let i = 0; i < 6; i++) await request.post('/api/mock/advance', { headers: h, data: {} });

  const tags = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] as const;
  const analyze = async (path: string, viewport: { width: number; height: number }, waitMs = 1200) => {
    await page.setViewportSize(viewport);
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect(path === '/' ? page.locator('main#main') : page.locator('.call main')).toBeVisible();
    if (path === '/') {
      // Prefer a state where the suggested replacement ("מחליף מוצע") card is visible.
      for (let i = 0; i < 8; i++) {
        if (await page.locator('.repl').first().isVisible().catch(() => false)) break;
        await request.post('/api/mock/advance', { headers: h, data: {} });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.locator('main#main')).toBeVisible();
      }
      await expect(page.locator('.repl').first()).toBeVisible();
      // Let the entry animation (opacity) settle, otherwise axe may sample mid-transition.
      await page.waitForTimeout(300);
    } else {
      await page.waitForTimeout(waitMs);
    }
    return new AxeBuilder({ page }).withTags([...tags]).analyze();
  };

  for (const vp of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }] as const) {
    const consoleRes = await analyze('/', vp);
    expect(consoleRes.violations, `console violations (${vp.width}×${vp.height}): ${consoleRes.violations.map(v => v.id).join(', ')}`).toEqual([]);
  }

  const call = await request.post('/api/calls', { headers: h, data: { crewKey: 'P-241', mode: 'briefing' } });
  const callId = (await call.json()).callId as string | undefined;
  expect(callId).toBeTruthy();

  for (const vp of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }] as const) {
    const callRes = await analyze(`/call.html?id=${callId}`, vp, 1500);
    expect(callRes.violations, `call violations (${vp.width}×${vp.height}): ${callRes.violations.map(v => v.id).join(', ')}`).toEqual([]);
  }
});

