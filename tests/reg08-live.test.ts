// REG-08 on the live code path: the flow writes the decision with the wrong target (⟦N-241⟧).
// LiveBus is stubbed (no network); everything else is the real server.
import { describe, expect, it, vi } from 'vitest';
import { MockBus, SCRIPT } from '../server/mock.js';

const said: string[] = [];
const mb = new MockBus(); SCRIPT.slice(0, 3).forEach(() => mb.advance());
vi.mock('../server/live.js', async orig => {
  const real = await orig<typeof import('../server/live.js')>();
  class LiveBus {
    constructor(_b: () => void) {}
    start() { return 0; }
    list() { return mb.list(); }
    async refresh() {}
    async reset() { mb.reset(); }
    async commanderSays(text: string) { said.push(text); mb.decide('N-241', text.match(/⟪(REQ-\d+)⟫/)![1], 'approved', ''); }
  }
  return { ...real, LiveBus };
});
Object.assign(process.env, { MBC_MODE: 'live', JEEN_API_KEY: 'test', JEEN_JWT: 'test', MBC_COMMANDER_ID: 'test' });

describe('REG-08 live path (stubbed channel)', async () => {
  const { default: app, state } = await import('../server/index.js');
  const H = { host: '127.0.0.1:4310', 'x-mbc-console': '1', 'content-type': 'application/json' };
  it('misrouted decision → 502, sent once, CMD-0 warning, item not approved, standby untouched', async () => {
    expect(state().meta.mode).toBe('live');
    const r = await app.inject({ method: 'POST', url: '/api/decisions', headers: H, payload: JSON.stringify({ requestId: 'REQ-1', action: 'approve' }) });
    expect(r.statusCode).toBe(502);
    expect(r.json()).toMatchObject({ error: 'decision misrouted', to: 'N-241' });
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('⟦P-241⟧');
    const s = state();
    expect(s.inbox.find(i => i.id === 'REQ-1')!.status).toBe('misrouted');
    expect(s.standby.find(x => x.member.key === 'SN-1')!.status).toBe('available');
    expect(s.log.some(e => e.kind === 'system' && e.crewKey === 'CMD-0' && /recorded for N-241 instead of P-241/.test(e.text))).toBe(true);
  }, 30000);
});
