import { describe, expect, it } from 'vitest';
import { assertAllowed, GuardError } from '../server/guard.js';
import { ORIGINALS } from '../server/config.js';

const C = { flowId: 'copy-flow-1', agentId: 'copy-agent-1', toolId: 'copy-tool-1', busSession: 'mbc-console-bus' };
const LF = 'https://langflow.prod.jeenai.app', JT = 'https://api.talk.jeenai.app/api/v1';

describe('write guard (allowlist)', () => {
  it('allows running the copy flow and clearing the console bus', () => {
    expect(() => assertAllowed('POST', `${LF}/api/v1/run/copy-flow-1`, '{}', C)).not.toThrow();
    process.env.MBC_ALLOW_LIVE_RESET = '1';
    expect(() => assertAllowed('DELETE', `${LF}/api/v1/monitor/messages/session/mbc-console-bus`, undefined, C)).not.toThrow();
    expect(() => assertAllowed('POST', `${JT}/chat/new`, JSON.stringify({ agent_id: 'copy-agent-1' }), C)).not.toThrow();
    delete process.env.MBC_ALLOW_LIVE_RESET;
  });
  it('allows PATCH only on the configured copy flow', () => {
    const body = JSON.stringify({ description: 'v2 test flow' });
    expect(() => assertAllowed('PATCH', `${LF}/api/v1/flows/${C.flowId}`, body, C)).not.toThrow();
    expect(() => assertAllowed('PATCH', `${LF}/api/v1/flows/${ORIGINALS.flowId}`, body, C)).toThrow(GuardError);
    expect(() => assertAllowed('PATCH', `${LF}/api/v1/flows/other-flow`, body, C)).toThrow(GuardError);
    expect(() => assertAllowed('PATCH', `${LF}/api/v1/flows/${C.flowId}`, JSON.stringify({ id: ORIGINALS.flowId }), C)).toThrow(GuardError);
  });
  it.each([
    ['POST', `${LF}/api/v1/run/${ORIGINALS.flowId}`, '{}'],
    ['DELETE', `${LF}/api/v1/monitor/messages/session/mbc-command-bus`, undefined],
    ['PUT', `${JT}/agents/${ORIGINALS.agentId}`, '{}'],
    ['POST', `${JT}/chat/new`, JSON.stringify({ agent_id: ORIGINALS.agentId })],
    ['POST', `${JT}/chat/new`, JSON.stringify({ agent_id: 'someone-else' })],
    ['POST', `${LF}/api/v1/run/copy-flow-1`, JSON.stringify({ x: ORIGINALS.toolId })],
    ['POST', `https://evil.example/api/v1/run/copy-flow-1`, '{}'],
  ])('blocks %s %s', (m, u, b) => { expect(() => assertAllowed(m, u, b, C)).toThrow(GuardError); });
  it('blocks running the flow when no copy id is configured', () => {
    expect(() => assertAllowed('POST', `${LF}/api/v1/run/`, '{}', { ...C, flowId: '' })).toThrow(GuardError);
  });
});

describe('/bye beacon route', async () => {
  const { default: app } = await import('../server/index.js');
  const H = { host: '127.0.0.1:4310' };
  it('needs our Origin (no header allowed, but no Origin → 403)', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await app.inject({ method: 'POST', url: `/api/calls/${id}/bye`, headers: H })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/api/calls/${id}/bye`, headers: { ...H, origin: 'http://evil.test' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/api/calls/${id}/bye`, headers: { ...H, origin: 'http://127.0.0.1:4310' } })).statusCode).toBe(200);
  });
});

describe('decisions by item kind (QA OQ-01)', async () => {
  const { default: app, state } = await import('../server/index.js');
  const H = { host: '127.0.0.1:4310', 'x-mbc-console': '1', 'content-type': 'application/json' };
  it('a question takes only "answer"; a request never takes "answer"', async () => {
    for (let n = 0; n < 12 && !state().inbox.some(i => i.kind === 'question'); n++) await app.inject({ method: 'POST', url: '/api/mock/advance', headers: H, payload: '{}' });
    const q = state().inbox.find(i => i.kind === 'question')!; const r = state().inbox.find(i => i.kind === 'request')!;
    expect(q && r).toBeTruthy();
    for (const action of ['approve', 'reject', 'forward'])
      expect((await app.inject({ method: 'POST', url: '/api/decisions', headers: H, payload: JSON.stringify({ requestId: q.id, action }) })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/api/decisions', headers: H, payload: JSON.stringify({ requestId: r.id, action: 'answer', note: 'x' }) })).statusCode).toBe(409);
    expect(state().inbox.find(i => i.id === q.id)!.status).toBe('pending');
  });
});

describe('call lifecycle as the call window sends it', async () => {
  const { default: app, state } = await import('../server/index.js');
  const H = { host: '127.0.0.1:4310', 'x-mbc-console': '1' };
  it('DELETE without a body (no Content-Type) ends the call', async () => {
    const callId = '11111111-1111-4111-8111-111111111111';
    expect((await app.inject({ method: 'POST', url: '/api/calls', headers: { ...H, 'content-type': 'application/json' }, payload: JSON.stringify({ callId, crewKey: 'P-241', mode: 'briefing' }) })).statusCode).toBe(200);
    expect(state().crew.find(c => c.member.key === 'P-241')!.activeCalls).toBe(1);
    expect((await app.inject({ method: 'DELETE', url: `/api/calls/${callId}`, headers: H })).statusCode).toBe(200);
    expect(state().crew.find(c => c.member.key === 'P-241')!.activeCalls).toBe(0);
  });
});
