import { COPIES, LANGFLOW_BASE, JEEN_TALK_BASE, ORIGINALS, ROSTER } from './config.js';
import { guardedFetch } from './guard.js';
import { hasSecret, secret } from './env.js';
import { publishedState } from './publish.js';
import { loadReference } from './reference.js';
import type { BusMessage } from './bus/types.js';

const API = `${LANGFLOW_BASE}/api/v1`;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Read-mostly view of the copy's command channel. Writes go only through the commander turn and the reset. */
export class LiveBus {
  private cache: BusMessage[] = [];
  private onChange: () => void;
  lastError: string | null = null;
  constructor(onChange: () => void) { this.onChange = onChange; }

  list() { return [...this.cache]; }

  async refresh() {
    try {
      const r = await guardedFetch(`${API}/monitor/messages?flow_id=${COPIES.flowId}&session_id=${COPIES.busSession}`, { headers: { 'x-api-key': secret('JEEN_API_KEY') } });
      if (!r.ok) throw new Error(`bus read ${r.status}`);
      const d = await r.json();
      const msgs: BusMessage[] = (Array.isArray(d) ? d : d.messages ?? []).filter((m: BusMessage) => m.session_id === COPIES.busSession);
      const changed = msgs.length !== this.cache.length || msgs.some((m, i) => m.id !== this.cache[i]?.id);
      this.cache = [...msgs].sort((a, b) => a.timestamp.localeCompare(b.timestamp)); this.lastError = null;
      if (changed) this.onChange();
    } catch (e) { this.lastError = (e as Error).message; } // message only; never headers
  }

  start(ms = 2000) { void this.refresh(); return setInterval(() => void this.refresh(), ms); }

  /** Fresh commander session per server start AND per reset: the flow's agent keeps chat memory per session, so a
   *  reused session made the commander "remember" decisions from before the reset (e.g. "this is a duplicate"). */
  cmdSession = `console-cmd-desk-${Date.now()}`;

  /** One commander turn on the copy flow. The commander id comes from env and never leaves the server. */
  async commanderSays(text: string): Promise<void> {
    const body = JSON.stringify({ input_value: text, input_type: 'chat', output_type: 'chat', session_id: this.cmdSession,
      tweaks: { 'TextInput-talk1': { input_value: commanderId() }, 'JeenLanguageModel-cyl4j': { access_token: secret('JEEN_JWT') } } });
    const r = await guardedFetch(`${API}/run/${COPIES.flowId}?stream=false`, { method: 'POST', body,
      headers: { 'x-api-key': secret('JEEN_API_KEY'), 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(150000) });
    if (!r.ok) throw new Error(`flow run ${r.status}`);
    await r.text(); // the answer itself is not needed: we confirm from the channel
  }

  async reset() {
    const r = await guardedFetch(`${API}/monitor/messages/session/${COPIES.busSession}`, { method: 'DELETE', headers: { 'x-api-key': secret('JEEN_API_KEY') } });
    if (!r.ok && r.status !== 404) throw new Error(`reset ${r.status}`);
    this.cmdSession = `console-cmd-desk-${Date.now()}`;
    await this.refresh();
  }
}

/** The commander's flow identity: from the published mission (name::PIN::operational), else the legacy env value. */
export function commanderId() {
  // Published commander row, else the built-in roster's commander with the enrolled PIN, else the legacy env value.
  const cmd = ROSTER.find(r => r.role === 'commander'); const pin = cmd?.serviceNo ? loadReference().pins[cmd.serviceNo] : undefined;
  const id = publishedState()?.commanderId || (cmd?.firstName && pin ? `${cmd.firstName}::${pin}::operational` : '') || (hasSecret('MBC_COMMANDER_ID') ? secret('MBC_COMMANDER_ID') : '');
  if (!id) throw new Error('no commander identity: publish a mission first');
  return id;
}

/** Fixed, deterministic commander sentences. The REQ id is copied verbatim so the flow can match it;
 *  the target ⟦key⟧ is the REQ owner from the channel (server-side, never free text). */
export function commanderSentence(reqId: string, action: 'approve' | 'reject' | 'forward' | 'answer', note: string, replacement?: string, targetKey?: string) {
  if (targetKey !== undefined && !/^[A-Z]+-\d+$/.test(targetKey)) throw new Error('bad target key');
  const t = targetKey ? `⟪${reqId}⟫ for ⟦${targetKey}⟧` : `⟪${reqId}⟫`;
  const n = note ? ` Note: ${note}` : '';
  switch (action) {
    case 'approve': return replacement ? `Decision on ${t}: approved. Assign ${replacement} from standby as the replacement.${n}` : `Decision on ${t}: approved.${n}`;
    case 'reject': return `Decision on ${t}: rejected.${n}`;
    case 'forward': return `Decision on ${t}: acknowledged and in progress. ${note}`.trim();
    case 'answer': return `Answer to question ${t}: ${note}`;
  }
}

/** Arrival sentences (flow prompt rule 15). The ETA is validated HH:MM; the name comes from the roster, never free text.
 *  arrival_confirmed: the standby confirmed on time -> decision 'arrival confirmed' to the requester only.
 *  accept_eta: the commander accepts a late ETA -> the same decision + a call-up line that tells the standby. */
export function arrivalSentence(reqId: string, kind: 'arrival_confirmed' | 'accept_eta', name: string, eta: string, targetKey: string, _g?: unknown) {
  if (!/^[A-Z]+-[0-9]+$/.test(targetKey)) throw new Error('bad target key');
  if (!/^REQ-[0-9]+$/.test(reqId) || !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(eta)) throw new Error('bad arrival');
  const base = `Arrival confirmation on ⟪${reqId}⟫ for ⟦${targetKey}⟧: ${name} arrives at ${eta}.`;
  return kind === 'accept_eta' ? `${base} The commander approves the late arrival.` : base;
}
export { sleep };

const TEST_ORG = '49e62455-65ad-442f-9a39-7cbf737d7b26';
export type GreetingKind = 'first' | 'update' | 'callup' | 'return';
export type Line = 'operational' | 'civilian' | 'unknown';
/** Fixed opening lines (no LLM, nothing about the mission before the PIN is verified).
 *  The line comes from the (simulated) caller-ID lookup; the caller confirms it, then gives the PIN. */
export function greetingText(firstName: string, kind: GreetingKind, line: Line = 'operational'): string {
  if (line === 'unknown') return 'This is Mission Command. I don\'t recognize this number. Who am I speaking with?';
  if (!/^[A-Za-z][A-Za-z'-]{1,15}$/.test(firstName)) throw new Error('bad name');
  const why = { first: 'This is urgent. ', callup: 'This is an urgent call-up. ', update: 'I have an update for you. ', return: '' }[kind];
  const phone = line === 'operational' ? 'your operational phone' : 'your personal phone';
  return `Hi ${firstName}, this is Mission Command. ${why}I see you're calling from ${phone}. Is that correct?`;
}

/** Sets the copy agent's EXACT greeting for this call (deterministic TTS, no LLM). Skipped when unchanged.
 *  Calls are one at a time in the demo; two parallel calls would share the last greeting. */
let lastGreeting = '';
export async function setGreeting(text: string): Promise<void> {
  if (!COPIES.agentId || COPIES.agentId === ORIGINALS.agentId) throw new Error('copy agent not configured');
  if (text === lastGreeting) return;
  const url = `${JEEN_TALK_BASE}/agents/${COPIES.agentId}`;
  const headers = { Authorization: `Bearer ${secret('JEEN_TALK_USER_TOKEN')}`, 'X-Organization-Id': TEST_ORG, 'Content-Type': 'application/json' };
  const g = await guardedFetch(url, { headers });
  if (!g.ok) throw new Error(`agent read ${g.status}`);
  const a = await g.json();
  const agent_metadata = { ...a.agent_metadata, greeting_enabled: true, greeting_type: 'exact', greeting_message: text };
  const r = await guardedFetch(url, { method: 'PUT', headers, body: JSON.stringify({ name: a.name, instructions: a.instructions, agent_metadata }) });
  if (!r.ok) throw new Error(`greeting ${r.status}`);
  lastGreeting = text;
}

/** POST /livekit/token on the COPY agent only (the guard enforces agent_id). */
export async function mintVoiceToken(): Promise<{ token: string; ws_url: string; room_name: string }> {
  if (!COPIES.agentId || COPIES.agentId === ORIGINALS.agentId) throw new Error('copy agent not configured');
  const r = await guardedFetch(`${JEEN_TALK_BASE}/livekit/token`, { method: 'POST',
    headers: { Authorization: `Bearer ${secret('JEEN_TALK_USER_TOKEN')}`, 'X-Organization-Id': TEST_ORG, 'Content-Type': 'application/json' },
    body: JSON.stringify({ participant_name: 'user', agent_id: COPIES.agentId, mode: 'voice' }) });
  if (!r.ok) throw new Error(`token ${r.status}`);
  const d = await r.json();
  return { token: d.token, ws_url: d.ws_url, room_name: d.room_name };
}
