# Jeen Defense. — Architecture

## Components

```mermaid
flowchart LR
  subgraph console [Local console]
    UI[React web]
    API[FastAPI :4310]
    UI <-- SSE / REST --> API
  end
  subgraph jeen [Jeen platform]
    Talk[Jeen Talk agent]
    LF[Jeen Langflow flow]
    Eng[MissionEngine-m03]
    Core[Jeen LLM Core]
    Msg[Langflow messages]
    Talk -->|HTTP tool mission03_briefing| LF
    LF --> Eng
    Eng --> Core
    Eng <--> Msg
  end
  subgraph live [External read-only APIs]
    OM[Open-Meteo]
    METAR[aviationweather.gov METAR]
    OSM[OSM snapshot in package]
  end
  API -->|publish package_json| LF
  API --> Msg
  Eng --> OM
  Eng --> METAR
  Eng --> OSM
```

| ID | Name |
|----|------|
| `f918c4c4-ca38-4d4a-9d10-b88f98c98a9a` | Langflow flow (ChatInput → MissionEngine-m03 → ChatOutput) |
| `a1e3af37-90b6-4d8f-a860-5f2d67079396` | Jeen Talk agent |
| `ad5ee88a-3178-41b2-a143-63685d06dca4` | HTTP tool |

## One voice turn

1. **Console** opens the call in a docked panel (bottom-right iframe of `/call.html`, the dashboard stays visible), POST `/api/calls` with mission, crew key, and simulated line (`operational` / `civilian` / `unknown`). Backend sets Talk **greeting** from caller first name + line (opening identification question).
2. **Caller** speaks; Jeen Talk STT → relay LLM. Relay should invoke tool `mission03_briefing` with `crew_id`, `transcript`, `session_id` (Talk may wrap values in `{braces}`).
3. **Langflow** `/run` on the production flow: ChatInput → **MissionEngine-m03** runs `engine/engine.py` with the published `package_json` for the **active mission only**.
4. **Engine** loads channel history from Langflow messages (session below), resolves identity, uses deterministic fast paths or one **LLM Core** completion (`claude-4.6-sonnet`, JWT from tool tweak / env). Appends briefing progress and `"Next: <topic>?"` when appropriate.
5. **ChatOutput** returns agent text to Talk → TTS to caller.
6. **Console** reads the same channel via `/api/missions/{mid}/state` and **SSE** `/api/stream?mission={mid}` for crew cards, inbox, and live log.

Core briefing order (demo): **mission briefing** → **weather** → **mission issues** (then optional communications, safety).

## Identity model

| Step | Behavior |
|------|----------|
| Opening | Greeting uses simulated **caller ID** (crew first name from console) and asks whether this is their **operational** or **personal (civilian)** line |
| Line | `operational` — full briefing after callsign; `civilian` — logistics/contacts only; `unknown` — must clarify line before briefing |
| Callsign | After line check, caller states callsign; engine forms `crew_id` = `First::callsign::line` (e.g. `Daniel::Raven::operational`) |
| Isolation | Published **package** contains only the active mission’s documents, roster, and facts. Other missions contribute **callsign hashes** only so wrong-mission callsigns get “not assigned to the active mission” |
| Console ops | Decisions use `crew_id` = `CONSOLE::<data/console.key>` with JSON transcript e.g. `{"op":"decision",...}` or `{"op":"arrival_accept",...}` |

## Mission channel (Langflow messages)

- **Session:** `m03f-<mid>-bus` (e.g. `m03f-m1-bus`)
- **Payload:** message text = `"M03 " + JSON`
- **Record kinds:** `turn`, `request`, `decision`, `callup`, `arrival`, `message` (plus engine-internal paths in turn metadata)

Reset: POST `/api/missions/{mid}/reset` clears the session for a clean demo.

## Console

- **Stack:** FastAPI (`backend/app.py`) serves API + static `web/dist`; React app in `web/src/main.tsx`.
- **Pages:** **Operations** (crew, standby, inbox, calls, reset), **Mission documents** (upload, readiness, publish), **Intel & live data** (weather, map/hospitals, archive, register issues, logistics).
- **Realtime:** `EventSource` `/api/stream` pushes `state` events per mission.
- **Key APIs:** `/api/missions`, `/{mid}/activate` (select + publish to agent), `/{mid}/publish`, documents CRUD + demo load, `/api/decisions`, `/api/accept-eta`, `/api/calls` + token/heartbeat, `/api/missions/{mid}/weather/refresh`.

Callsigns are **not** shown in the UI (presenter card in `DEMO.md` only).

## Command chat (commander ↔ agent, text)

- **Path:** console `POST /api/missions/{mid}/chat` → Langflow `/run` with `crew_id = CONSOLE::<key>` and `{"op": "chat", "text", "history"}` → engine `handle_command_chat` (its own prompt, `CHAT_RULES`) → Jeen LLM Core. Same flow, same engine node, second agent.
- **Context:** mission summary, personnel with live status (no callsigns), command board, messages sent with delivery, automated checks, relevant document sections.
- **Actions:** machine lines `MESSAGE | <keys or ALL> | <text>` and `DECISION | REQ-n | …`. The engine validates recipients, refuses callsigns, writes `message` / `decision` records, and builds the confirmation from what it actually wrote.
- **Delivery:** every voice turn speaks waiting messages (`messages_for`) and marks them delivered in the turn record. `ALL` = active crew (replaced crew out, called-up standby in). Personal / unknown lines only hear that a message waits; it stays undelivered until an operational call. The console shows per-recipient delivery live.

## Live data and intel

Prepared at **publish** / activate into the mission package and workspace cache:

| Source | Use |
|--------|-----|
| **Open-Meteo** + **METAR** | Weather now / at an hour / next two days for gazetteer places and any public place the caller names (geocoded); mission names, crew names, callsigns and non-public places are never sent out (hashed, versioned blocklist in the package) |
| **OpenStreetMap (Nominatim)** | Nearest facilities (fuel, pharmacy, police, hotels, helipads…) and straight-line distance / direction, live per question |
| **OSM snapshot** | Hospitals (and route context) from `osm-seed.json` / `data/workspaces/<mid>/osm.json` — not live Overpass on every call |
| **Mission history** | `missions/history.json` ranked by profile + area → package `history` for “similar past missions” and security incidents on Intel page |
| **Register issues** | From `mission.json` `register_issues` (command-only flags respected in engine) |

## Versions and publish

1. Documents live under `data/workspaces/<mid>/` (uploads + extracted text).
2. `missions.publish(mid)` builds a versioned JSON **package** (increments `data/published.json` versions), refreshes live weather/OSM as configured, validates Langflow graph (3 nodes / 2 edges).
3. PATCH Langflow engine node field `package_json` only — no graph edits on routine publish.
4. **Activate** mission in sidebar = publish + set active agent context.

## Measured latency

Measured 2026-11-23 (`data/reports/demo-20261123-1627-talk.md`, 47/47 checks, 36 Talk turns, relay LLM gpt-5.2):

| Path | Typical | Max |
|---|---|---|
| Engine tool (Langflow `/run`), deterministic turns (identity, ETA, switch) | 0.4–0.7 s | 0.7 s |
| Engine tool, LLM turns (briefing, weather, issues) | 2.1–3.8 s | 3.8 s |
| Full Jeen Talk **text-chat** turn (relay LLM + tool + relay reads result) | median 15.7 s | 21.2 s |
| Console command (Approve / Accept ETA) | 0.5 s | — |

About 11–13 s of each Talk turn is spent in the relay LLM, not in the tool. Other relay rows were faster but failed (`scripts/relay_bench.py`): claude-sonnet-5 returned nothing, gemini-3.1-flash-lite spoke nothing, gpt-5.4-nano called the tool before the callsign. Voice calls stream TTS, so the spoken delay is lower than the text-chat total. The user checked it by hand and accepted it for the demo.