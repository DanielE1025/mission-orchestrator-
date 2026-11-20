# MBC Command Console: delivery report

All personal identification codes are intentionally omitted from this repository.

## What was built
- A local console (Node/Fastify + React, RTL) on `127.0.0.1:4310`, started with `npm run demo`.
- Live crew board, start-call to a Jeen Talk voice window pre-bound to the person (the identification code is still required and fails closed), command inbox with Approve / Reject / Forward, standby crew call-up and briefing.
- Keys stay on the local backend (reads `.env`); nothing secret reaches the browser bundle.

## Jeen Talk / Langflow objects used (Test org only)
- Copy flow `03-console`: `982efe25-9dae-4c35-aa41-40aef042d6c0` (v5.1)
- Copy agent: `69bd87e5-c1f0-4cfc-9dd9-33bebd722f25` (tool `bfd0ba07`)
- Console bus session: `mbc-console-bus` (the only thing "Reset demo" clears)

## Changes to the copy flow
- v4: hardening pass.
- v5: decision crew key derived deterministically from the owner of the request in the bus (fixes a misrouted decision, REG-01); fails closed if the owner cannot be resolved. Identity locked per session (ID-18).
- v5.1: removed a ChatOutput `sender_name` edge that caused HTTP 500 on valid identification; lock moved to `mbc-console-lock-<session>` holding only the crew key and `verified`.
- A local JSON backup was taken before every flow change.

## Console safety nets
- Decision target must equal the requester; otherwise marked `misrouted`, HTTP 502, warning logged, never resent.
- Open questions cannot be approved (HTTP 409).
- New command session per server start.

## Test results
- Unit/integration: 70/70.
- QA on v5.1: happy path, REG-01, ACC-09, ID-18, RACE-07/08, OQ-01, ADV-a and five refusal cases pass.
- Live decision flow through the console: 15/15; voice through the console: 12/12 with no code spoken aloud.
- Read-only audit: no codes or keys in logs, state, SSE or the bundle.

## Originals untouched
Agent 03 (`6cac973a-...`), flow 03 (`8d7e5c01-...`), `mbc_briefing` and `mbc-command-bus` were read only and not modified (verified after the final changes).

## Known gaps
- No lockout after repeated wrong identification (ID-11).
- Late pre-bind on the agent path (ID-15-B).
- The commander's spoken count can be wrong; the console is authoritative.
- Wording is LLM-generated (ADV-b/c, low; no writes result).
- Full voice identification with a real microphone is not yet tested; test it first on the demo Mac.
- `JEEN_JWT` expires around 2026-12-18.
- The original flow 03 is likely vulnerable to the same issues; not changed by design.
