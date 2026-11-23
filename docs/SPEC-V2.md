# Agent 03 v2: Mission Briefing Companion (English, document intake, caller ID)

Status: draft for scope confirmation, 2026-11-22. Base: tag `stable-2026-11-22`. Branch `claude/demo-v2`.
Everything below is SIM data. Items marked **[SIM]** are simulated in the demo and must be shown as such.

## 1. One connected system, three surfaces

```
 Admin                              Console server (127.0.0.1:4310)                 Jeen
 ┌──────────────────────┐  upload   ┌────────────────────────────────────┐  PATCH  ┌──────────────────────────┐
 │ Mission Documents     │ ───────▶ │ reference/ (built-in directory)     │ ──────▶ │ Langflow copy flow        │
 │ (sidebar page)        │          │ missions/<id>/ (uploaded docs)       │ publish │  Roster node  ← directory  │
 │  checklist, issues,   │ ◀─────── │ parse → validate → readiness report  │         │  Mission pkg ← uploads    │
 │  "Publish to agent"   │  status  │ weather (Open-Meteo, snapshot)       │         │  + WX-LIVE doc            │
 └──────────────────────┘          └────────────────────────────────────┘         └──────────▲───────────────┘
 ┌──────────────────────┐                     ▲ bus (mbc-console-bus)                          │ tool per turn
 │ Operations dashboard  │ ◀───── SSE ─────────┘                                     ┌──────────┴───────────────┐
 │ crew from published   │                                                          │ Jeen Talk copy agent (EN)  │
 │ mission, readiness,   │ ── Start call (line: operational / civilian / unknown) ─▶│ English voice, caller-line │
 │ inbox, standby, log   │                                                          │ greeting, PIN check        │
 └──────────────────────┘                                                          └────────────────────────────┘
```

- The dashboard's crew, call signs, report times and standbys come from the **published mission**, not from hard-coded config.
- "Publish to agent" writes the roster and the mission package into the copy flow's two data nodes (no graph change). The agent can only brief from what was published; the dashboard shows the published version and time.

## 2. English everywhere
- Flow: the briefing prompt is rewritten for natural spoken English (not translated). All machine markers move to English
  (`REQUEST FOR APPROVAL:`, `OPEN QUESTION:`, `COMMANDER DECISION:`, `STANDBY CALL-UP:`, `ARRIVAL CONFIRMED:`, `Type: Briefing log`…),
  applied consistently to the ~40 regex/parser/prompt nodes and to the console's bus parser, by one build script (`build_en.py`) from the stable flow.
- Agent: English instructions, English greetings, English STT terms, an English TTS voice (choice documented after listening tests), end-call filler in English.
- Console: LTR English UI (`en.ts` replaces `he.ts`), code redaction also covers English digit words ("four eight two one").

## 3. Data: built-in reference vs. mission uploads
| Source | What | Where | Editable in UI |
|---|---|---|---|
| Built-in reference | Personnel directory: service no., rank, name, role, qualifications, civilian phone, operational phone; unit contacts | `data/reference/personnel.csv`, `contacts.csv` (shipped) | view + re-import |
| Built-in secret | Personal PINs | `data/reference/pins.local.json` (git-ignored, never shown) | no |
| Mission upload | Mission order, crew assignment (who flies with whom, standbys), route & target, threat assessment, weather forecast, aircraft & ground crew, comms plan | `data/missions/<id>/` | upload / replace / remove |

Each uploaded file gets: detected type (from its header or name, overridable), mission ID check, version, extracted fields, and issues.
Readiness checklist (all must be green to publish without warning): 7 required document types present, mission IDs consistent,
every assigned person exists in the directory, every crew member has an operational phone, a standby exists for each role, report/takeoff times parseable.
Missing or unverified data is shown as such (grey "not provided", amber "unverified"), never filled in.

## 4. Caller identification and authorization
Jeen Talk does not give us verified caller identity in the web demo (see `talk-research.md`). Design:
1. **Identify** (who is probably calling): incoming number → directory → person + line type (operational / civilian / unknown). **[SIM]** in the demo: the call window lets the presenter pick the line the call "comes from".
2. **Confirm** (natural): "Hi Daniel, this is Mission Command. I see you're calling from your operational phone. Is that correct?"
3. **Authenticate**: the personal PIN is still required before any mission detail. Caller ID + "yes" is never enough (caller ID can be spoofed).
4. **Authorize by line**: operational line + PIN → full briefing. Civilian line + PIN → logistics only (report time, where, who to call) and "call back on your operational line for the mission details". Unknown number → "Mission Command. Who am I speaking with?" → name + service number + PIN.
Enforced in the flow by data (separate roster rows and need-to-know keys per line), not by the agent's goodwill.
Production path (manual): SIP number on the agent + `sip_header_mappings` passing the verified caller number to the tool server-side.

## 5. Weather (optional, small)
Open-Meteo (free, no key). Location and time come from the mission order (base coordinates + takeoff time). On publish, and on demand,
the console fetches the forecast for takeoff ±2 h, shows it on the dashboard with source + fetch time, and publishes it as document `WX-LIVE`
next to the uploaded forecast. The agent says which source it quotes. If the fetch fails, the uploaded forecast stays the only source.

## 6. Dashboard additions
- Sidebar: Operations · Mission Documents · Personnel directory.
- Top: mission card (ID, name, takeoff, package version, published at, readiness).
- Crew card: line used + identity status (Identified by operational line · PIN verified / civilian line · logistics only).
- Weather chip with source and time.

## 7. Demo package (`demo-package/`)
`reference/` (built-in, already loaded) and `upload/` (to upload live in the demo), plus `DEMO-WALKTHROUGH.md` and `PRESENTER-CARD.md` (PINs and numbers for the presenter only).

## 8. Out of scope for this iteration
Real PSTN calling, real caller-ID verification, OCR of scanned PDFs, multi-mission concurrency, user accounts for admins (the console is local-only).
