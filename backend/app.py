"""Mission 03 Final console: FastAPI on 127.0.0.1:4310.

Run:  .venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 4310
Secrets stay on this server; the browser only gets short-lived LiveKit room tokens.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, Optional

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import channel, jeen, missions, talk
from .documents import key_facts, readiness

ROOT = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("M03_PORT", "4310"))
OK_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"} | set(filter(None, os.environ.get("M03_DEV_HOSTS", "").split(",")))
app = FastAPI(title="Mission 03 Final console", docs_url=None, redoc_url=None)
calls: Dict[str, dict] = {}
events: list = []  # system log (calls opened/ended, publishes, decisions)
_busy = threading.Lock()


def sys_event(mid: Optional[str], text: str) -> None:
    events.append({"at": time.strftime("%H:%M:%S"), "mission": mid, "text": text})
    del events[:-200]


@app.middleware("http")
async def guard(request: Request, call_next):
    """Same-origin only (CSRF / DNS-rebinding): known Host on every request, X-M03-Console on every write."""
    host = (request.headers.get("host") or "").lower()
    if host not in OK_HOSTS:
        return JSONResponse({"error": "forbidden host"}, 403)
    if request.method not in ("GET", "HEAD"):
        origin = request.headers.get("origin")
        if origin and re.sub(r"^https?://", "", origin.lower()) not in OK_HOSTS:
            return JSONResponse({"error": "forbidden origin"}, 403)
        beacon = re.match(r"^/api/calls/[0-9a-f-]{36}/bye$", request.url.path)
        if not beacon and request.headers.get("x-m03-console") != "1":
            return JSONResponse({"error": "missing console header"}, 403)
    return await call_next(request)


def check_mid(mid: str) -> str:
    if mid not in missions.MISSION_IDS:
        raise HTTPException(404, "unknown mission")
    return mid


def active() -> Optional[str]:
    return missions.published().get("active")


# ---------- missions ----------
# Data-source badges shown in the console (kind: live | snapshot | internal | synthetic | doc). Missions may override.
DEFAULT_SOURCES = [{"kind": "live", "label": "Open-Meteo"}, {"kind": "live", "label": "METAR"},
                   {"kind": "snapshot", "label": "OpenStreetMap"}, {"kind": "internal", "label": "Mission archive"},
                   {"kind": "synthetic", "label": "Demo roster"}]


def mission_summary(mid: str) -> dict:
    m = missions.definition(mid)
    ds = missions.docs(mid)
    rd = readiness(ds, m.get("required_docs"))
    pub = missions.published()
    return {"id": mid, "code": m["code"], "name": m["name"], "kind": m["kind"], "summary": m["summary"], "accent": m.get("accent"),
            "dateLabel": m.get("date_label"), "base": m["base"], "takeoff": m["takeoff"], "landing": m.get("landing"),
            "reportTime": m["report_time"], "reportPlace": m["report_place"], "docCount": len(ds), "readiness": rd["level"],
            "active": pub.get("active") == mid, "version": pub.get("versions", {}).get(mid), "publishedAt": pub.get("at", {}).get(mid),
            "profile": m.get("profile"), "crewCount": sum(1 for p in m["roster"] if not p.get("standby")),
            "standbyCount": sum(1 for p in m["roster"] if p.get("standby")),
            "agent": {"name": m.get("agent_name", "Mission Command · %s" % m["code"]), "channel": "Jeen Talk voice",
                      "lines": m.get("line_policy", "Operational line: full briefing · Personal / unknown: logistics only")},
            "sources": m.get("sources", DEFAULT_SOURCES)}


@app.get("/api/missions")
def list_missions():
    return {"missions": [mission_summary(m) for m in missions.MISSION_IDS], "active": active(),
            "flow": bool(missions.flow_id()), "voice": has_voice()}


@app.get("/api/missions/{mid}")
def mission_detail(mid: str):
    check_mid(mid)
    m = missions.definition(mid)
    ds = missions.docs(mid)
    wx = missions.cached_weather(mid)
    osm_p = missions.ws_dir(mid) / "osm.json"
    if not osm_p.exists():
        missions.osm_snapshot(mid)  # copies the shipped seed
    osm = json.loads(osm_p.read_text()) if osm_p.exists() else {}
    hidden = {"callsign"}  # callsigns are identification words: never sent to the browser
    return {
        **mission_summary(mid),
        "roster": [{k: v for k, v in p.items() if k not in hidden} for p in m["roster"]],
        "points": [{k: v for k, v in p.items() if k in ("name", "event", "time", "role", "public", "lat", "lon", "key_point")}
                   for p in missions.places_for(m) if p.get("event_time")],
        "documents": [{k: d[k] for k in ("id", "filename", "type", "type_label", "mission_code", "version", "title", "chars", "issues")}
                      | {"sections": len(d["sections"])} for d in ds],
        "readinessDetail": readiness(ds, m.get("required_docs")),
        "weather": wx.get("points", []), "weatherAt": wx.get("ts"),
        "osm": {k: osm.get(k) for k in ("fetched", "hospitals", "airfields", "error")},
        "history": missions.similar_history(mid), "lastActivity": missions.last_activity(mid),
        "issues": missions.automated_issues(mid, wx.get("points", [])),
        "logistics": m.get("logistics"), "contacts": m.get("contacts", []),
        "picture": situation_picture(ds),
    }


def situation_picture(ds: list) -> Optional[dict]:
    """Civil missions: the current approved situation picture (version, approval line, sections with their need-to-know roles)."""
    rd = readiness(ds)
    cur = [d for d in ds if d["type"] == "SITUATION_PICTURE" and d["id"] in rd["current"]]
    if not cur:
        return None
    d = cur[0]
    return {"version": d["version"], "approved": d.get("approved"), "title": d["title"],
            "sections": [{"title": s["title"], "roles": s.get("roles", []), "text": s["text"][:420]} for s in d["sections"]]}


@app.post("/api/missions/{mid}/activate")
def activate(mid: str, only_if_active: bool = False):
    """Select = activate: the agent's context becomes this mission (one PATCH of the engine node)."""
    check_mid(mid)
    if not _busy.acquire(timeout=1):
        raise HTTPException(409, "publish in progress")
    try:
        if only_if_active and active() != mid:  # checked under the publish lock: a delayed republish never switches missions
            raise HTTPException(409, "%s is no longer the agent's active mission; not republished" % mid)
        if not missions.docs(mid):
            missions.load_demo_documents(mid)
        r = missions.publish(mid)
    except jeen.JeenError as e:
        raise HTTPException(502, str(e)[:200])
    finally:
        _busy.release()
    sys_event(mid, "Agent context switched to %s (package v%d, %d sections, %d ms)" % (
        missions.definition(mid)["name"], r["version"], r["sections"], r["ms"]))
    return r


@app.post("/api/missions/{mid}/publish")
def republish(mid: str, only_if_active: bool = False):
    """Republish. With only_if_active, refuses (409) when another mission became active meanwhile, so a delayed publish
    from one tab never switches the live agent away from a mission another operator just activated."""
    return activate(mid, only_if_active)


@app.post("/api/missions/{mid}/documents")
async def upload(mid: str, files: list[UploadFile] = File(...)):
    check_mid(mid)
    out, errors = [], []
    for f in files[:20]:
        data = await f.read()
        try:
            d = missions.add_document(mid, f.filename or "upload.md", data)
            out.append({"id": d["id"], "filename": d["filename"], "type": d["type_label"], "issues": d["issues"],
                        "title": d.get("title"), "version": d.get("version"), "sections": len(d["sections"]), "facts": key_facts(d)})
        except ValueError as e:
            errors.append({"filename": f.filename, "error": str(e)})
    return {"added": out, "errors": errors, "stale": active() == mid}


@app.delete("/api/missions/{mid}/documents/{doc_id}")
def delete_doc(mid: str, doc_id: str):
    check_mid(mid)
    if not missions.remove_document(mid, doc_id):
        raise HTTPException(404, "no document")
    return {"ok": True}


@app.post("/api/missions/{mid}/documents/demo")
def demo_docs(mid: str):
    check_mid(mid)
    return {"loaded": missions.load_demo_documents(mid)}


@app.post("/api/missions/{mid}/documents/clear")
def clear_docs(mid: str):
    check_mid(mid)
    missions.clear_documents(mid)
    return {"ok": True}


@app.post("/api/missions/{mid}/weather/refresh")
def refresh_weather(mid: str):
    check_mid(mid)
    return {"points": missions.weather_snapshot(mid)}


@app.post("/api/missions/{mid}/reset")
def reset(mid: str):
    """Clears this mission's command channel only (requests, decisions, call log)."""
    check_mid(mid)
    channel.reset(mid)
    for cid in [c for c, v in calls.items() if v.get("mission") == mid]:
        calls.pop(cid, None)
    chat_file(mid).unlink(missing_ok=True)
    sys_event(mid, "Mission channel reset")
    return {"ok": True}


# ---------- command chat (text, commander only, through the engine's command-chat agent) ----------
def chat_file(mid: str) -> Path:
    return missions.ws_dir(mid) / "chat.json"


def chat_log(mid: str) -> list:
    f = chat_file(mid)
    try:
        return json.loads(f.read_text()) if f.exists() else []
    except ValueError:
        return []


class ChatMsg(BaseModel):
    text: str = Field(min_length=1, max_length=800)


@app.get("/api/missions/{mid}/chat")
def chat_get(mid: str):
    check_mid(mid)
    return {"messages": chat_log(mid)}


@app.post("/api/missions/{mid}/chat")
def chat_post(mid: str, c: ChatMsg):
    check_mid(mid)
    if active() != mid:
        raise HTTPException(409, "Activate this mission first: the command chat works on the agent's active mission.")
    log = chat_log(mid)
    hist = [[x["role"], x["text"]] for x in log if x.get("role") in ("user", "assistant")][-10:]
    t0 = time.time()
    try:
        r = channel.console_command({"op": "chat", "text": c.text.strip(), "history": hist}, timeout=45)
    except jeen.JeenError as e:
        raise HTTPException(502, "Agent unreachable: %s" % str(e)[:160])
    now = time.strftime("%H:%M:%S")
    log += [{"role": "user", "text": c.text.strip(), "at": now},
            {"role": "assistant", "text": r.get("reply", ""), "at": time.strftime("%H:%M:%S"), "sent": r.get("sent", []),
             "ms": int((time.time() - t0) * 1000)}]
    chat_file(mid).write_text(json.dumps(log[-80:], indent=1))
    if r.get("records"):
        channel.refresh(mid)
    for x in r.get("sent", []):
        sys_event(mid, "Command message %s queued for %s" % (x["uid"], ", ".join(x["to"])))
    return {"messages": log[-80:]}


# ---------- live state ----------
@app.get("/api/missions/{mid}/state")
def mission_state(mid: str):
    check_mid(mid)
    s = channel.state(mid, calls)
    s["events"] = [e for e in events if e["mission"] in (mid, None)][-30:]
    s["calls"] = [{"id": k, **{x: v[x] for x in ("crewKey", "mode", "line", "startedAt")}} for k, v in calls.items() if v.get("mission") == mid]
    return s


@app.get("/api/stream")
async def stream(request: Request, mission: str):
    check_mid(mission)

    async def gen():
        last = ""
        yield "retry: 2000\n\n"
        while not await request.is_disconnected():
            try:
                s = await asyncio.to_thread(mission_state, mission)
                body = json.dumps(s, default=str)
                sig = json.dumps({k: s[k] for k in ("crew", "inbox", "log", "events", "calls", "channelError")}, default=str)
                if sig != last:
                    last = sig
                    yield f"event: state\ndata: {body}\n\n"
                else:
                    yield ": ping\n\n"
            except Exception as e:
                yield f"event: error\ndata: {json.dumps({'error': str(e)[:120]})}\n\n"
            await asyncio.sleep(2)
    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


# ---------- decisions ----------
class Decision(BaseModel):
    mission: str
    req: str = Field(pattern=r"^REQ-\d+$")
    action: str = Field(pattern=r"^(approve|reject|forward|answer)$")
    note: str = Field("", max_length=400)


@app.post("/api/decisions")
def decide(d: Decision):
    check_mid(d.mission)
    if active() != d.mission:
        raise HTTPException(409, "Activate this mission first: decisions go through the active mission's agent.")
    recs = channel.records(d.mission, 0)
    req = next((r for r in recs if r.get("kind") == "request" and r.get("id") == d.req), None)
    if not req:
        raise HTTPException(404, "unknown request")
    if any(r.get("kind") == "decision" and r.get("req") == d.req for r in recs):
        raise HTTPException(409, "already decided")
    if (req.get("type") == "question") != (d.action == "answer"):
        raise HTTPException(409, "questions take an answer; requests take approve / reject / forward")
    status = {"approve": "approved", "reject": "rejected", "forward": "in progress", "answer": "answered"}[d.action]
    note = d.note or (("Replacement approved." if req.get("replaces") else "") if d.action == "approve" else "")
    t0 = time.time()
    r = channel.console_command({"op": "decision", "req": d.req, "status": status, "note": note})
    channel.refresh(d.mission)
    sys_event(d.mission, "Decision on %s: %s (%.1f s)" % (d.req, status, time.time() - t0))
    return {"ok": r.get("ok"), "status": status, "ms": int((time.time() - t0) * 1000)}


class Accept(BaseModel):
    mission: str
    req: str = Field(pattern=r"^REQ-\d+$")


@app.post("/api/accept-eta")
def accept_eta(a: Accept):
    check_mid(a.mission)
    if active() != a.mission:
        raise HTTPException(409, "Activate this mission first.")
    r = channel.console_command({"op": "arrival_accept", "req": a.req})
    channel.refresh(a.mission)
    sys_event(a.mission, "Late arrival accepted on %s" % a.req)
    return r


# ---------- calls ----------
def has_voice() -> bool:
    return jeen.has_secret("JEEN_TALK_USER_TOKEN") and (ROOT / "data" / "talk.json").exists()


class CallReq(BaseModel):
    callId: Optional[str] = None
    mission: str
    crewKey: str = Field(max_length=20)
    mode: str = Field("briefing", pattern=r"^(briefing|callup)$")
    line: str = Field("operational", pattern=r"^(operational|civilian|unknown)$")


@app.post("/api/calls")
def open_call(c: CallReq):
    check_mid(c.mission)
    if active() != c.mission:
        raise HTTPException(409, "This mission is not the agent's active mission. Activate it first.")
    m = missions.definition(c.mission)
    p = next((x for x in m["roster"] if x["key"] == c.crewKey), None)
    if not p:
        raise HTTPException(404, "unknown crew")
    cid = c.callId or str(uuid.uuid4())
    if not re.match(r"^[0-9a-f-]{36}$", cid) or cid in calls:
        raise HTTPException(409, "bad call id")
    calls[cid] = {"mission": c.mission, "crewKey": c.crewKey, "mode": c.mode, "line": c.line, "startedAt": time.strftime("%H:%M:%S"),
                  "startedIso": datetime.now(timezone(timedelta(hours=2))).isoformat(timespec="seconds"),
                  "lastSeen": time.time(), "name": p["name"], "first": p["first"]}
    sys_event(c.mission, "%s call opened: %s, %s line (SIM caller ID)" % ("Call-up" if c.mode == "callup" else "Briefing", p["name"], c.line))
    return {"callId": cid}


@app.get("/api/calls/{cid}")
def call_info(cid: str):
    c = calls.get(cid)
    if not c:
        raise HTTPException(404, "no call")
    m = missions.definition(c["mission"])
    p = next(x for x in m["roster"] if x["key"] == c["crewKey"])
    return {"mission": {"code": m["code"], "name": m["name"]}, "member": {"name": p["name"], "role": p["role"], "flight": p.get("flight")},
            "mode": c["mode"], "line": c["line"], "voice": "livekit" if has_voice() else "none"}


@app.get("/api/calls/{cid}/trace")
def call_trace(cid: str):
    """Context card + Source Trace for the call window: identity steps and the answers of THIS call (labels only)."""
    c = calls.get(cid)
    if not c:
        raise HTTPException(404, "no call")
    t = channel.call_trace(c["mission"], c["crewKey"], c["startedIso"])
    line = t["line"] or c["line"]
    return {"line": line, "verified": t["verified"], "access": "full" if t["verified"] and line == "operational" else "logistics",
            "turns": t["turns"]}


@app.post("/api/calls/{cid}/token")
def call_token(cid: str):
    c = calls.get(cid)
    if not c:
        raise HTTPException(404, "no call")
    try:
        kind = channel.greeting_kind(c["mission"], c["crewKey"], c["mode"])
        talk.set_greeting(talk.greeting_text(c["first"], kind, c["line"], missions.definition(c["mission"]).get("greeting_org", "Mission Command")))
        return talk.voice_token()
    except Exception as e:
        raise HTTPException(502, str(e)[:160])


@app.post("/api/calls/{cid}/heartbeat")
def heartbeat(cid: str):
    c = calls.get(cid)
    if not c:
        raise HTTPException(404, "no call")
    c["lastSeen"] = time.time()
    return {"ok": True}


def _end(cid: str):
    c = calls.pop(cid, None)
    if c:
        sys_event(c["mission"], "Call ended: %s" % c["name"])


@app.delete("/api/calls/{cid}")
def end_call(cid: str):
    _end(cid)
    return {"ok": True}


@app.post("/api/calls/{cid}/bye")
def bye(cid: str):
    _end(cid)
    return {"ok": True}


def _expire():
    while True:
        time.sleep(5)
        for cid, c in list(calls.items()):
            if time.time() - c["lastSeen"] > 30:
                _end(cid)


threading.Thread(target=_expire, daemon=True).start()


@app.get("/api/health")
def health():
    fid = missions.flow_id()
    out = {"flow": fid, "active": active(), "voice": has_voice()}
    try:
        t0 = time.time()
        d = json.loads(jeen.run_flow(fid, "__diag__", "health-%d" % int(t0), {missions.ENGINE_NODE: {"crew_id": "x"}}, timeout=20))
        out.update(engine=d, engine_ms=int((time.time() - t0) * 1000))
    except Exception as e:
        out["engine_error"] = str(e)[:160]
    return out


# ---------- static UI ----------
DIST = ROOT / "web" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/call.html")
    def call_page():
        return FileResponse(DIST / "call.html")

    @app.get("/{path:path}")
    def spa(path: str):
        f = DIST / path
        if path and f.is_file() and DIST in f.resolve().parents:
            return FileResponse(f)
        return FileResponse(DIST / "index.html")
