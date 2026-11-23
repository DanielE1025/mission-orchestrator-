import { test, expect } from '@playwright/test';

test('main landmark is the grid container (boxed), contains all panels, skip link focuses crew heading', async ({ page, request }) => {
  const h = { 'X-MBC-Console': '1', 'Content-Type': 'application/json' };
  await request.post('/api/reset', { headers: h, data: {} });
  for (let i = 0; i < 5; i++) await request.post('/api/mock/advance', { headers: h, data: {} });

  await page.goto('/#/ops', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('main#main')).toBeVisible();

  const main = page.locator('main#main.grid');
  await expect(main).toBeVisible();

  const info = await page.evaluate(() => {
    const m = document.querySelector('main#main') as HTMLElement | null;
    const crewH = document.getElementById('crew-h') as HTMLElement | null;
    if (!m) return null;
    const r = m.getBoundingClientRect();
    const display = getComputedStyle(m).display;
    const panelCount = m.querySelectorAll(':scope > .panel').length;
    const hasLog = !!m.querySelector(':scope > .log');
    const crewTabIndex = crewH?.getAttribute('tabindex');
    return { display, w: r.width, h: r.height, panelCount, hasLog, crewTabIndex };
  });
  expect(info).toBeTruthy();
  expect(info!.display).not.toBe('contents');
  expect(info!.w).toBeGreaterThan(0);
  expect(info!.h).toBeGreaterThan(0);
  expect(info!.panelCount).toBe(4);
  expect(info!.hasLog).toBe(true);
  expect(info!.crewTabIndex).toBe('-1');

  // Skip link is intentionally off-screen until focus; activate it via keyboard.
  await page.keyboard.press('Tab');
  await expect(page.locator('a.skip')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#crew-h')).toBeFocused();
});

