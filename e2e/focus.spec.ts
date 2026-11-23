import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

type Active = { tag: string; id: string; name: string };

async function activeDesc(page: Page): Promise<Active> {
  return page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e) return { tag: '<null>', id: '', name: '' };
    const name = (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    return { tag: e.tagName.toLowerCase(), id: e.id ?? '', name };
  });
}

async function expectedAfter(page: Page, currentReqId: string): Promise<Active> {
  return page.evaluate((current) => {
    const desc = (e: Element | null): Active => {
      const el = e as HTMLElement | null;
      if (!el) return { tag: '<null>', id: '', name: '' };
      const name = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      return { tag: el.tagName.toLowerCase(), id: el.id ?? '', name };
    };
    const visible = (el: Element) => {
      const h = el as HTMLElement;
      return !!(h.offsetWidth || h.offsetHeight || h.getClientRects().length);
    };
    const firstActionable = (li: HTMLElement) => {
      const prefer = li.querySelectorAll<HTMLButtonElement>('.actions button, .menu button');
      for (const b of prefer) if (!b.disabled && b.getAttribute('aria-disabled') !== 'true' && visible(b)) return b;
      const any = li.querySelectorAll<HTMLButtonElement>('button');
      for (const b of any) if (!b.disabled && b.getAttribute('aria-disabled') !== 'true' && visible(b)) return b;
      return null;
    };
    const all = [...document.querySelectorAll<HTMLElement>('#inbox-panel li.item')];
    const items = all.map(li => ({ id: li.dataset.req ?? '', pending: li.classList.contains('st-pending'), li }));
    const idx = items.findIndex(x => x.id === current);
    const after = idx >= 0 ? items.slice(idx + 1).find(x => x.pending && x.id !== current) : undefined;
    const before = idx >= 0 ? items.slice(0, idx).reverse().find(x => x.pending && x.id !== current) : undefined;
    const target = (after ?? before)?.li ?? null;
    const btn = target ? firstActionable(target) : null;
    return desc(btn ?? document.getElementById('inbox-h'));
  }, currentReqId);
}

async function resetAndAdvance(request: APIRequestContext) {
  const h = { 'X-MBC-Console': '1', 'Content-Type': 'application/json' };
  await request.post('/api/reset', { headers: h, data: {} });
  for (let i = 0; i < 5; i++) await request.post('/api/mock/advance', { headers: h, data: {} });
}

test('focus never drops to <body> after inbox decisions (mock)', async ({ page, request }) => {
  const rows: { action: string; at100ms: string; at1500ms: string; pass: string }[] = [];

  const runCase = async (
    action: string,
    run: () => Promise<{ expected: 'cta'; currentReqId: string } | { expected: 'normal'; currentReqId: string }>,
  ) => {
    await resetAndAdvance(request);
    await page.goto('/#/ops', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);

    const plan = await run();

    await page.waitForTimeout(100);
    const a100 = await activeDesc(page);
    await page.waitForTimeout(1400);
    const exp = plan.expected === 'normal' ? await expectedAfter(page, plan.currentReqId) : null;
    const a1500 = await activeDesc(page);

    const pass = a100.tag !== 'body' && a1500.tag !== 'body';
    rows.push({
      action,
      at100ms: `${a100.tag}${a100.id ? `#${a100.id}` : ''} ${JSON.stringify(a100.name)}`,
      at1500ms: `${a1500.tag}${a1500.id ? `#${a1500.id}` : ''} ${JSON.stringify(a1500.name)}`,
      pass: pass ? 'PASS' : 'FAIL',
    });

    expect(a100.tag, `${action}: activeElement @100ms must not be <body>`).not.toBe('body');
    expect(a1500.tag, `${action}: activeElement @1.5s must not be <body>`).not.toBe('body');

    // At 1.5s: must be a button, or #inbox-h if nothing else is pending. Landing on the <li> is a fail.
    expect(a1500.tag, `${action}: focus must not land on the card <li>`).not.toBe('li');
    if (a1500.id === 'inbox-h') expect(a1500.tag).toBe('h2');
    else expect(a1500.tag, `${action}: final focus must be a <button> (or #inbox-h)`).toBe('button');

    if (plan.expected === 'normal' && exp) {
      if (exp.id === 'inbox-h') expect(a1500.id).toBe('inbox-h');
      else expect(`${a1500.tag}#${a1500.id} ${a1500.name}`).toBe(`${exp.tag}#${exp.id} ${exp.name}`);
    }

    if (plan.expected === 'cta') {
      // v6: an approved replacement moves to the "בתהליך" group; its call CTA is the card's btn-secondary
      const cta = page.locator(`#inbox-panel li.st-in_progress#item-${plan.currentReqId} button.btn-secondary`).first();
      await expect(cta).toBeVisible({ timeout: 10_000 });
      await expect(cta).toBeFocused();
    }
  };

  await runCase('approve (request w/ replacement → CTA)', async () => {
    const item = page.locator('li.item.st-pending:has(.repl):has(button[aria-label^="אשר בקשה"])').first();
    await expect(item).toBeVisible();
    const approve = item.locator('button[aria-label^="אשר בקשה"]').first();
    const current = await approve.evaluate(b => b.closest('li.item')?.dataset.req ?? '');
    await approve.focus();
    expect((await activeDesc(page)).tag).toBe('button');
    await page.keyboard.press('Enter');
    return { expected: 'cta', currentReqId: current };
  });

  await runCase('reject request', async () => {
    const reject = page.locator('button[aria-label^="דחה בקשה"]').first();
    const current = await reject.evaluate(b => b.closest('li.item')?.dataset.req ?? '');
    await reject.focus();
    expect((await activeDesc(page)).tag).toBe('button');
    await page.keyboard.press('Space');
    const note = page.locator('textarea').first();
    await note.fill('בדיקה');
    const submit = page.locator('button[type=submit]', { hasText: /שלח/ });
    await submit.focus();
    expect((await activeDesc(page)).tag).toBe('button');
    await page.keyboard.press('Enter');
    return { expected: 'normal', currentReqId: current };
  });

  await runCase('forward request', async () => {
    const fwd = page.locator('button[aria-label^="העבר בקשה"]').first();
    const current = await fwd.evaluate(b => b.closest('li.item')?.dataset.req ?? '');
    await fwd.focus();
    expect((await activeDesc(page)).tag).toBe('button');
    await page.keyboard.press('Enter');
    const to = page.locator('.menu button').first();
    await to.focus();
    expect((await activeDesc(page)).tag).toBe('button');
    await page.keyboard.press('Enter');
    return { expected: 'normal', currentReqId: current };
  });

  await runCase('forward question', async () => {
    const fwdq = page.locator('button[aria-label^="העבר שאלה"]').first();
    const current = await fwdq.evaluate(b => b.closest('li.item')?.dataset.req ?? '');
    await fwdq.focus();
    expect((await activeDesc(page)).tag).toBe('button');
    await page.keyboard.press('Enter');
    const to = page.locator('.menu button').first();
    await to.focus();
    expect((await activeDesc(page)).tag).toBe('button');
    await page.keyboard.press('Enter');
    return { expected: 'normal', currentReqId: current };
  });

  await runCase('answer question', async () => {
    const reply = page.locator('button[aria-label^="השב לשאלה"]').first();
    const current = await reply.evaluate(b => b.closest('li.item')?.dataset.req ?? '');
    await reply.focus();
    expect((await activeDesc(page)).tag).toBe('button');
    await page.keyboard.press('Enter');
    const note = page.locator('textarea').first();
    await note.fill('תשובה');
    const submit = page.locator('button[type=submit]', { hasText: /שלח/ });
    await submit.focus();
    expect((await activeDesc(page)).tag).toBe('button');
    await page.keyboard.press('Enter');
    return { expected: 'normal', currentReqId: current };
  });

  console.table(rows);
  expect(rows.every(r => r.pass === 'PASS')).toBeTruthy();
});

