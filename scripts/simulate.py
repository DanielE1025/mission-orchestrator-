"""Local text simulator: the same engine as in Langflow, with the real Jeen LLM Core and an in-memory channel.

    python scripts/simulate.py m1 "Daniel::Raven::operational" "Start briefing" "yes" "yes" ...
    python scripts/simulate.py m1 --script demo        # the demo question set (see scripts/demo_questions.py)
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend import jeen, missions  # noqa: E402
from engine.engine import Deps, handle_turn  # noqa: E402

MODEL = "claude-4.6-sonnet"


class Sim:
    def __init__(self, mid: str, live: bool = True):
        if not missions.docs(mid):
            missions.load_demo_documents(mid)
        self.pkg = missions.build_package(mid, 1, missions.weather_snapshot(mid) if live else [], missions.osm_snapshot(mid) if live else {})
        self.records: list = []
        self.hist: dict = {}
        self.deps = Deps(llm=lambda msgs: jeen.completion(MODEL, msgs, max_tokens=450),
                         get=lambda u: jeen.request("GET", u, headers={}, timeout=6))

    def say(self, crew_id: str, text: str, call: str = "call-1") -> dict:
        h = self.hist.setdefault(call, [])
        t = time.time()
        turn = handle_turn(text, crew_id, call, self.pkg, self.records, list(h), self.deps)
        h += [("user", text), ("assistant", turn.reply)]
        self.records += turn.records
        return {"reply": turn.reply, "s": round(time.time() - t, 2), **turn.meta}

    def console(self, cmd: dict) -> dict:
        t = handle_turn(json.dumps(cmd), "CONSOLE::" + missions.console_key(), "console", self.pkg, self.records, [], self.deps)
        self.records += t.records
        return {"reply": t.reply, **t.meta}


if __name__ == "__main__":
    mid, crew = sys.argv[1], sys.argv[2]
    s = Sim(mid)
    for line in sys.argv[3:]:
        r = s.say(crew, line)
        print(f"> {line}\n< {r['reply']}\n  [{r.get('path')} {r['s']}s topic={r.get('topic')} tools={r.get('tools')}]")
