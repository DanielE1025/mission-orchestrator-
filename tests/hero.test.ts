import { describe, it, expect } from 'vitest';
import { deriveHeroCounters } from '../web/src/hero.js';

describe('Hero counters derivation', () => {
  it('counts pending requests only (not questions)', () => {
    const state = {
      readiness: { level: 'ok', briefed: 2, total: 4, inCall: 1 },
      inbox: [
        { id: 'REQ-1', kind: 'request', status: 'pending' },
        { id: 'REQ-2', kind: 'request', status: 'approved' },
        { id: 'REQ-3', kind: 'question', status: 'pending' },
      ],
      standby: [{ status: 'available' }, { status: 'assigned' }],
    } as any;
    const h = deriveHeroCounters(state);
    expect(h.pendingRequests).toBe(1);
    expect(h.standbyAvailable).toBe(1);
  });
  it('maps readiness levels to ok/warn/danger for styling', () => {
    const mk = (level: 'ok' | 'risk' | 'no_go') => deriveHeroCounters({ readiness: { level, briefed: 0, total: 0, inCall: 0 }, inbox: [], standby: [] } as any);
    expect(mk('ok').readiness.level).toBe('ok');
    expect(mk('risk').readiness.level).toBe('warn');
    expect(mk('no_go').readiness.level).toBe('danger');
  });
});

