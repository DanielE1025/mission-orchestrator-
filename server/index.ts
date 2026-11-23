import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { FALLBACK_ROSTER, HOST, MODE, PORT, ROSTER, assertCopiesSafe, setRoster } from './config.js';
import multipart from '@fastify/multipart';
import { addDocument, clearDocuments, listDocuments, readiness, removeDocument, setType, storedDocs, DOC_TYPES, type DocType } from './documents.js';
import { readdirSync, readFileSync as readFileSyncFs } from 'node:fs';
import { directoryView, loadReference } from './reference.js';
import { crewPreview, currentRisks, draftChanged, missionSummary, publish, publishedState, publishedView, unpublish } from './publish.js';
import { fetchWeather, lastWeather } from './weather.js';
import { INJECTS, missionTimes, refreshWeatherPoints, setInjects, weatherPoints, type Inject } from './risks.js';
import { currentByType } from './documents.js';
import { geoContext, refreshGeo, whenGeoUpdates } from './geo.js';
import { feedState, refreshFeeds } from './feeds.js';
whenGeoUpdates(() => broadcastDocs());
import { LiveBus, arrivalSentence, commanderSentence, mintVoiceToken, setGreeting, greetingText, type GreetingKind, type Line } from './live.js';
import { etaDecision } from './bus/eta.js';
import { genderOf, gw } from './bus/gender.js';
import { hasSecret } from './env.js';
import { parseAll } from './bus/parse.js';
import { reduce, type CallInfo, type SystemEvent } from './bus/reduce.js';
import { MockBus } from './mock.js';


assertCopiesSafe();
if (publishedState()) setRoster(publishedState()!.roster);
const bus = new MockBus();
let live: LiveBus | null = null; // set below once broadcast exists
export const busList = () => (live ? live.list() : bus.list());
const calls = new Map<string, CallInfo & { lastSeen: number }>();
let system: SystemEvent[] = [];
let epoch = Date.now();
const sys = (crewKey: string, text: string) => system.push({ kind: 'system', id: randomUUID(), at: new Date().toISOString(), crewKey, text });

const resetEnabled = () => !live || process.env.MBC_ALLOW_LIVE_RESET === '1';
export const state = () => ({ ...reduce(ROSTER, parseAll(busList()), {
  calls: [...calls.values()], system, minutesElapsed: Math.floor((Date.now() - epoch) / 60000),
}), meta: { mode: MODE, resetEnabled: resetEnabled(), voice: live && hasSecret('JEEN_TALK_USER_TOKEN') ? 'livekit' : 'mock' } });

const clients = new Set<(s: string) => void>();
const broadcast = () => { const s = state(); syncArrivals(s); const data = `event: state\ndata: ${JSON.stringify(state())}\n\n`; clients.forEach(w => w(data)); };
const missionView = () => ({ mission: publishedState()?.mission ?? missionSummary(), draft: missionSummary(), crew: crewPreview(), readiness: readiness(), published: publishedView(),
  draftChanged: draftChanged(), weather: lastWeather(), weatherPoints: weatherPoints(), risks: currentRisks(), injectsAvailable: INJECTS,
  geo: geoContext(), airfields: loadReference().airfields, feeds: feedState() });
/** Live weather for the mission order's base + every mission phase (takeoff, target, landing, alternate). */
async function refreshAllWeather() {
  const mo = missionSummary(); const order = currentByType().get('MISSION_ORDER'); if (!mo || !order) return;
  await Promise.all([mo.base.lat != null && mo.base.lon != null ? fetchWeather(mo.base.lat, mo.base.lon, mo.base.name, mo.takeoff) : null, refreshWeatherPoints(missionTimes(order.extracted)), refreshGeo(), refreshFeeds()]);
}
const broadcastDocs = () => { const m = `event: mission\ndata: ${JSON.stringify(missionView())}\n\nevent: documents\ndata: ${JSON.stringify(listDocuments())}\n\n`; clients.forEach(w => w(m)); };
if (MODE === 'live') {
  for (const n of ['JEEN_API_KEY', 'JEEN_JWT']) if (!hasSecret(n)) { console.error(`live mode needs ${n} (name only shown)`); process.exit(1); }
  live = new LiveBus(broadcast); live.start();
}
setInterval(() => { // expire calls whose window stopped sending heartbeats; refresh ETA once a minute
  const now = Date.now(); let changed = false;
  for (const [id, c] of calls) if (now - c.lastSeen > 25000) { calls.delete(id); sys(c.crewKey, 'Call connection lost'); changed = true; }
  if (changed) broadcast();
}, 5000).unref();
setInterval(broadcast, 60000).unref();

const app = Fastify({ logger: false });
app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 20 } });

/* CSRF / DNS-rebinding guard (QA SEC-11): only our own origin may talk to the API.
   - Host must be 127.0.0.1:<port> or localhost:<port> on every request.
   - Every non-GET must carry X-MBC-Console: 1 (forces a CORS preflight that we never answer)
     and, if the browser sends Origin, it must be our origin. */
const OK_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, ...(process.env.MBC_DEV_HOSTS ?? '').split(',').filter(Boolean)]);
app.addHook('onRequest', async (req, reply) => {
  const host = (req.headers.host ?? '').toLowerCase();
  if (!OK_HOSTS.has(host)) return reply.code(403).send({ error: 'forbidden host' });
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const origin = req.headers.origin;
  if (origin && !OK_HOSTS.has(origin.toLowerCase().replace(/^https?:\/\//, ''))) return reply.code(403).send({ error: 'forbidden origin' });
  // sendBeacon can't set headers but always sends Origin on POST: for /bye, our Origin is required instead of the header.
  if (/^\/api\/calls\/[0-9a-f-]{36}\/bye$/.test(req.url)) { if (!origin) return reply.code(403).send({ error: 'origin required' }); return; }
  if (req.headers['x-mbc-console'] !== '1') return reply.code(403).send({ error: 'missing console header' });
});
const inFlight = new Set<string>(); // per-REQ lock: one decision at a time per request (QA RACE)
const nameOf = (k: string) => ROSTER.find(r => r.key === k)?.name ?? k;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

app.get('/api/state', async () => state());

/* ---- v6 two-stage call-up ---- */
const notified = new Set<string>(); // REQ ids whose arrival decision was already sent (one per REQ)
/** Writes the arrival decision for the requester once (B3: the requester hears only after callup_confirmed). */
async function writeArrival(reqId: string, kind: 'arrival_confirmed' | 'accept_eta', eta: string) {
  const item = state().inbox.find(i => i.id === reqId); const c = item?.callup;
  if (!item || !c) throw new Error('no call-up');
  const sb = ROSTER.find(r => r.key === c.standbyKey)!; const nm = sb.name; const g = genderOf(sb.name);
  const note = `${nm} confirmed arrival at ${eta}`;
  if (live) { await live.commanderSays(arrivalSentence(reqId, kind, nm, eta, item.crewKey, g)); return; }
  bus.decide(item.crewKey, reqId, 'arrival confirmed', note);
  if (kind === 'accept_eta') { const out = ROSTER.find(r => r.key === item.replacesKey); const partner = ROSTER.find(r => r.aircraft && r.aircraft === out?.aircraft && r.key !== out?.key);
    bus.callup(sb.key, reqId, out?.name ?? '', out?.aircraft ?? '', out?.callsign ?? '', partner?.name ?? '', eta, `The commander approved arrival at ${eta}`); }
}
/** On-time confirmations (from the standby's own record) get their requester decision automatically, once. */
function syncArrivals(s: ReturnType<typeof state>) {
  for (const i of s.inbox) {
    if (i.kind !== 'request' || i.callup?.phase !== 'callup_confirmed' || i.arrivalDecision || !i.callup.eta || notified.has(i.id) || inFlight.has(i.id)) continue;
    notified.add(i.id); inFlight.add(i.id);
    void writeArrival(i.id, 'arrival_confirmed', i.callup.eta).catch(e => { notified.delete(i.id); sys('CMD-0', `Error recording the arrival confirmation (${(e as Error).message})`); })
      .finally(() => { inFlight.delete(i.id); if (!live) broadcast(); });
  }
}
/** "קבל {שעה}" on a late-ETA question. Separate from /api/decisions: Approve on a question stays forbidden. */
const AcceptEta = z.object({ requestId: z.string().regex(/^REQ-[0-9]+$/), eta: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/) }).strict();
app.post('/api/accept-eta', async (req, reply) => {
  const p = AcceptEta.safeParse(req.body); if (!p.success) return reply.code(400).send({ error: 'bad request' });
  const item = state().inbox.find(i => i.id === p.data.requestId);
  if (!item || item.kind !== 'request') return reply.code(404).send({ error: 'unknown request' });
  const c = item.callup;
  if (!c || c.phase !== 'late' || c.eta !== p.data.eta) return reply.code(409).send({ error: 'no late arrival with this time' });
  if (inFlight.has(item.id)) return reply.code(409).send({ error: 'decision in progress' });
  inFlight.add(item.id); notified.add(item.id);
  try {
    await writeArrival(item.id, 'accept_eta', p.data.eta);
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if (live) await live.refresh();
      if (state().inbox.find(i => i.id === item.id)?.callup?.phase === 'callup_confirmed') { broadcast(); return { ok: true, status: 'callup_confirmed' }; }
      await sleep(live ? 1500 : 100);
    }
    notified.delete(item.id);
    return reply.code(504).send({ error: 'arrival record not seen in channel' });
  } catch (e) { notified.delete(item.id); return reply.code(502).send({ error: (e as Error).message }); }
  finally { inFlight.delete(item.id); }
});
app.get('/api/stream', (req, reply) => {
  reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const w = (s: string) => reply.raw.write(s);
  clients.add(w); w(`retry: 2000\nevent: state\ndata: ${JSON.stringify(state())}\n\n`);
  const ping = setInterval(() => w(': ping\n\n'), 15000);
  req.raw.on('close', () => { clearInterval(ping); clients.delete(w); });
});

const Decision = z.object({
  requestId: z.string().regex(/^REQ-\d+$/), action: z.enum(['approve', 'reject', 'forward', 'answer']),
  note: z.string().max(500).optional(), to: z.string().max(60).optional(),
});
app.post('/api/decisions', async (req, reply) => {
  const p = Decision.safeParse(req.body); if (!p.success) return reply.code(400).send({ error: 'bad request' });
  const item = state().inbox.find(i => i.id === p.data.requestId);
  if (!item) return reply.code(404).send({ error: 'unknown request' });
  if (item.status !== 'pending') return reply.code(409).send({ error: `already ${item.status}` });
  // Open questions take only an answer; requests never take one (QA OQ-01): an "approve" on a question would write a decision line to its owner.
  if ((item.kind === 'question') !== (p.data.action === 'answer')) return reply.code(409).send({ error: `action ${p.data.action} not allowed on ${item.kind}` });
  if (inFlight.has(item.id)) return reply.code(409).send({ error: 'decision in progress' });
  inFlight.add(item.id);
  try { return await decide(item, p.data, reply); } finally { inFlight.delete(item.id); }
});
async function decide(item: ReturnType<typeof state>['inbox'][number], d: z.infer<typeof Decision>, reply: import('fastify').FastifyReply) {
  const p = { data: d };
  const status = { approve: 'approved', reject: 'rejected', forward: 'in progress', answer: 'answered' }[p.data.action];
  const repl = item.suggestedReplacement ? nameOf(item.suggestedReplacement) : '';
  const note = p.data.action === 'forward' ? `Forwarded to ${p.data.to ?? ''}`.trim()
    : p.data.note ?? (p.data.action === 'approve' && repl ? `Replacement by ${repl} approved` : '');
  const seen = async (ms: number) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (live) await live.refresh();
      const now = state().inbox.find(i => i.id === item.id);
      if (now?.decision) { broadcast(); return now.status; }
      await sleep(live ? 1500 : 250);
    }
    return null;
  };
  if (live) {
    // Deterministic sentence -> wait for the record on the channel -> one retry (PHASE1 §6.2).
    const sentence = commanderSentence(item.id, p.data.action, note, p.data.action === 'approve' ? repl : undefined, item.crewKey);
    for (let attempt = 0; attempt < 2; attempt++) {
      try { await live.commanderSays(sentence); } catch (e) { sys('CMD-0', `Error sending the decision (${(e as Error).message})`); }
      const st = await seen(20000);
      if (st === 'misrouted') {
        // No resend: a second sentence would write a second decision record. Needs a manual fix in the flow.
        const to = state().inbox.find(i => i.id === item.id)?.decision?.crewKey ?? '?';
        sys('CMD-0', `Warning: the decision on ${item.id} was recorded for ${to} instead of ${item.crewKey}. Needs a manual fix`);
        broadcast();
        return reply.code(502).send({ error: 'decision misrouted', to });
      }
      if (st) return { ok: true, status: st };
    }
    return reply.code(504).send({ error: 'decision record not seen in channel' });
  }
  // Mock: a short delay stands in for the flow round-trip; MBC_MOCK_FAIL=1 exercises the failure path.
  await sleep(Number(process.env.MBC_MOCK_DELAY_MS ?? 1200));
  if (process.env.MBC_MOCK_FAIL !== '1') {
    bus.decide(item.crewKey, item.id, status, note);
    const sb = ROSTER.find(r => r.key === item.suggestedReplacement); const out = ROSTER.find(r => r.key === item.replacesKey);
    const partner = ROSTER.find(r => r.aircraft && r.aircraft === out?.aircraft && r.key !== out?.key);
    if (p.data.action === 'approve' && sb && out) bus.callup(sb.key, item.id, out.name, out.aircraft ?? '', out.callsign ?? '', partner?.name ?? '', sb.availableAt ?? '');
  }
  // Confirm only when the decision record is visible in the channel (not just "the write returned").
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const now = state().inbox.find(i => i.id === item.id);
    if (now?.decision) { broadcast(); return { ok: true, status: now.status }; }
    await sleep(process.env.MBC_MOCK_FAIL === '1' ? 2000 : 250);
    if (process.env.MBC_MOCK_FAIL === '1') break;
  }
  return reply.code(504).send({ error: 'decision record not seen in channel' });
}

// The console generates an opaque callId, opens /call.html?id=<callId> synchronously in the click, then registers it here.
// The call window's URL therefore carries no crew key, name or code (UX-SPEC §3.5).
const Call = z.object({ callId: z.string().uuid().optional(), crewKey: z.string().max(20), mode: z.enum(['briefing', 'callup']), line: z.enum(['operational', 'civilian', 'unknown']).optional() });
const callLines = new Map<string, Line>();
app.post('/api/calls', async (req, reply) => {
  const p = Call.safeParse(req.body); if (!p.success) return reply.code(400).send({ error: 'bad request' });
  if (!ROSTER.some(r => r.key === p.data.crewKey)) return reply.code(404).send({ error: 'unknown crew' });
  const id = p.data.callId ?? randomUUID();
  if (calls.has(id)) return reply.code(409).send({ error: 'call exists' });
  const { line = 'operational', ...callData } = p.data;
  calls.set(id, { ...callData, onHold: false, startedAt: new Date().toISOString(), lastSeen: Date.now() }); callLines.set(id, line);
  const lineTxt = { operational: 'operational line', civilian: 'personal phone', unknown: 'unknown number' }[line];
  sys(p.data.crewKey, `${p.data.mode === 'callup' ? 'Call-up call' : 'Call'} opened · ${nameOf(p.data.crewKey)} · ${lineTxt} (SIM)`);
  broadcast();
  // Live: create a Jeen Talk session on the copy agent pre-bound to the name (never the code) and return a LiveKit token.
  return { callId: id, member: ROSTER.find(r => r.key === p.data.crewKey) };
});
app.get<{ Params: { id: string } }>('/api/calls/:id', async (req, reply) => {
  const c = calls.get(req.params.id); if (!c) return reply.code(404).send({ error: 'no call' });
  return { crewKey: c.crewKey, mode: c.mode, line: callLines.get(req.params.id) ?? 'operational', member: ROSTER.find(r => r.key === c.crewKey), voice: state().meta.voice };
});
/** Which fixed opening this caller gets, from the channel: a call-up or a decision for them after their last turn
 *  (not yet heard), else a return call if they already talked, else the first urgent call. */
export function greetingKind(crewKey: string, mode?: string): GreetingKind {
  const ev = parseAll(busList());
  const last = ev.filter(e => e.kind === 'turn' && e.crewKey === crewKey).map(e => e.at).sort().pop() ?? '';
  const after = (k: string) => ev.some(e => e.kind === k && e.crewKey === crewKey && e.at > last);
  if (mode === 'callup' || after('callup')) return 'callup';
  if (last && after('decision')) return 'update';
  return last ? 'return' : 'first';
}
// Mints a LiveKit join token for the copy agent (PHASE1 §4). The user token stays server-side; only the
// short-lived room JWT (10 min, join-only) goes to the call window, which needs it to join.
app.post<{ Params: { id: string } }>('/api/calls/:id/token', async (req, reply) => {
  const c = calls.get(req.params.id); if (!c) return reply.code(404).send({ error: 'no call' });
  if (state().meta.voice !== 'livekit') return reply.code(409).send({ error: 'voice not configured' });
  try { const m = ROSTER.find(r => r.key === c.crewKey); if (m) await setGreeting(greetingText(m.firstName ?? m.name.split(/\s+/).slice(-2, -1)[0] ?? m.name, greetingKind(c.crewKey, c.mode), callLines.get(req.params.id) ?? 'operational')); return await mintVoiceToken(); } catch (e) { return reply.code(502).send({ error: (e as Error).message }); }
});
const CallPatch = z.object({ onHold: z.boolean() });
app.post<{ Params: { id: string } }>('/api/calls/:id/heartbeat', async (req, reply) => {
  const c = calls.get(req.params.id); if (!c) return reply.code(404).send({ error: 'no call' });
  c.lastSeen = Date.now();
  const p = CallPatch.safeParse(req.body ?? {});
  if (p.success && p.data.onHold !== c.onHold) { c.onHold = p.data.onHold; broadcast(); }
  return { ok: true };
});
app.delete<{ Params: { id: string } }>('/api/calls/:id', async req => {
  const c = calls.get(req.params.id);
  if (c) { calls.delete(req.params.id); sys(c.crewKey, `Call ended · ${nameOf(c.crewKey)}`); broadcast(); }
  return { ok: true };
});

// pagehide beacon: sendBeacon can't set headers, so this is the one non-GET without X-MBC-Console.
// It can only end a call whose unguessable UUID the caller already knows.
app.post<{ Params: { id: string } }>('/api/calls/:id/bye', async req => {
  const c = calls.get(req.params.id);
  if (c) { calls.delete(req.params.id); sys(c.crewKey, `Call ended · ${nameOf(c.crewKey)}`); broadcast(); }
  return { ok: true };
});

app.post('/api/reset', async (_req, reply) => {
  if (live) {
    if (process.env.MBC_ALLOW_LIVE_RESET !== '1') return reply.code(403).send({ error: 'live reset disabled until Daniel approves (MBC_ALLOW_LIVE_RESET=1)' });
    try { await live.reset(); } catch (e) { return reply.code(502).send({ error: (e as Error).message }); }
  }
  bus.reset(); system = []; epoch = Date.now(); // calls stay open; their windows keep working
  broadcast(); return { ok: true };
});

// Mock-only helpers: drive the scripted conversation from the call window or the CLI.
// Mock: the standby answers the call-up (mirrors flow rule 18: her turn record carries the 'אישור הגעה:' line).
const MockArrival = z.object({ crewKey: z.string().regex(/^S[NP]-[0-9]+$/), answer: z.string().max(80) }).strict();
app.post('/api/mock/arrival', async (req, reply) => {
  if (live) return reply.code(404).send({ error: 'mock only' });
  const p = MockArrival.safeParse(req.body); if (!p.success) return reply.code(400).send({ error: 'bad request' });
  const m = ROSTER.find(r => r.key === p.data.crewKey); if (!m) return reply.code(404).send({ error: 'unknown crew' });
  const item = state().inbox.find(i => i.callup?.standbyKey === m.key && i.callup.phase !== 'callup_confirmed');
  if (!item?.callup) return reply.code(409).send({ error: 'no open call-up' });
  const d = etaDecision(p.data.answer, item.callup.target);
  const [eta, st] = d.action === 'callup_confirmed' ? [d.arrival, 'on time'] : d.action === 'late_question' ? [d.arrival, 'late'] : d.action === 'callup_declined' ? ['-', 'declined'] : ['-', 'unclear'];
  bus.push({ sender_name: m.key, text: `Type: Briefing log\nTime: SIM\nCrew: standby | ${m.name} | standby_${m.role} | operational line\nQuestion: ${p.data.answer}\nAnswer: SIM\nARRIVAL CONFIRMATION: ⟦${m.key}⟧ ⟪${item.id}⟫ | ETA: ${eta} | Target: ${item.callup.target} | Status: ${st}` });
  broadcast(); return { ok: true, action: d.action };
});
app.post('/api/mock/advance', async (_r, reply) => { if (live) return reply.code(404).send({ error: 'mock only' }); const more = bus.advance(); broadcast(); return { more }; });
const MockTurn = z.object({ crewKey: z.string(), question: z.string().max(300), answer: z.string().max(2000) });
app.post('/api/mock/turn', async (req, reply) => {
  if (live) return reply.code(404).send({ error: 'mock only' });
  const p = MockTurn.safeParse(req.body); if (!p.success) return reply.code(400).send({ error: 'bad request' });
  const m = ROSTER.find(r => r.key === p.data.crewKey); if (!m) return reply.code(404).send({ error: 'unknown crew' });
  bus.push({ sender_name: m.key, text: `Type: Briefing log\nTime: SIM\nCrew: ${m.callsign ?? 'standby'} | ${m.name} | ${m.role} | operational line\nQuestion: ${p.data.question}\nAnswer: ${p.data.answer}` });
  broadcast(); return { ok: true };
});

/* ---- v2: mission documents, built-in reference, publish, weather ---- */
app.get('/api/mission', async () => missionView());
app.get('/api/documents', async () => listDocuments());
app.get('/api/directory', async () => directoryView());
app.post('/api/documents', async (req, reply) => {
  const out: { id: string }[] = [];
  try {
    for await (const part of req.files()) {
      if (!/\.(md|txt|csv|pdf|docx)$/i.test(part.filename)) { await part.toBuffer(); return reply.code(415).send({ error: `${part.filename}: only .md .txt .csv .pdf .docx` }); }
      out.push(await addDocument(part.filename, await part.toBuffer()));
    }
  } catch (e) { return reply.code(413).send({ error: (e as Error).message.slice(0, 160) }); }
  const mo = missionSummary(); // a new mission order (or none fetched yet): refresh the live weather for the mission
  if (mo && (!lastWeather()?.ok || lastWeather()?.location !== mo.base.name || !weatherPoints().fetchedAt)) await refreshAllWeather();
  broadcastDocs();
  return { docs: listDocuments().docs.filter(d => out.some(o => o.id === d.id)) };
});
const TypePatch = z.object({ type: z.enum(DOC_TYPES as [DocType, ...DocType[]]) }).strict();
app.patch<{ Params: { id: string } }>('/api/documents/:id', async (req, reply) => {
  const p = TypePatch.safeParse(req.body); if (!p.success) return reply.code(400).send({ error: 'bad type' });
  const d = setType(req.params.id, p.data.type); if (!d) return reply.code(404).send({ error: 'no document' });
  broadcastDocs(); return listDocuments().docs.find(x => x.id === d.id);
});
app.delete<{ Params: { id: string } }>('/api/documents/:id', async (req, reply) => {
  if (!removeDocument(req.params.id)) return reply.code(404).send({ error: 'no document' });
  broadcastDocs(); return reply.code(204).send();
});
// Clear the draft; with {"unpublish": true} also forget the published mission so the dashboard starts empty (demo from scratch).
app.post('/api/mission/clear', async req => {
  clearDocuments();
  if ((req.body as { unpublish?: boolean } | undefined)?.unpublish) { unpublish(); setRoster(FALLBACK_ROSTER); sys('CMD-0', 'Mission documents cleared: upload and publish to brief the agent'); }
  broadcast(); broadcastDocs(); return { ok: true };
});
let publishing = false;
/** The demo mission (Operation Silver Dawn): reload its documents, publish them to the agent, clear the command channel. */
const DEMO_DIR = fileURLToPath(new URL('../demo-package/upload', import.meta.url));
async function restoreDemo(opts: { resetChannel: boolean }) {
  clearDocuments();
  for (const f of readdirSync(DEMO_DIR).sort()) if (/\.(md|txt|csv|pdf|docx)$/i.test(f)) await addDocument(f, readFileSyncFs(`${DEMO_DIR}/${f}`));
  setInjects([]);
  await refreshAllWeather();
  const r = await publish({ force: true, dryRun: !live });
  setRoster(live ? publishedState()!.roster : (await import('./publish.js')).consoleRoster());
  if (opts.resetChannel) { if (live && process.env.MBC_ALLOW_LIVE_RESET === '1') await live.reset(); bus.reset(); system = []; epoch = Date.now(); }
  sys('CMD-0', `Demo mission ${r.missionId} restored: ${r.docCount} documents published to the agent`);
  return r;
}
app.post('/api/mission/restore-demo', async (_req, reply) => {
  if (publishing) return reply.code(409).send({ error: 'publish in progress' });
  publishing = true;
  try { const r = await restoreDemo({ resetChannel: true }); broadcast(); broadcastDocs(); return r; }
  catch (e) { return reply.code(502).send({ error: (e as Error).message.slice(0, 300) }); }
  finally { publishing = false; }
});
app.post('/api/mission/publish', async (req, reply) => {
  const force = !!(req.body as { force?: boolean } | undefined)?.force;
  if (publishing) return reply.code(409).send({ error: 'publish in progress' });
  publishing = true;
  try {
    await refreshAllWeather(); // live snapshot + risk picture go into the package
    const r = await publish({ force, dryRun: !live });
    if (!live) { // mock: no flow to write; the roster still comes from the published mission
      const { consoleRoster } = await import('./publish.js'); setRoster(consoleRoster());
    } else setRoster(publishedState()!.roster);
    sys('CMD-0', `Mission ${r.missionId} published to the agent (v${r.version}, ${r.docCount} documents, ${r.crewCount} crew)`);
    broadcast(); broadcastDocs(); return r;
  } catch (e) {
    const rd = (e as Error & { readiness?: unknown }).readiness;
    if (rd) return reply.code(409).send({ error: 'Readiness has blocking issues', readiness: rd });
    return reply.code(502).send({ error: (e as Error).message.slice(0, 300) });
  } finally { publishing = false; }
});
app.post('/api/weather/refresh', async (_req, reply) => {
  const mo = publishedState()?.mission ?? missionSummary();
  if (mo?.base.lat == null || mo.base.lon == null) return reply.code(409).send({ error: 'No base coordinates in the mission order' });
  await refreshAllWeather(); broadcastDocs(); return lastWeather();
});
/** Exercise injects (SIM): degrade the weather on purpose; the published package is updated so the agent briefs the new risk. */
const InjectBody = z.object({ injects: z.array(z.enum(Object.keys(INJECTS) as [Inject, ...Inject[]])).max(3) }).strict();
app.post('/api/risks/inject', async (req, reply) => {
  const p = InjectBody.safeParse(req.body); if (!p.success) return reply.code(400).send({ error: 'bad injects' });
  setInjects(p.data.injects); sys('CMD-0', p.data.injects.length ? `Exercise inject (SIM): ${p.data.injects.map(i => INJECTS[i]).join('; ')}` : 'Exercise injects cleared');
  let republished: unknown = null;
  if (publishedState() && !publishing) { publishing = true; try { republished = await publish({ force: true, dryRun: !live }); } catch (e) { sys('CMD-0', `Republish failed (${(e as Error).message.slice(0, 80)})`); } finally { publishing = false; } }
  broadcast(); broadcastDocs(); return { injects: p.data.injects, risks: currentRisks(), republished };
});
loadReference();
// Live APIs are in-memory: fetch them at startup for a published mission, then every 15 minutes (weather, METAR, Kp, OSM).
const liveRefresh = () => void refreshAllWeather().then(() => broadcastDocs()).catch(() => undefined);
// Demo default: if the console starts with no mission documents at all, load the demo mission (without touching the channel).
if (process.env.VITEST !== 'true' && storedDocs().length === 0 && process.env.MBC_NO_DEMO_SEED !== '1')
  setTimeout(() => { if (publishing) return; publishing = true; void restoreDemo({ resetChannel: false }).then(() => { broadcast(); broadcastDocs(); }).catch(e => sys('CMD-0', `Demo seed failed (${(e as Error).message.slice(0, 80)})`)).finally(() => { publishing = false; }); }, 1500);
if (process.env.VITEST !== 'true') { setTimeout(liveRefresh, 1000); setInterval(liveRefresh, 15 * 60000).unref(); }

const dist = fileURLToPath(new URL('../web/dist', import.meta.url));
if (existsSync(dist)) app.register(fastifyStatic, { root: dist });

export default app;
if (process.env.VITEST !== 'true') {
  app.listen({ host: HOST, port: PORT }).then(() => {
    const url = `http://${HOST}:${PORT}`;
    console.log(`MBC console (${MODE}) on ${url}`);
    if (process.env.MBC_OPEN === '1' && process.platform === 'darwin') import('node:child_process').then(cp => cp.spawn('open', [url]));
  });
}
