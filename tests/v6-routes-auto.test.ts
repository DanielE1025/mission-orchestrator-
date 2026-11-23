import { describe, expect, it } from 'vitest';

describe('on-time arrival → requester decision written once (mock)', async () => {
  const { default: app, state, busList } = await import('../server/index.js') as any;
  const H = { host: '127.0.0.1:4310', 'x-mbc-console': '1', 'content-type': 'application/json' };
  const post = (url: string, body: unknown) => app.inject({ method: 'POST', url, headers: H, payload: JSON.stringify(body) });
  it('confirms, notifies the requester exactly once; refusal case is covered in v6-callup', async () => {
    for (let n = 0; n < 12 && !state().inbox.some((i: any) => i.id === 'REQ-1'); n++) await post('/api/mock/advance', {});
    expect((await post('/api/decisions', { requestId: 'REQ-1', action: 'approve' })).statusCode).toBe(200);
    expect((await post('/api/mock/arrival', { crewKey: 'SN-1', answer: '17:00' })).json()).toMatchObject({ action: 'callup_confirmed' });
    for (let n = 0; n < 20 && !state().inbox.find((i: any) => i.id === 'REQ-1').arrivalDecision; n++) await new Promise(r => setTimeout(r, 20));
    await post('/api/mock/advance', {}); await new Promise(r => setTimeout(r, 50)); // more broadcasts must not re-send
    const decs = (busList() as { text: string }[]).filter(m => /Status: arrival confirmed/.test(m.text));
    expect(decs).toHaveLength(1); expect(decs[0].text).toContain('⟦P-241⟧ ⟪REQ-1⟫');
    expect(state().inbox.find((i: any) => i.id === 'REQ-1')).toMatchObject({ callup: { phase: 'callup_confirmed', eta: '17:00' } });
  });
  it('mock arrival refuses non-standby keys and calls with no open call-up', async () => {
    expect((await post('/api/mock/arrival', { crewKey: 'P-241', answer: '17:00' })).statusCode).toBe(400);
    expect((await post('/api/mock/arrival', { crewKey: 'SP-1', answer: '17:00' })).statusCode).toBe(409);
  });
});
