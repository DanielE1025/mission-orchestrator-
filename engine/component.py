"""Langflow wrapper for engine.py. deploy_flow.py concatenates engine.py + the part below the marker into the single
code string of the "Mission 03 Engine" component. Locally this file is only imported by nothing (it needs lfx)."""
# --- wrapper starts ---
import asyncio as _asyncio
import os as _os

from lfx.custom.custom_component.component import Component
from lfx.io import IntInput, MessageTextInput, MultilineInput, Output, SecretStrInput, StrInput
from lfx.memory import aget_messages, astore_message
from lfx.schema.message import Message

_LLM_CORE = _os.getenv("GV_JEEN_BASE_URL") or "https://llm-core.prod.jeenai.app"


def _jeen_llm(token, model, fallback):
    def call(msgs):
        last = None
        for mdl in [model] + ([fallback] if fallback and fallback != model else []):
            body = {"model": mdl, "stream": False, "maxOutputTokens": 450, "temperature": 0.2,
                    "messages": [{"type": "message", "role": m["role"], "content": [{"type": "text", "text": m["content"]}]} for m in msgs],
                    "context": {"dimensions": {"workflowName": "Mission 03 Final"}}}
            req = urllib.request.Request(_LLM_CORE.rstrip("/") + "/api/v1/completions", data=json.dumps(body).encode(), method="POST",
                                         headers={"Authorization": "Bearer " + token.replace("Bearer ", "").strip(), "Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=25) as r:
                    d = json.loads(r.read())
                txt = d.get("outputText") or "".join(
                    b.get("text", "") for o in d.get("output", []) if isinstance(o, dict) for b in (o.get("content") or []) if isinstance(b, dict))
                if txt:
                    return txt
                last = RuntimeError("empty completion")
            except Exception as e:  # try the fallback model once
                last = e
        raise last
    return call


class MissionEngine(Component):
    display_name = "Mission 03 Engine"
    description = "Mission briefing engine (Python): identity, mission context, live data, Jeen LLM Core, command channel."
    icon = "radar"
    name = "MissionEngine"

    inputs = [
        MessageTextInput(name="transcript", display_name="Transcript", info="Caller's words (from Chat Input)."),
        StrInput(name="crew_id", display_name="Crew id", info="<First>::<callsign>::<line>, set per call by the Jeen Talk tool.", advanced=False),
        SecretStrInput(name="access_token", display_name="Jeen JWT", info="User JWT for Jeen LLM Core (tool tweak).", required=False),
        StrInput(name="model", display_name="Model", value="claude-4.6-sonnet"),
        StrInput(name="fallback_model", display_name="Fallback model", value="gpt-5.6-luna", advanced=True),
        IntInput(name="history_turns", display_name="History messages", value=8, advanced=True),
        MultilineInput(name="package_json", display_name="Active mission package", value="{}", advanced=True,
                       info="Written by the console on publish / mission switch. One mission at a time."),
    ]
    outputs = [Output(display_name="Reply", name="reply", method="reply")]

    def _scope(self):
        import uuid as _uuid
        fid = self.graph.flow_id
        try:
            fid = _uuid.UUID(str(fid))
        except Exception:
            pass
        uid = None
        try:
            from lfx.memory.flow_context import resolve_message_owner_id
            uid = resolve_message_owner_id(self.graph)
        except Exception:
            pass
        return fid, uid

    async def _texts(self, session_id, limit=None):
        fid, uid = self._scope()
        msgs = await aget_messages(session_id=session_id, flow_id=fid, user_id=uid, limit=limit or 5000, order="DESC" if limit else "ASC")
        msgs = list(reversed(msgs)) if limit else list(msgs)
        return msgs

    async def reply(self) -> Message:
        t0 = time.time()
        pkg_err = ""
        try:
            pkg = json.loads(self.package_json or "{}", strict=False)
        except ValueError as e:
            pkg, pkg_err = {}, str(e)[:120]
        transcript = self.transcript.text if hasattr(self.transcript, "text") else str(self.transcript or "")
        if transcript.strip() == "__diag__":  # health check: package and engine versions only, no content
            return Message(text=json.dumps({"engine": ENGINE_VERSION, "package_ok": bool(pkg) and not pkg_err,
                                            "version": pkg.get("version"), "err": "package_parse_error" if pkg_err else ""}))
        call_id = str(getattr(self.graph, "session_id", "") or "call")
        bus = pkg.get("bus") or "m03f-none-bus"
        try:
            bus_msgs = await self._texts(bus)
            records = parse_records([m.text for m in bus_msgs])
        except Exception:
            records = []
        history = []
        try:
            hist = await self._texts(call_id, limit=max(2, int(self.history_turns or 8)) + 1)
            for m in hist:
                role = "user" if (m.sender or "").lower() == "user" else "assistant"
                history.append((role, m.text or ""))
            if history and history[-1][0] == "user" and history[-1][1].strip() == transcript.strip():
                history = history[:-1]  # Chat Input already stored the current utterance
        except Exception:
            history = []
        deps = Deps(llm=_jeen_llm(self.access_token or "", self.model or "claude-4.6-sonnet", self.fallback_model))
        turn = await _asyncio.to_thread(handle_turn, transcript, self.crew_id or "", call_id, pkg, records, history, deps)
        fid, uid = self._scope()
        for r in turn.records:
            try:
                await astore_message(Message(text=record_text(r), sender="Machine", sender_name=r.get("crew") or "console",
                                             session_id=bus, flow_id=str(fid)), flow_id=fid, user_id=uid)
            except Exception as e:  # never break the voice call because of a channel write
                turn.meta["store_error"] = str(e)[:120]
        turn.meta["total_ms"] = int((time.time() - t0) * 1000)
        self.status = json.dumps(turn.meta)[:900]
        return Message(text=turn.reply)
