"""Benchmark relay LLM rows of the Mission 03 Final Talk agent (never v2): turn time vs tool time, tool-call count.

    python scripts/relay_bench.py <llm_row_id> [...]     # restores the current row at the end
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend import channel, jeen, missions, talk  # noqa: E402

MSGS = ["Yes.", "Raven.", "Yes.", "Yes.", "Yes."]  # line, callsign, briefing, weather, issues
EXPECTED_CALLS = 4


def set_row(aid: str, row: str) -> None:
    mp = jeen.talk("GET", f"/agents/{aid}/model-preferences")
    mp["model_preferences"]["llm_model_id"] = row
    jeen.talk("PUT", f"/agents/{aid}/model-preferences", {"model_preferences": mp["model_preferences"], "model_configs": mp.get("model_configs") or {}})


def main(rows):
    aid = talk.ids()["agent_id"]
    orig = jeen.talk("GET", f"/agents/{aid}/model-preferences")["model_preferences"]["llm_model_id"]
    if missions.published().get("active") != "m1":
        missions.publish("m1")
    try:
        for row in rows:
            set_row(aid, row)
            channel.reset("m1")
            r = talk.chat(MSGS, greeting=talk.greeting_text("Daniel", "first", "operational"))
            calls = r[-1]["tool_calls"]
            turns = [x["s"] for x in r[:-1]]
            tools = [c["s"] for c in calls]
            print(json.dumps({"row": row, "turn_s": turns, "tool_s": tools, "calls": len(calls), "expected": EXPECTED_CALLS,
                              "replies": [x["agent"][:70] for x in r[:-1]]}), flush=True)
    finally:
        set_row(aid, orig)


if __name__ == "__main__":
    main(sys.argv[1:])
