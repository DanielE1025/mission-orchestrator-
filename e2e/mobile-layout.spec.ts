import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

test('mobile 390×844: grid stacks panels full-width with no overlap and no horizontal scroll', async ({ page, request }) => {
  const h = { 'X-MBC-Console': '1', 'Content-Type': 'application/json' };
  await request.post('/api/reset', { headers: h, data: {} });
  for (let i = 0; i < 6; i++) await request.post('/api/mock/advance', { headers: h, data: {} });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);

  const info = await page.evaluate(() => {
    const de = document.documentElement;
    const clientWidth = de.clientWidth;
    const scrollWidth = de.scrollWidth;
    const panels = Array.from(document.querySelectorAll('main#main.grid > .panel')) as HTMLElement[];
    const rects = panels.map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    });
    return { clientWidth, scrollWidth, rects };
  });

  expect(info.rects.length).toBe(4);
  expect(info.scrollWidth).toBeLessThanOrEqual(info.clientWidth + 1);

  const minWidth = info.clientWidth * 0.9;
  for (const r of info.rects) {
    expect(r.width).toBeGreaterThanOrEqual(minWidth);
  }

  const intersects = (a: (typeof info)['rects'][number], b: (typeof info)['rects'][number]) => {
    const eps = 1; // tolerate subpixel rounding
    return a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps;
  };
  for (let i = 0; i < info.rects.length; i++) {
    for (let j = i + 1; j < info.rects.length; j++) {
      expect(intersects(info.rects[i], info.rects[j])).toBe(false);
    }
  }
});

