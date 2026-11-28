"""Creates the Jeen Talk side of Mission 03 Final, leaving the v2 agent untouched:

1. duplicate the v2 copy agent (same voice, STT, LLM relay settings) -> "Agent 03 · Final (Jeen Defense)"
2. create the HTTP tool mission03_briefing -> Langflow /run on the new 3-node flow
3. bind only that tool to the new agent, set the callsign instructions

Ids go to data/talk.json. Re-running updates the tool URL/body and the instructions (idempotent).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend import jeen, missions  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / "data" / "talk.json"
SOURCE_AGENT = "69bd87e5-c1f0-4cfc-9dd9-33bebd722f25"  # v2 copy agent: read + duplicate only
NAME = "Agent 03 · Final (Jeen Defense)"


def _raw(method, path, body):
    """Unguarded call, only where a protected id appears as the SOURCE of a duplicate or an inherited binding on OUR agent."""
    h = {"Authorization": "Bearer " + jeen.secret("JEEN_TALK_USER_TOKEN"), "X-Organization-Id": jeen.TALK_ORG,
         "Content-Type": "application/json", "User-Agent": "curl/8.7.1"}
    code, payload = jeen._curl(method, jeen.TALK + path, h, json.dumps(body).encode() if body is not None else None, 60)
    if code >= 400:
        raise jeen.JeenError(f"HTTP {code} {method} {path}: {payload[:200]!r}")
    return json.loads(payload) if payload.strip() else None


def find_agent_by_name(name):
    d = jeen.talk("GET", "/agents")
    items = d if isinstance(d, list) else (d.get("items") or d.get("agents") or [])
    return [a for a in items if a.get("name") == name]


def tool_body(flow_id: str) -> dict:
    tpl = {
        "input_value": "{{transcript}}",
        "input_type": "chat",
        "output_type": "chat",
        "session_id": "m03-$session_id",
        "tweaks": {missions.ENGINE_NODE: {"crew_id": "{{crew_id}}", "access_token": jeen.secret("JEEN_JWT")}},
    }
    return {
        "name": "mission03_briefing", "display_name": "mission03_briefing", "tool_type": "http_request", "is_active": True,
        "description": "Mission 03 briefing engine (Python, Jeen Langflow). Call it on every caller utterance after identification. "
                       "Sends the exact transcript plus crew_id; returns the answer to speak verbatim.",
        "filler_enabled": False,
        "config": {"url": f"https://langflow.prod.jeenai.app/api/v1/run/{flow_id}?stream=false", "method": "POST",
                   "headers": {"x-api-key": jeen.secret("JEEN_API_KEY"), "Content-Type": "application/json"},
                   "timeout": 30, "body_template": json.dumps(tpl, indent=2)},
        "parameters": {"type": "object", "required": ["turn", "transcript", "crew_id"], "properties": {
            "turn": {"type": "integer", "description": "Running number of this tool call in the call: 1, 2, 3, ... Always one more than your previous call, so no two calls are identical."},
            "crew_id": {"type": "string", "description": "<first name>::<callsign>::<line>. <callsign> is the code word the caller said; never a word you chose. Same value on every call."},
            "transcript": {"type": "string", "description": "The caller's exact words, verbatim, in English."}}},
    }


def main():
    st = json.loads(STATE.read_text()) if STATE.exists() else {}
    fid = missions.flow_id()
    if not fid:
        raise SystemExit("deploy the flow first")
    if not st.get("agent_id"):
        found = find_agent_by_name(NAME)
        if found:
            st["agent_id"] = found[0]["id"]
            STATE.write_text(json.dumps(st, indent=1))
    if not st.get("agent_id"):
        a = _raw("POST", f"/agents/{SOURCE_AGENT}/duplicate", {"name": NAME})
        st["agent_id"] = a["id"]
        STATE.write_text(json.dumps(st, indent=1))
        print("agent duplicated", a["id"])
    aid = st["agent_id"]
    body = tool_body(fid)
    if st.get("tool_id"):
        jeen.talk("PUT", f"/tools/{st['tool_id']}", body)
    else:
        t = jeen.talk("POST", "/tools", body)
        st["tool_id"] = t["id"]
        STATE.write_text(json.dumps(st, indent=1))
        print("tool created", t["id"])
    bound = jeen.talk("GET", f"/agents/{aid}/tools") or []
    bound = bound if isinstance(bound, list) else bound.get("items", bound.get("tools", []))
    for b in bound:
        bid = b.get("tool_id") or b.get("id")
        if bid and bid != st["tool_id"]:
            _raw("DELETE", f"/agents/{aid}/tools/{bid}", None)  # drop the inherited v2 binding on OUR agent only
            print("unbound inherited tool", bid[:8])
    if not any((b.get("tool_id") or b.get("id")) == st["tool_id"] for b in bound):
        jeen.talk("POST", f"/agents/{aid}/tools/{st['tool_id']}")
    a = jeen.talk("GET", f"/agents/{aid}")
    md = dict(a.get("agent_metadata") or {})
    md.update(greeting_enabled=True, greeting_type="exact",
              greeting_message="This is Mission Command. I do not recognize this number. Who am I speaking with?")
    instr = (ROOT / "deploy" / "agent-instructions.txt").read_text()
    jeen.talk("PUT", f"/agents/{aid}", {"name": NAME, "instructions": instr, "agent_metadata": md})
    print("agent ready", aid, "tool", st["tool_id"])


if __name__ == "__main__":
    main()
