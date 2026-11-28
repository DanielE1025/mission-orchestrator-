"""Jeen Talk: per-call exact greeting on the Mission 03 Final agent, LiveKit voice token, text-chat test client."""
from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import List, Optional

from . import jeen

ROOT = Path(__file__).resolve().parent.parent


def ids() -> dict:
    p = ROOT / "data" / "talk.json"
    if not p.exists():
        raise jeen.JeenError("Jeen Talk agent not set up (run scripts/setup_talk.py)")
    return json.loads(p.read_text())


def greeting_text(first: str, kind: str, line: str, org: str = "Mission Command") -> str:
    """Fixed opening line (no LLM, no mission content before the callsign). Line = simulated caller-ID lookup."""
    if line == "unknown":
        return "%s. I do not recognize this number. Who am I speaking with?" % (org[0].upper() + org[1:])
    if not re.match(r"^[A-Za-z][A-Za-z'-]{1,15}$", first):
        raise ValueError("bad name")
    why = {"first": "This is urgent. ", "callup": "This is an urgent call-up. ", "update": "I have an update for you. ", "return": ""}.get(kind, "")
    phone = ("your operational phone" if org == "Mission Command" else "your operational agency phone") if line == "operational" else "your personal phone"
    return f"{first}, this is {org}. {why}I see you are calling from {phone}. Is that correct?"


_last_greeting = {"text": ""}


def set_greeting(text: str) -> None:
    if text == _last_greeting["text"]:
        return
    aid = ids()["agent_id"]
    a = jeen.talk("GET", f"/agents/{aid}")
    md = dict(a.get("agent_metadata") or {})
    md.update(greeting_enabled=True, greeting_type="exact", greeting_message=text)
    jeen.talk("PUT", f"/agents/{aid}", {"name": a["name"], "instructions": a["instructions"], "agent_metadata": md})
    _last_greeting["text"] = text


def voice_token() -> dict:
    d = jeen.talk("POST", "/livekit/token", {"participant_name": "user", "agent_id": ids()["agent_id"], "mode": "voice"})
    return {"token": d["token"], "ws_url": d["ws_url"], "room_name": d.get("room_name")}


def chat(messages: List[str], greeting: Optional[str] = None) -> List[dict]:
    """Text chat with the same agent (relay LLM + tool) as voice. Returns per-turn replies + timings + tool args."""
    if greeting:
        set_greeting(greeting)
    s = jeen.talk("POST", "/chat/new", {"agent_id": ids()["agent_id"], "metadata": {}})
    sid = s.get("session_id") or s.get("id")
    out = []
    for m in messages:
        t = time.time()
        raw = jeen.request("POST", jeen.TALK + "/chat", headers={"Authorization": "Bearer " + jeen.secret("JEEN_TALK_USER_TOKEN"),
                                                                 "X-Organization-Id": jeen.TALK_ORG},
                           body={"session_id": sid, "message": m, "context": {}, "stream": True}, timeout=120, raw=True)
        txt = ""
        for line in raw.decode("utf-8", "replace").splitlines():
            if line.startswith("data:"):
                try:
                    d = json.loads(line[5:].strip())
                except ValueError:
                    continue
                if isinstance(d, dict):
                    txt += d.get("content") or d.get("delta") or d.get("text") or ""
        out.append({"user": m, "agent": txt.strip(), "s": round(time.time() - t, 1)})
    time.sleep(2)
    try:
        ev = jeen.talk("GET", f"/sessions/{sid}/events?limit=200")
        items = ev.get("items", ev) if isinstance(ev, dict) else ev
        calls = [{"args": c.get("arguments"), "s": c.get("elapsed_seconds")} for e in items if e.get("event_type") == "tools_executed"
                 for c in e["event_data"].get("tool_calls", [])]
    except Exception:
        calls = []
    return out + [{"tool_calls": calls, "session": sid}]


class ChatSession:
    """One Talk text-chat session (same relay LLM + tool as voice), driven turn by turn."""

    def __init__(self, greeting: str):
        set_greeting(greeting)
        s = jeen.talk("POST", "/chat/new", {"agent_id": ids()["agent_id"], "metadata": {}})
        self.sid = s.get("session_id") or s.get("id")

    def send(self, message: str) -> tuple:
        t = time.time()
        raw = jeen.request("POST", jeen.TALK + "/chat", headers={"Authorization": "Bearer " + jeen.secret("JEEN_TALK_USER_TOKEN"),
                                                                 "X-Organization-Id": jeen.TALK_ORG},
                           body={"session_id": self.sid, "message": message, "context": {}, "stream": True}, timeout=120, raw=True)
        txt = ""
        for line in raw.decode("utf-8", "replace").splitlines():
            if line.startswith("data:"):
                try:
                    d = json.loads(line[5:].strip())
                except ValueError:
                    continue
                if isinstance(d, dict):
                    txt += d.get("content") or d.get("delta") or d.get("text") or ""
        return txt.strip(), time.time() - t

    def tool_calls(self) -> List[dict]:
        time.sleep(2)
        ev = jeen.talk("GET", f"/sessions/{self.sid}/events?limit=200")
        items = ev.get("items", ev) if isinstance(ev, dict) else ev
        return [{"args": json.loads(c.get("arguments") or "{}"), "s": c.get("elapsed_seconds")} for e in items
                if e.get("event_type") == "tools_executed" for c in e["event_data"].get("tool_calls", [])]
