import { COPIES, ORIGINALS, DO_NOT_USE, LANGFLOW_BASE, JEEN_TALK_BASE } from './config.js';

export class GuardError extends Error {}

type Rule = { method: string; test: (u: URL) => boolean };

const lf = (u: URL) => u.origin === new URL(LANGFLOW_BASE).origin;
const jt = (u: URL) => u.href.startsWith(JEEN_TALK_BASE);
const nonEmpty = (id: string) => id.length > 0;

/** Allowlist: the only non-GET requests the server may send. Everything else is blocked. */
export function rules(c = COPIES): Rule[] {
  return [
    { method: 'POST', test: u => lf(u) && nonEmpty(c.flowId) && u.pathname === `/api/v1/run/${c.flowId}` },
    // The single allowed deletion (BRIEF §4.5): our copy's bus, from the reset button, and only once enabled.
    { method: 'DELETE', test: u => lf(u) && process.env.MBC_ALLOW_LIVE_RESET === '1' && u.pathname === `/api/v1/monitor/messages/session/${c.busSession}` },
    { method: 'POST', test: u => jt(u) && u.pathname.endsWith('/chat/new') },
    { method: 'POST', test: u => jt(u) && u.pathname.endsWith('/livekit/token') },
    // v2 "Publish to agent": the copy flow's data nodes + English structure (server/publish.ts), copy flow only.
    { method: 'PATCH', test: u => lf(u) && nonEmpty(c.flowId) && u.pathname === `/api/v1/flows/${c.flowId}` },
    // Per-call exact greeting (first name) on the copy agent only.
    { method: 'PUT', test: u => jt(u) && nonEmpty(c.agentId) && u.pathname.endsWith(`/agents/${c.agentId}`) },
  ];
}

const DENY = [ORIGINALS.flowId, ORIGINALS.agentId, ORIGINALS.toolId, ORIGINALS.busSession, ...DO_NOT_USE];

export function assertAllowed(method: string, url: string, body?: string, c = COPIES): void {
  const m = method.toUpperCase();
  if (m === 'GET') return;
  const u = new URL(url);
  const hay = url + (body ?? '');
  // Second line of defence: an original id anywhere in a write is always refused (except the
  // literal commander-bus name never appears in our bodies, so any hit is a bug).
  for (const id of DENY) if (hay.includes(id)) throw new GuardError(`blocked: write references an original (${m} ${u.pathname})`);
  if (!rules(c).some(r => r.method === m && r.test(u))) throw new GuardError(`blocked: not on allowlist (${m} ${u.pathname})`);
  if (m === 'POST' && jt(u)) { // every Jeen Talk write must target the copy agent
    const agent = body ? (JSON.parse(body).agent_id as string | undefined) : undefined;
    if (!agent || agent !== c.agentId) throw new GuardError('blocked: session must be on the copy agent');
  }
}

export async function guardedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  assertAllowed(init.method ?? 'GET', url, typeof init.body === 'string' ? init.body : undefined);
  const headers = new Headers(init.headers);
  headers.set('User-Agent', 'curl/8.7.1'); // Cloudflare blocks default UAs
  return fetch(url, { ...init, headers });
}
