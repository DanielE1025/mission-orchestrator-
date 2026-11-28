"""Read model of a mission's command channel (Langflow messages) -> dashboard state. Console writes go through the
engine (crew_id "CONSOLE::<key>"), so every record has one writer path and one format."""
from __future__ import annotations

import json
import threading
import time
from typing import Dict, List, Optional

from engine.engine import (RECORD_PREFIX, TOPICS, delivered_to, latest, message_recipients, messages_for, parse_records,
                           updates_for)

IDENT_PATHS = {"open", "open_logistics", "open_cmd", "callup_open", "standby_open", "callup_status"}


def safe_q(r: dict) -> str:
    """The identifying utterance contains the callsign: never send it to the browser (older records included)."""
    return "(identity verified)" if r.get("path") in IDENT_PATHS else r.get("q", "")
from . import jeen, missions

_cache: Dict[str, dict] = {}  # mid -> {"records": [...], "ts": float, "error": str|None}
_lock = threading.Lock()


def refresh(mid: str) -> List[dict]:
    fid = missions.flow_id()
    try:
        msgs = jeen.messages(fid, missions.bus_session(mid)) if fid else []
        recs = parse_records([m.get("text", "") for m in msgs])
        with _lock:
            _cache[mid] = {"records": recs, "ts": time.time(), "error": None}
        return recs
    except Exception as e:  # keep the last good state; show the error
        with _lock:
            c = _cache.setdefault(mid, {"records": [], "ts": 0})
            msg = str(e)
            if any(f"HTTP {code}" in msg for code in (502, 503, 504)):  # gateway: the Langflow service itself is down
                msg = "Jeen Langflow (prod) is not responding (%s), retrying automatically" % next(
                    code for code in ("502", "503", "504") if f"HTTP {code}" in msg)
            c["error"] = msg[:160]
        return c["records"]


def records(mid: str, max_age: float = 3.0) -> List[dict]:
    c = _cache.get(mid)
    if not c or time.time() - c["ts"] > max_age:
        return refresh(mid)
    return c["records"]


def reset(mid: str) -> None:
    jeen.delete_session(missions.bus_session(mid))
    with _lock:
        _cache[mid] = {"records": [], "ts": time.time(), "error": None}


def console_command(cmd: dict, timeout: float = 30) -> dict:
    """Write through the engine (active mission only). The command chat also needs Jeen LLM Core: pass the JWT."""
    tweak = {"crew_id": "CONSOLE::" + missions.console_key()}
    if cmd.get("op") == "chat":
        tweak["access_token"] = jeen.secret("JEEN_JWT")
    out = jeen.run_flow(missions.flow_id(), json.dumps(cmd), "console-%d" % int(time.time() * 1000), {missions.ENGINE_NODE: tweak}, timeout=timeout)
    try:
        return json.loads(out)
    except ValueError:
        raise jeen.JeenError(out[:120])


def state(mid: str, calls: Dict[str, dict]) -> dict:
    m = missions.definition(mid)
    recs = records(mid)
    people = {p["key"]: p for p in m["roster"]}
    name = lambda k: people.get(k, {}).get("name", k)  # noqa: E731
    now = time.time()
    in_call = {c["crewKey"] for c in calls.values() if c.get("mission") == mid}

    # inbox
    inbox = []
    for r in recs:
        if r.get("kind") != "request":
            continue
        d = latest(recs, "decision", req=r["id"])
        cu = latest(recs, "callup", req=r["id"])
        arr = latest(recs, "arrival", req=r["id"])
        phase = None
        if cu:
            phase = "awaiting_call"
            if arr:
                phase = {"on time": "confirmed", "late": "late", "declined": "declined"}.get(arr.get("status"), "awaiting_call")
        inbox.append({
            "id": r["id"], "type": r.get("type", "request"), "crewKey": r["crew"], "crewName": name(r["crew"]),
            "category": r.get("category"), "urgency": r.get("urgency", "normal"), "content": r.get("content", ""), "at": r.get("at"),
            "status": d["status"] if d else "pending", "note": (d or {}).get("note", ""),
            "replaces": r.get("replaces"), "replacesName": name(r["replaces"]) if r.get("replaces") else None,
            "suggested": r.get("suggested"), "suggestedName": name(r["suggested"]) if r.get("suggested") else None,
            "callup": {"standby": cu["standby"], "standbyName": name(cu["standby"]), "report": cu.get("report"), "phase": phase,
                       "eta": (arr or {}).get("eta"), "accepted": bool((arr or {}).get("note"))} if cu else None,
        })

    # crew cards
    core = (m.get("topics") or TOPICS)[:3]
    crew = []
    for p in m["roster"]:
        k = p["key"]
        turns = [r for r in recs if r.get("kind") == "turn" and r.get("crew") == k]
        topics = []
        for t in turns:
            if t.get("topic") and t["topic"] not in topics and t["topic"] != "history":
                topics.append(t["topic"])
        replaced_by = None
        for r in recs:
            if r.get("kind") == "arrival" and r.get("replaces") == k and r.get("status") == "on time":
                replaced_by = name(r.get("standby"))
        cu = latest(recs, "callup", standby=k)
        arr = latest(recs, "arrival", standby=k)
        status = "in_call" if k in in_call else ("briefed" if len([t for t in topics if t in core]) >= 3
                                                  else ("called" if turns else "not_called"))
        # same delivery rules as the engine: an update is pending until a turn of this caller lists its uid as delivered
        rpkg = {"roster": m["roster"]}
        update = "pending" if (updates_for(rpkg, recs, k) or messages_for(rpkg, recs, k)) else ("delivered" if any(t.get("delivered") for t in turns) else None)
        crew.append({
            "key": k, "name": p["name"], "first": p["first"], "role": p["role"], "aircraft": p.get("aircraft"), "flight": p.get("flight"),
            "lead": bool(p.get("lead")), "standby": bool(p.get("standby")), "covers": p.get("covers"), "report": p.get("report"),
            "lines": p.get("lines", ["operational"]), "status": status, "topics": topics,
            "lastLine": turns[-1].get("line") if turns else None, "lastAt": turns[-1].get("at") if turns else None,
            "replacedBy": replaced_by, "update": update,
            "callup": {"req": cu["req"], "eta": (arr or {}).get("eta"), "status": (arr or {}).get("status")} if cu else None,
        })

    log = [{"at": r.get("at"), "crewKey": r.get("crew"), "crewName": name(r.get("crew")), "q": safe_q(r), "a": r.get("a", ""),
            "path": r.get("path"), "line": r.get("line"), "topic": r.get("topic"), "src": r.get("src") or []}
           for r in recs if r.get("kind") == "turn"][-60:]
    rpkg = {"roster": m["roster"]}
    messages = []
    for r in recs:
        if r.get("kind") != "message":
            continue
        got = set(delivered_to(recs, r))
        messages.append({"id": r["uid"], "at": r.get("at"), "text": r.get("text", ""), "all": r.get("to") == "all",
                         "to": [{"key": k, "name": name(k), "delivered": k in got} for k in message_recipients(rpkg, recs, r)]})
    c = _cache.get(mid, {})
    return {"mission": mid, "crew": crew, "inbox": inbox, "log": log, "messages": messages, "records": len(recs),
            "channelError": c.get("error"), "updated": c.get("ts")}


def greeting_kind(mid: str, crew_key: str, mode: str) -> str:
    recs = records(mid, 0)
    last = max([r.get("at", "") for r in recs if r.get("kind") == "turn" and r.get("crew") == crew_key] or [""])
    if mode == "callup" or any(r.get("kind") == "callup" and r.get("standby") == crew_key and r.get("at", "") > last for r in recs):
        return "callup"
    mine = {r["id"] for r in recs if r.get("kind") == "request" and r.get("crew") == crew_key}
    if last and any(r.get("kind") in ("decision", "arrival") and r.get("req") in mine and r.get("at", "") > last for r in recs):
        return "update"
    if messages_for({"roster": missions.definition(mid)["roster"]}, recs, crew_key):
        return "update"  # a commander message is waiting
    return "return" if last else "first"


def call_trace(mid: str, crew_key: str, since_iso: str) -> dict:
    """The turns of ONE engine call of this crew member that started after the console call opened (aware ISO times,
    engine timezone). Verification and line come from the engine's own records. Labels only, no answer text."""
    turns = [r for r in records(mid, 1.5) if r.get("kind") == "turn" and r.get("crew") == crew_key and (r.get("at") or "") >= since_iso]
    if not turns:
        return {"verified": False, "line": None, "turns": []}
    opening = next((r for r in turns if r.get("path") in IDENT_PATHS), None)
    if not opening:
        return {"verified": False, "line": None, "turns": []}
    call = opening.get("call")
    mine = [r for r in turns if r.get("call") == call]
    return {"verified": True, "line": opening.get("line"),
            "turns": [{"at": r.get("at"), "topic": r.get("topic"), "path": r.get("path"), "src": r.get("src") or []} for r in mine][-12:]}
