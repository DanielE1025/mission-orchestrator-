import { test, expect } from '@playwright/test';

test('footer (disclaimer + demo bar) stays within viewport at 1440×900 and 1280×720 (mock)', async ({ page, request }) => {
  const h = { 'X-MBC-Console': '1', 'Content-Type': 'application/json' };
  await request.post('/api/reset', { headers: h, data: {} });
  for (let i = 0; i < 6; i++) await request.post('/api/mock/advance', { headers: h, data: {} });

  const assertFooterInViewport = async (w: number, hgt: number) => {
    await page.setViewportSize({ width: w, height: hgt });
    await page.goto('/#/ops', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page.locator('footer.page-footer')).toBeVisible();
    await expect(page.locator('footer.page-footer .demo-bar')).toBeVisible();

    const info = await page.evaluate(() => {
      const footer = document.querySelector('footer.page-footer') as HTMLElement | null;
      const demo = document.querySelector('footer.page-footer .demo-bar') as HTMLElement | null;
      if (!footer || !demo) return null;
      const fr = footer.getBoundingClientRect();
      const dr = demo.getBoundingClientRect();
      return { footerBottom: fr.bottom, demoBottom: dr.bottom, innerH: window.innerHeight };
    });
    expect(info).toBeTruthy();
    expect(info!.footerBottom).toBeLessThanOrEqual(info!.innerH + 1);
    expect(info!.demoBottom).toBeLessThanOrEqual(info!.innerH + 1);
  };

  await assertFooterInViewport(1440, 900);
  await assertFooterInViewport(1280, 720);
});

