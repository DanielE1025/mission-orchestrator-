# MBC Command Console – Architecture proposal (Bjorn)

Status: proposal, no code yet. Implementation starts after Ragnar's flow copy (`03-console`, bus `mbc-console-bus`) and the voice-path findings are ready.

**Acceptance criteria (one line):** console → "Start call" on Daniel opens a new window with a pre-bound Hebrew voice session → code + questions + "Maya isn't well" → request appears in the console within seconds with Noa Adler as the replacement → Approve → "Call up" Noa opens a call-up brief → Daniel asks for an update and hears the approval; no manual login, no keys in the browser, originals untouched.

---

## 1. Shape

```mermaid
flowchart LR
  subgraph Mac["User's Mac (127.0.0.1 only)"]
    UI["Console UI<br/>React + Vite, RTL"]
    CW["Call window<br/>/call/:crewKey (new window per click)"]
    BE["Local backend<br/>Node 20 + Fastify, reads .env"]
  end
  LF["Langflow prod<br/>flow 03-console<br/>session mbc-console-bus"]
  JT["Jeen Talk API<br/>Agent 03 – Console + tool mbc_console_briefing"]
  LK["LiveKit (Jeen Talk voice)"]
  UI -- "REST + SSE /api/*" --> BE
  CW -- "POST /api/calls" --> BE
  BE -- "x-api-key, poll messages, run flow" --> LF
  BE -- "Bearer user token + X-Organization-Id" --> JT
  CW -- "short-lived client token only" --> LK
  JT -- "tool call per turn" --> LF
```

- All logic and voice stay in Jeen Talk + Langflow. The console is a read model of `mbc-console-bus` plus a launcher for sessions and a writer of commander decisions.
- The backend is the only thing holding secrets. The browser never sees `JEEN_API_KEY`, `JEEN_JWT` or the Jeen Talk token; the call window receives only a short-lived LiveKit room token (if the clean voice path works).

## 2. Stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node 20+ (single runtime) | The call window needs `livekit-client` (JS) anyway; one `npm` install covers backend and frontend. |
| Backend | Fastify + TypeScript, `undici` fetch with `User-Agent: curl/8.7.1` | Small, typed, built-in static serving; UA avoids the known Cloudflare block. |
| Frontend | React + Vite + TypeScript, CSS variables, `dir="rtl"` | Rollo's spec maps to components; no heavy UI kit so RTL/focus stay under control. |
| Live updates | Server-Sent Events `/api/stream` | One-way server→client is all we need; auto-reconnect, no WS infra. |
| Validation | `zod` for API bodies and parsed bus records | Bus text is LLM-produced; parse defensively. |
| Tests | `vitest` (parser/reducer unit tests on the real bus backups), Python `ab.py` copy for the 11-turn flow regression | Parser is the riskiest pure code; flow regression already exists. |

**One command:** `npm run demo` → builds the UI if needed, starts the backend on `127.0.0.1:4310`, opens the browser. `npm run reset` clears `mbc-console-bus` from the CLI too.

## 3. Config and secrets

- `.env` path from `MBC_ENV_PATH` (default `~/Documents/Codex/2026-11-02/new-chat-2/.env`). Loaded once, never logged; a startup check prints only *which* keys are present (`JEEN_API_KEY: ok`), never values.
- Non-secret config in `config.json` in the project: copy flow id, copy agent id, copy tool id, bus session (`mbc-console-bus`), org id, commander crew id.
- **Hard guard (allowlist, approved by Ragnar):** every outbound non-GET request goes through one `guardedFetch()` that allows only an explicit allowlist of (method, path pattern) pairs whose target id is one of our copies (copy flow id, copy agent id, copy tool id) or session `mbc-console-bus`, or Jeen Talk session creation on the copy agent. Anything else throws before the request leaves. The originals (flow 03, Agent 03, `mbc_briefing`, `mbc-command-bus`) are additionally on a denylist as a second check. Reads of the originals happen only from a separate `inspect` script, not from the server.
- Backend binds `127.0.0.1` only; CORS off; no auth needed because nothing listens externally.

## 4. Data model (derived from the command channel)

Source: `GET /api/v1/monitor/messages?flow_id=<copy>&session_id=mbc-console-bus`. One poller in the backend (every 1.5 s, ~2–4 s end-to-end latency, well inside "within seconds"); diff by message `id`; each new message is parsed and emitted as an event over SSE. Clients never poll Langflow.

Record types already produced by the flow (seen in `backups/command-bus-*.json`):

| Bus record | Parsed into |
|---|---|
| `סוג: יומן תדריך` + `איש צוות: <callsign> \| <name> \| <role>` + `שאלה:` + `תשובה:` | `Turn {crewKey, at, question, answer}` → live log, `inCall`, last activity |
| line `בקשה לאישור: [סוג: …] [דחיפות: …] [תוכן: …]` inside a turn | `Request {id = REQ-n (emitted by the copy flow, approved), busMessageId, crewKey, kind, urgency, text, status: pending}` |
| line `שאלה פתוחה: …` | `OpenQuestion {id, crewKey, text, status: open}` |
| `סוג: החלטת מפקד` / `החלטת מפקד: ⟦KEY⟧ ⟦REQ-n⟧ \| נושא \| סטטוס \| הערה` | `Decision {crewKey, reqId, topic, status, note}` → resolves exactly request `REQ-n` |

```ts
type CrewKey = 'P-241'|'P-255'|'N-241'|'N-255'|'CMD-0'|'S-NAV-1'|'S-PIL-1'; // standby keys TBD with Ragnar
interface CrewMember { key: CrewKey; name: string; role: string; aircraft?: string; callsign?: string;
  standby: boolean; qualifications?: string[]; availableAt?: string }          // static, from config (SIM)
interface CrewState { key: CrewKey; status: 'not_called'|'in_call'|'briefed';
  topics: string[]; openQuestions: OpenQuestion[]; requests: Request[]; flags: string[];
  lastTurnAt?: string; calledAt?: string; etaMin?: number }                  // derived
```

State = pure reducer `reduce(roster, events[]) → ConsoleState`, rebuilt from the full bus on startup and after reset, so a backend restart loses nothing. Status: `in_call` from an open call window (heartbeat) or a turn in the last 2 min; `briefed` when a summary turn is detected.

Static roster (names, aircraft, standby availability) lives in console config and must match the copy flow's roster; all values are the simulated mission data, labelled SIM in the UI.

## 5. API (backend)

| Method | Path | Does |
|---|---|---|
| GET | `/api/state` | Full `ConsoleState` snapshot |
| GET | `/api/stream` | SSE: `state`, `turn`, `request`, `decision`, `call` events |
| POST | `/api/calls` `{crewKey, mode: 'briefing'\|'callup'}` | Creates a dedicated Jeen Talk session pre-bound to the person, returns what the call window needs to connect |
| POST | `/api/calls/:id/heartbeat` / `DELETE /api/calls/:id` | In-call status |
| POST | `/api/decisions` `{requestId, action: 'approve'\|'reject'\|'forward', note?}` | Writes the commander decision through the command channel (see 6) and waits for the `החלטת מפקד` record |
| POST | `/api/reset` | `DELETE /api/v1/monitor/messages/session/mbc-console-bus` (guarded), clears local call state |

## 6. Key flows

**Start call.** UI calls `window.open('/call/P-241?mode=briefing', '_blank', 'popup,width=…')` synchronously in the click handler (avoids popup blocking), the window then calls `POST /api/calls`. The backend creates a Jeen Talk session on the copy agent with `session_variables {crew_name, mode, callup_brief?}` — **never the personal code**. The agent greets by name and asks only for the 4-digit code; the flow still builds `name::code` and verifies it against the roster, so a wrong code is refused by the flow (fail-closed lives in Langflow, not in the console).

Voice connection, two adapters behind one interface `VoiceSession.connect()`:
1. **Clean (preferred):** backend obtains a LiveKit room token for that session; window joins with `livekit-client`, mic + agent audio, live captions from the room. Depends on Ragnar's finding of the voice-session/token endpoint.
2. **Fallback:** open the agent test page in a browser where the user is signed in. Can't pre-bind as reliably; documented as degraded.

**Decision (Approve/Reject/Forward).** v1 uses the proven path: backend runs the copy flow as commander (`crew_id` from config, `TextInput-talk1`) with a templated Hebrew sentence that names the crew member and topic (e.g. "מאשר את בקשת סרן דניאל: החלפת נווטת בסרן נועה אדלר"). Success = a `החלטת מפקד: ⟦P-241⟧` record appears within 20 s; otherwise the inbox item shows an error with Retry. Because this goes through the LLM it can misphrase; v2 option (if Ragnar agrees): a deterministic branch in the copy flow that writes the decision record directly when the commander input starts with a fixed machine prefix. Either way the pilot receives it through the existing mechanism.

**Call-up.** After Approve, the inbox offers "Call up Noa Adler" → same `/api/calls` with `mode: 'callup'`, `crewKey` of the standby person. The call-up brief content (who she replaces, aircraft/call sign, report time, what to know) must come from the copy flow (new roster rows + crew key + document set for standby), not from the console, so it stays grounded.

**Reset.** Guarded DELETE of `mbc-console-bus` only, then state rebuild; confirmation dialog in the UI.

## 7. Project layout (on the Mac: `~/Documents/Codex/2026-11-20/mbc-dashboard/`)

```
package.json            # npm run demo | dev | test | reset
config.json             # copy ids, bus, roster (SIM), no secrets
server/  index.ts  env.ts  guard.ts  langflow.ts  jeentalk.ts  bus/parse.ts  bus/reduce.ts  sse.ts
web/     src/App.tsx  components/*  call/CallWindow.tsx  voice/{livekit,fallback}.ts
tests/   parse.test.ts (fixtures = copies of backups/command-bus-*.json)  reduce.test.ts
scripts/ run_console.py  ab_console.py   # copies of run03/ab pointed at 03-console + mbc-console-bus
README.md  DEMO-SCRIPT.md
```

## 8. Verification plan

1. Unit: parser/reducer against the real bus backups (request, open question, decision, orphan decision, braced crew ids).
2. Flow regression: `ab_console.py` 11-turn scenario against the copy after every flow change.
3. End-to-end (manual, on the Mac): the acceptance path above, timing request-to-console and decision-to-pilot.
4. Guard test: a unit test proving `guardedFetch` rejects original ids and `mbc-command-bus`.

## 9. Open points / dependencies

1. **Voice path** (Ragnar): endpoint that creates a voice session + client token, and whether `session_variables` are available to the agent in voice. Blocks adapter 1.
2. **`JEEN_TALK_USER_TOKEN`**: needed for session creation; only the user can create it (one ask, in their 1:1 chat).
3. **Request ↔ decision matching:** resolved. The copy flow emits `⟦REQ-n⟧` in both the request and the decision; no oldest-pending heuristic. A decision with an unknown REQ id is shown as an orphan in the log, not applied.
4. **Topics covered / briefed:** not in the bus as structured data. Default: keyword map over turns (weather, threats, assignment, aircraft prep, summary). Better: copy flow emits a `נושאים:` machine line.
5. **Standby crew keys and call-up brief** must be added to the copy flow (Ragnar's copy); I need the final keys to wire config.
6. **Where it runs:** the keys and the run target are on the user's Mac; I can build and unit-test on my computer, but live runs need the Mac (Node 20+ present?) or the `.env` made available to the backend another way.
