# Stable snapshot 2026-11-22

Live state of the COPY setup that passed the manual voice tests (originals untouched).

- `flow-03-console-982efe25.json`: Langflow copy flow 03-console (153 nodes). Restore with
  `PATCH /api/v1/flows/982efe25-9dae-4c35-aa41-40aef042d6c0` body `{"data": <data>}`.
- `agent-03-console-69bd87e5.json`: Jeen Talk copy agent "Agent 03 – Console". Restore with
  `PUT /agents/69bd87e5-c1f0-4cfc-9dd9-33bebd722f25` body `{name, instructions, agent_metadata}`.
  `greeting_message` is rewritten per call by the server (`setGreeting`), so its value here is just the last call.

What this version fixes (vs main):
- Exact per-call greeting chosen from the channel state (first / update / call-up / return); no LLM opening, no race.
- Commander session rotated on reset (no stale "duplicate" memory).
- Separate messages: failed identity vs no assignment; gender by roster name, overriding Jeen Talk voice gender detection.
- Arrival confirmation keeps the request visible; approved replacement announced mid-call; dynamic return-call opening with topic history.
- End of briefing: "נשארו עוד ... לסיים בכל זאת?" then a short closing and end_call; full summary only on explicit request.

Note: the flow contains the demo roster codes (it verifies identity), demo data only.
