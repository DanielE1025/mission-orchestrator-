import type { ConsoleState } from './api';
import { t } from './he';

export type HeroCounters = {
  readiness: { level: 'ok' | 'warn' | 'danger'; label: string };
  briefed: { briefed: number; total: number };
  pendingRequests: number;
  inCall: number;
  standbyAvailable: number;
};

export function deriveHeroCounters(state: ConsoleState): HeroCounters {
  const readiness = {
    level: ({ ok: 'ok', risk: 'warn', no_go: 'danger' } as const)[state.readiness.level],
    label: t(`readiness.${state.readiness.level}`),
  } as const;
  const pendingRequests = state.inbox.filter(i => i.kind === 'request' && i.status === 'pending').length;
  const standbyAvailable = state.standby.filter(s => s.status === 'available').length;
  return {
    readiness,
    briefed: { briefed: state.readiness.briefed, total: state.readiness.total },
    pendingRequests,
    inCall: state.readiness.inCall,
    standbyAvailable,
  };
}

