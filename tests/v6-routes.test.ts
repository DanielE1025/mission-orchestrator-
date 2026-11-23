import { describe, expect, it } from 'vitest';

describe('POST /api/accept-eta (mock)', async () => {
  const { default: app, state } = await import('../server/index.js');
  const H = { host: '127.0.0.1:4310', 'x-mbc-console': '1', 'content-type': 'application/json' };
  const post = (url: string, body: unknown, headers: Record<string, string> = H) => app.inject({ method: 'POST', url, headers, payload: JSON.stringify(body) });
  it('late ETA flow: guard, validation, state checks, then confirmation', async () => {
    for (let n = 0; n < 12 && !state().inbox.some(i => i.id === 'REQ-1'); n++) await post('/api/mock/advance', {});
    expect((await post('/api/accept-eta', { requestId: 'REQ-1', eta: '17:30' })).statusCode).toBe(409); // not approved yet
    expect((await post('/api/decisions', { requestId: 'REQ-1', action: 'approve' })).statusCode).toBe(200);
    expect(state().inbox.find(i => i.id === 'REQ-1')).toMatchObject({ group: 'in_progress', callup: { phase: 'callup_pending' } });
    expect((await post('/api/accept-eta', { requestId: 'REQ-1', eta: '17:30' })).statusCode).toBe(409); // no late time yet
    expect((await post('/api/mock/arrival', { crewKey: 'SN-1', answer: 'half past five' })).json()).toMatchObject({ action: 'late_question' });
    expect(state().inbox.find(i => i.id === 'REQ-1~ETA')).toMatchObject({ kind: 'question', lateEta: { eta: '17:30' } });
    // CSRF guard: no console header / foreign Origin → 403
    expect((await post('/api/accept-eta', { requestId: 'REQ-1', eta: '17:30' }, { host: H.host, 'content-type': 'application/json' })).statusCode).toBe(403);
    expect((await post('/api/accept-eta', { requestId: 'REQ-1', eta: '17:30' }, { ...H, origin: 'http://evil.test' })).statusCode).toBe(403);
    // zod
    for (const b of [{ requestId: 'REQ-1', eta: '5:30' }, { requestId: 'REQ-1~ETA', eta: '17:30' }, { requestId: 'REQ-١', eta: '17:30' }, { requestId: 'REQ-1', eta: '17:30', x: 1 }, { requestId: 'REQ-1', eta: '25:00' }])
      expect((await post('/api/accept-eta', b)).statusCode).toBe(400);
    expect((await post('/api/accept-eta', { requestId: 'REQ-1', eta: '17:45' })).statusCode).toBe(409); // not the time she gave
    // Approve stays forbidden on the synthetic open question (its id fails the decisions schema)
    expect((await post('/api/decisions', { requestId: 'REQ-1~ETA', action: 'approve' })).statusCode).toBe(400);
    const ok = await post('/api/accept-eta', { requestId: 'REQ-1', eta: '17:30' });
    expect(ok.statusCode).toBe(200); expect(ok.json()).toMatchObject({ status: 'callup_confirmed' });
    const s = state(); const i = s.inbox.find(x => x.id === 'REQ-1')!;
    expect(i).toMatchObject({ callup: { phase: 'callup_confirmed', eta: '17:30' }, arrivalDecision: expect.anything() });
    expect(i.group).not.toBe('in_progress');
    expect(s.inbox.some(x => x.id === 'REQ-1~ETA' && x.status === 'pending')).toBe(false);
    expect((await post('/api/accept-eta', { requestId: 'REQ-1', eta: '17:30' })).statusCode).toBe(409); // once only
  });
});
