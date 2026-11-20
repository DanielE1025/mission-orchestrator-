import { useEffect, useRef, useState } from 'react';
import type { ConsoleState as Reduced } from '../../server/bus/reduce';
export type { CrewState, InboxItem, StandbyState, LogEntry } from '../../server/bus/reduce';
export type { DecisionRec } from '../../server/bus/types';
export type ConsoleState = Reduced & { meta: { mode: 'mock' | 'live'; resetEnabled: boolean; voice: 'livekit' | 'mock' } };

export type Conn = 'connecting' | 'live' | 'reconnecting' | 'down';

/** Live console state over SSE. After 3 failed reconnects the status is "down" until reconnect() is called. */
export function useConsoleState() {
  const [state, setState] = useState<ConsoleState | null>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [nonce, setNonce] = useState(0);
  const fails = useRef(0);
  useEffect(() => {
    const es = new EventSource('/api/stream');
    es.addEventListener('state', e => { setState(JSON.parse((e as MessageEvent).data)); setConn('live'); setUpdatedAt(new Date()); fails.current = 0; });
    es.onerror = () => {
      fails.current++;
      if (fails.current >= 3) { setConn('down'); es.close(); } else setConn('reconnecting');
    };
    return () => es.close();
  }, [nonce]);
  return { state, conn, updatedAt, reconnect: () => { fails.current = 0; setConn('connecting'); setNonce(n => n + 1); } };
}

export async function post<T = unknown>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'X-MBC-Console': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json() as Promise<T>;
}

/** Must be called synchronously inside the click handler, or popup blockers will stop it (UX-SPEC §3.4). */
/** The URL carries only an opaque call id (no key, name or code); the call is registered right after opening. */
export function openCallWindow(crewKey: string, mode: 'briefing' | 'callup'): Window | null {
  const callId = crypto.randomUUID();
  const w = window.open(`/call.html?id=${callId}`, `mbc-call-${callId}`, 'popup,width=480,height=760');
  if (w) void post('/api/calls', { callId, crewKey, mode }).catch(() => { /* the window shows its own error */ });
  return w;
}

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false });
export const hhmmss = (iso: string) => new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 60 ? `לפני ${s} ש׳` : `לפני ${Math.floor(s / 60)} ד׳`;
}
