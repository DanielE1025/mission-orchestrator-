import { test, expect } from '@playwright/test';

async function bootMock({ page, request }: { page: any; request: any }) {
  const h = { 'X-MBC-Console': '1', 'Content-Type': 'application/json' };
  await request.post('/api/reset', { headers: h, data: {} });
  for (let i = 0; i < 6; i++) await request.post('/api/mock/advance', { headers: h, data: {} });

  await page.goto('/#/ops', { waitUntil: 'domcontentloaded' });
  const panels = page.locator('main#main.grid > .panel');
  await expect(panels).toHaveCount(4);
  await expect(panels.first()).toBeVisible();
  await expect(panels.nth(3)).toBeVisible();
  return panels;
}

test('mobile 390×844: grid stacks panels full-width with no overlap and no horizontal scroll', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await bootMock({ page, request });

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
  for (const r of info.rects) expect(r.width).toBeGreaterThanOrEqual(minWidth);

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

test('layout 761–799px: grid stacks panels in DOM order with no overlap and no horizontal scroll', async ({ page, request }) => {
  const assertStacked = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    await bootMock({ page, request });

    const info = await page.evaluate(() => {
      const de = document.documentElement;
      const clientWidth = de.clientWidth;
      const scrollWidth = de.scrollWidth;
      const panels = Array.from(document.querySelectorAll('main#main.grid > .panel')) as HTMLElement[];
      const rects = panels.map((el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
      });
      return { clientWidth, scrollWidth, rects };
    });

    expect(info.rects.length).toBe(4);
    expect(info.scrollWidth).toBeLessThanOrEqual(info.clientWidth + 1);

    const eps = 1; // tolerate subpixel rounding
    for (let i = 1; i < info.rects.length; i++) {
      expect(info.rects[i].top).toBeGreaterThanOrEqual(info.rects[i - 1].bottom - eps);
    }
  };

  await assertStacked(780);
  await assertStacked(761);
});

test('mobile 320×800: no horizontal scroll; panels keep DOM order; >=24×24 targets; skip link focuses #crew-h', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const panels = await bootMock({ page, request });

  // Skip link: target exists inside main, and activation moves focus to the target.
  await expect(page.locator('main#main #crew-h')).toHaveCount(1);
  const skip = page.locator('a.skip[href="#crew-h"]');
  await skip.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#crew-h')).toBeFocused();

  const info = await page.evaluate(() => {
    const de = document.documentElement;
    const clientWidth = de.clientWidth;
    const scrollWidth = de.scrollWidth;
    const panels = Array.from(document.querySelectorAll('main#main.grid > .panel')) as HTMLElement[];
    const orders = panels.map((el) => getComputedStyle(el).order);

    const roots = Array.from(document.querySelectorAll('header.top, main#main, footer.page-footer')) as HTMLElement[];
    const all = roots.flatMap((r) => Array.from(r.querySelectorAll('button, a[href], input, select, textarea, [role=\"button\"]')) as HTMLElement[]);
    const tooSmall = all
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const s = getComputedStyle(el);
        if (s.visibility === 'hidden' || s.display === 'none') return false;
        return true;
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { tag: el.tagName.toLowerCase(), id: el.id || null, w: r.width, h: r.height };
      })
      .filter((x) => x.w < 24 || x.h < 24);

    return { clientWidth, scrollWidth, orders, tooSmall };
  });

  expect(info.scrollWidth).toBeLessThanOrEqual(info.clientWidth + 1);
  for (const o of info.orders) expect(o).toBe('0'); // no CSS order on panels
  expect(info.tooSmall).toEqual([]);

  // Tab progression: first time focus enters each panel must match DOM order (0 → 1 → 2 → 3).
  const crewFirst = panels.nth(0).getByRole('button', { name: 'התחל שיחה' }).first();
  await crewFirst.focus();
  const seen: number[] = [];
  for (let i = 0; i < 140; i++) {
    const idx = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      const p = el?.closest?.('main#main.grid > .panel') as HTMLElement | null;
      if (!p) return null;
      const ps = Array.from(document.querySelectorAll('main#main.grid > .panel'));
      return ps.indexOf(p);
    });
    if (typeof idx === 'number' && idx >= 0 && !seen.includes(idx)) {
      seen.push(idx);
      if (seen.length === 4) break;
    }
    await page.keyboard.press('Tab');
  }
  expect(seen).toEqual([0, 1, 2, 3]);
});

