export type MissionSummary = {
  id: string; code: string; name: string; kind: string; summary: string; accent?: string; dateLabel?: string; base: string;
  takeoff: string; landing?: string; reportTime: string; reportPlace: string; docCount: number; readiness: 'ready' | 'partial' | 'empty';
  active: boolean; version?: number; publishedAt?: string;
  profile?: string; crewCount?: number; standbyCount?: number;
  agent?: { name: string; channel: string; lines: string }; sources?: Source[];
};
/** One data source behind the console or an agent answer. kind drives the LIVE / SNAPSHOT / INTERNAL / SYNTHETIC / DOC badge. */
export type Source = { kind: 'live' | 'snapshot' | 'internal' | 'synthetic' | 'doc' | 'channel'; label: string; at?: string };
export type Person = { key: string; name: string; first: string; role: string; aircraft?: string; flight?: string; lead?: boolean;
  standby?: boolean; covers?: string; report?: string; pronoun?: string; lines?: string[] };
export type Doc = { id: string; filename: string; type: string; type_label: string; mission_code?: string; version: number; title: string;
  chars: number; sections: number; issues: { level: 'error' | 'warning'; text: string }[] };
export type Wx = { place: string; event?: string; time?: string; role?: string; now?: string; forecast?: string; at?: string; sunset?: string; fetched?: string; error?: string };
export type Hosp = { name: string; lat: number; lon: number; near: string; km: number };
export type History = { id: string; date: string; name: string; profile: string; outcome: string; incidents: string[]; lesson: string; days_ago: number; why: string };
export type Issue = { id: string; severity: 'critical' | 'warning' | 'info'; title: string; detail: string; source: string; command_only?: boolean };
export type Point = { name: string; event?: string; time?: string; role?: string; public?: boolean; lat: number; lon: number; key_point?: boolean };
export type MissionDetail = MissionSummary & {
  roster: Person[]; points: Point[]; documents: Doc[];
  readinessDetail: { level: string; checks: { item: string; ok: boolean }[]; superseded: string[]; excluded: string[]; current: string[] };
  weather: Wx[]; weatherAt?: number; osm: { fetched?: string; hospitals?: Hosp[]; airfields?: Hosp[]; error?: string };
  history: History[]; lastActivity: History | null; issues: Issue[]; logistics: string; contacts: { name: string; detail: string }[];
  picture?: { version: number; approved?: string; title: string; sections: { title: string; roles: string[]; text: string }[] } | null;
};
export type Crew = Person & { status: 'not_called' | 'called' | 'briefed' | 'in_call'; topics: string[]; lastLine?: string; lastAt?: string;
  replacedBy?: string | null; update?: 'pending' | 'delivered' | null; callup?: { req: string; eta?: string; status?: string } | null };
export type InboxItem = { id: string; type: 'request' | 'question'; crewKey: string; crewName: string; category?: string; urgency: string;
  content: string; at?: string; status: string; note: string; replaces?: string; replacesName?: string; suggested?: string; suggestedName?: string;
  callup: { standby: string; standbyName: string; report?: string; phase: 'awaiting_call' | 'confirmed' | 'late' | 'declined'; eta?: string; accepted?: boolean } | null };
export type LogLine = { at?: string; crewKey?: string; crewName: string; q: string; a: string; path?: string; line?: string; topic?: string | null; src?: Source[] };
export type State = { mission: string; crew: Crew[]; inbox: InboxItem[]; log: LogLine[]; events: { at: string; text: string }[];
  calls: { id: string; crewKey: string; mode: string; line: string; startedAt: string }[]; channelError?: string | null;
  messages?: { id: string; at?: string; text: string; all: boolean; to: { key: string; name: string; delivered: boolean }[] }[] };

export async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const r = await fetch(path, {
    method,
    headers: method === 'GET' ? {} : { 'X-M03-Console': '1', ...(body === undefined || isForm ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error((data && (data.detail || data.error)) || `HTTP ${r.status}`);
  return data as T;
}

export const ROLE: Record<string, string> = {
  pilot: 'Pilot', navigator: 'Navigator', copilot: 'Co-pilot', loadmaster: 'Loadmaster', hoist_operator: 'Hoist operator',
  commander: 'Mission commander', municipal_manager: 'Municipal shift manager', police_liaison: 'Police liaison', ems_coordinator: 'EMS coordinator', civil_defense_officer: 'Civil Defense officer', standby_navigator: 'Standby navigator', standby_pilot: 'Standby pilot', standby_copilot: 'Standby co-pilot',
};
export const roleOf = (r: string) => ROLE[r] ?? r.replace(/_/g, ' ');
export const LINE: Record<string, string> = { operational: 'Operational line', civilian: 'Personal phone', unknown: 'Unknown number' };
export const hhmm = (iso?: string) => (iso ? iso.slice(11, 16) || iso.slice(0, 5) : '');
