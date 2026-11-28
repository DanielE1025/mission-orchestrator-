# Jeen Defense. — Mission 03 Final

Voice mission-briefing demo for **Jeen Defense.**: a Jeen Talk voice agent calls an HTTP tool (`mission03_briefing`), which runs a Jeen Langflow flow with a single Python engine component, which in turn calls Jeen LLM Core for natural-language turns. Three training missions share one agent; the console switches which mission package is active.

**Two agents, one Langflow engine node:** the voice briefing agent (crew calls through Jeen Talk) and the **Command chat** (the commander types in the console: questions about the mission, and manual messages to one crew member, several, or the whole crew; each recipient hears the message at the start of their next operational call). Both run over Jeen LLM Core. Live tools: Open-Meteo weather and OpenStreetMap for any public place the caller names.

**Production flow:** `f918c4c4-ca38-4d4a-9d10-b88f98c98a9a` (“Mission 03 · Final (Python engine)”)  
**Talk agent:** `a1e3af37-90b6-4d8f-a860-5f2d67079396` (“Agent 03 · Final (Jeen Defense)”)

## Quick start

Prerequisites: Python 3.9+ venv at `.venv`, secrets in `../mbc-console-grok/.env`, Node (project uses `~/Documents/Codex/.tools/node-v26.13.1-darwin-arm64/bin`).

```zsh
cd mission03-final
zsh scripts/run.sh
```

Open [http://127.0.0.1:4310](http://127.0.0.1:4310). Use `--build` to force a Vite rebuild. Run the server in a normal terminal (binding to localhost is required).

## Project layout

| Path | Purpose |
|------|---------|
| `backend/` | FastAPI app (`app.py`), Jeen API clients (`jeen.py`, `talk.py`), missions/package (`missions.py`), Langflow channel (`channel.py`) |
| `engine/` | Briefing engine (`engine.py`) and Langflow component shim (`component.py`) |
| `web/` | React + Vite console (Operations, Mission documents, Intel & live data) |
| `missions/m1`, `m2`, `m3` | `mission.json`, `documents/`, `osm-seed.json` per mission |
| `missions/places.json` | Public gazetteer for live weather/METAR |
| `missions/history.json` | Internal archive for similar past missions |
| `deploy/` | Talk agent instructions (`agent-instructions.txt`) |
| `scripts/` | Deploy, Talk setup and utilities (below) |
| `data/` | `flow.json`, `talk.json`, `published.json`, per-mission workspaces |

## Scripts

| Script | Role |
|--------|------|
| `scripts/deploy_flow.py` | Build/deploy the 3-node Langflow flow; inline engine code into `MissionEngine-m03` |
| `scripts/setup_talk.py` | Idempotent Jeen Talk agent + `mission03_briefing` tool (duplicates from v2 read-only) |
| `scripts/set_relay_model.py` | Set relay LLM row on the Final agent only (`set_relay_model.py <llm_row_id>`) |
| `scripts/simulate.py` | Local engine + LLM Core with in-memory channel |
| `scripts/fetch_osm_seeds.py` | Refresh `missions/<id>/osm-seed.json` (hospitals/airfields near route) |
| `scripts/run.sh` | Build UI if needed; serve console on port 4310 |

## Safety

- **Secrets:** load from `../mbc-console-grok/.env` (not in this repository) (`JEEN_API_KEY`, `JEEN_JWT`, `JEEN_TALK_USER_TOKEN`). Never print or commit them.
- **Protected fallback (v2 demo in `mbc-console-grok`):** flow `982efe25-9dae-4c35-aa41-40aef042d6c0` and agent `69bd87e5-c1f0-4cfc-9dd9-33bebd722f25` are blocked from writes in `backend/jeen.py` — do not modify or deploy against them.

See `HANDOVER.md` for build notes and known issues.