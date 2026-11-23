import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConsoleState as Reduced } from '../../server/bus/reduce';
import type { DirectoryPayload, DocumentsPayload, Line, MissionPayload } from './types-v2';
export type { CrewState, InboxItem, StandbyState, LogEntry } from '../../server/bus/reduce';
export type { DecisionRec } from '../../server/bus/types';
export type ConsoleState = Reduced & {
  meta: { mode: 'mock' | 'live'; resetEnabled: boolean; voice: 'livekit' | 'mock' };
};

export type Conn = 'connecting' | 'live' | 'reconnecting' | 'down';

const LOCALE = 'en-US';

/** Live console state over SSE. After 3 failed reconnects the status is "down" until reconnect() is called. */
export function useConsoleState() {
  const [state, setState] = useState<ConsoleState | null>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [nonce, setNonce] = useState(0);
  const fails = useRef(0);
  useEffect(() => {
    const es = new EventSource('/api/stream');
    es.addEventListener('state', e => {
      setState(JSON.parse((e as MessageEvent).data));
      setConn('live');
      setUpdatedAt(new Date());
      fails.current = 0;
    });
    es.onerror = () => {
      fails.current++;
      if (fails.current >= 3) {
        setConn('down');
        es.close();
      } else setConn('reconnecting');
    };
    return () => es.close();
  }, [nonce]);
  return { state, conn, updatedAt, reconnect: () => { fails.current = 0; setConn('connecting'); setNonce(n => n + 1); } };
}

export function useMissionState() {
  const [mission, setMission] = useState<MissionPayload | null>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const refresh = useCallback(async () => {
    try {
      const r = await fetch('/api/mission');
      if (!r.ok) throw new Error(String(r.status));
      setMission(await r.json());
      setConn('live');
    } catch {
      setConn('down');
    }
  }, []);
  useEffect(() => {
    void refresh();
    const es = new EventSource('/api/stream');
    es.addEventListener('mission', e => {
      setMission(JSON.parse((e as MessageEvent).data));
      setConn('live');
    });
    es.onerror = () => setConn('reconnecting');
    return () => es.close();
  }, [refresh]);
  return { mission, conn, refresh };
}

export function useDocumentsState() {
  const [docs, setDocs] = useState<DocumentsPayload | null>(null);
  const load = useCallback(async () => {
    const r = await fetch('/api/documents');
    if (r.ok) setDocs(await r.json());
  }, []);
  useEffect(() => {
    void load();
    const es = new EventSource('/api/stream');
    es.addEventListener('documents', e => setDocs(JSON.parse((e as MessageEvent).data)));
    return () => es.close();
  }, [load]);
  return { docs, reload: load };
}

export async function fetchDirectory(): Promise<DirectoryPayload> {
  const r = await fetch('/api/directory');
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

export async function post<T = unknown>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'X-MBC-Console': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json() as Promise<T>;
}

export async function patch<T = unknown>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'PATCH',
    headers: { 'X-MBC-Console': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json() as Promise<T>;
}

export async function del(url: string): Promise<void> {
  const r = await fetch(url, { method: 'DELETE', headers: { 'X-MBC-Console': '1' } });
  if (!r.ok && r.status !== 204) throw new Error(`${r.status}`);
}

export async function uploadDocuments(files: File[]): Promise<DocumentsPayload['docs']> {
  const fd = new FormData();
  for (const f of files) fd.append('files', f);
  const r = await fetch('/api/documents', { method: 'POST', headers: { 'X-MBC-Console': '1' }, body: fd });
  if (!r.ok) throw new Error(String(r.status));
  const j = await r.json() as { docs: DocumentsPayload['docs'] };
  return j.docs;
}

/** Must be called synchronously inside the click handler, or popup blockers will stop it (UX-SPEC §3.4). */
export function openCallWindow(crewKey: string, mode: 'briefing' | 'callup', line: Line = 'operational'): Window | null {
  const callId = crypto.randomUUID();
  const w = window.open(`/call.html?id=${callId}&line=${line}`, `mbc-call-${callId}`, 'popup,width=480,height=760');
  if (w) void post('/api/calls', { callId, crewKey, mode, line }).catch(() => { /* the window shows its own error */ });
  return w;
}

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false });
export const hhmmss = (iso: string) => new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)} min ago`;
}
export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
}