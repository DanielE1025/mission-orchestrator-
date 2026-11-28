"""Thin clients for the Jeen services the console uses.

- Langflow (flow deploy, flow run, command-channel messages)   x-api-key
- Jeen LLM Core (completions, only for local engine runs)       user JWT
- Jeen Talk (agent greeting, LiveKit voice token)                Talk user token

Secrets come from the .env file named by M03_ENV (default: the v2 project's .env). Values are never logged.
Every write goes through `guard()` so only the resources this project owns can be changed.
"""
from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
LANGFLOW = "https://langflow.prod.jeenai.app"
LLM_CORE = "https://llm-core.prod.jeenai.app"
TALK = "https://api.talk.jeenai.app/api/v1"
TALK_ORG = "49e62455-65ad-442f-9a39-7cbf737d7b26"

# Resources that must never be written by this project (the v1/v2 demo and the originals stay intact as fallback).
PROTECTED = {
    "8d7e5c01",  # original flow 03 (prefix)
    "982efe25-9dae-4c35-aa41-40aef042d6c0",  # v2 copy flow (fallback demo)
    "6cac973a",  # original Agent 03 (prefix)
    "69bd87e5-c1f0-4cfc-9dd9-33bebd722f25",  # v2 copy agent (fallback demo)
    "bfd0ba07-2d4e-4964-a501-33c86b40d3ae",  # v2 tool
    "mbc-command-bus", "mbc-console-bus",
}


class JeenError(RuntimeError):
    pass


def _env_path() -> Path:
    return Path(os.environ.get("M03_ENV") or ROOT.parent / "mbc-console-grok" / ".env")


_ENV: Optional[dict] = None


def env() -> dict:
    global _ENV
    if _ENV is None:
        vals: dict = {}
        p = _env_path()
        if p.exists():
            for line in p.read_text().splitlines():
                line = line.strip()
                if "=" in line and not line.startswith("#"):
                    k, v = line.split("=", 1)
                    vals[k.strip()] = v.strip().strip('"').strip("'")
        _ENV = vals
    return _ENV


def secret(name: str) -> str:
    v = os.environ.get(name) or env().get(name)
    if not v:
        raise JeenError(f"missing secret {name} (name only)")
    return v


def has_secret(name: str) -> bool:
    return bool(os.environ.get(name) or env().get(name))


def guard(url: str, method: str) -> None:
    if method.upper() in ("GET", "HEAD"):
        return
    for p in PROTECTED:
        if p in url:
            raise JeenError(f"blocked write to a protected resource ({method} {url.split('?')[0][-60:]})")


def _curl(method: str, url: str, headers: dict, data: Optional[bytes], timeout: float) -> Tuple[int, bytes]:
    """One HTTP call through curl. Headers (with secrets) go through a 0600 temp file, never through argv."""
    import subprocess
    import tempfile
    with tempfile.NamedTemporaryFile("w", delete=False) as hf:
        os.chmod(hf.name, 0o600)
        for k, v in headers.items():
            hf.write(f"{k}: {v}\n")
    args = ["curl", "-sS", "-X", method, "-m", str(int(timeout)), "-H", "@" + hf.name, "-o", "-", "-w", "\n%{http_code}", url]
    try:
        if data is not None:
            args[1:1] = ["--data-binary", "@-"]
        r = subprocess.run(args, input=data, capture_output=True, timeout=timeout + 5)
    finally:
        os.unlink(hf.name)
    if r.returncode != 0:
        raise OSError(f"curl exit {r.returncode}: {r.stderr.decode('utf-8', 'replace')[:120]}")
    body, _, code = r.stdout.rpartition(b"\n")
    return int(code or 0), body


def request(method: str, url: str, *, headers: dict, body: Any = None, timeout: float = 30, retries: int = 2,
            raw: bool = False) -> Any:
    """HTTP with small retries for transport errors. Uses curl (robust behind proxies, HTTP/2, modern TLS)."""
    guard(url, method)
    data = None
    h = {"User-Agent": "curl/8.7.1", "Accept": "application/json", **headers}
    if body is not None:
        data = body if isinstance(body, (bytes, bytearray)) else json.dumps(body).encode()
        h.setdefault("Content-Type", "application/json")
    last: Exception = JeenError("no attempt")
    for attempt in range(retries + 1):
        try:
            code, payload = _curl(method, url, h, data, timeout)
        except Exception as e:
            last = e
            if method.upper() not in ("GET", "HEAD") and "timed out" in str(e):
                break  # don't repeat a slow write
            time.sleep(0.3)
            continue
        if code >= 500 and attempt < retries:
            last = JeenError(f"HTTP {code}")
            time.sleep(0.5)
            continue
        if code >= 400 or code == 0:
            raise JeenError(f"HTTP {code} {method} {url.split('?')[0][-70:]}: {payload[:300].decode('utf-8', 'replace')}")
        if raw:
            return payload
        return json.loads(payload) if payload.strip() else None
    raise JeenError(f"{method} {url.split('?')[0][-70:]} failed: {type(last).__name__}: {str(last)[:120]}")


# ---------- Langflow ----------
def lf(method: str, path: str, body: Any = None, timeout: float = 30) -> Any:
    return request(method, LANGFLOW + path, headers={"x-api-key": secret("JEEN_API_KEY")}, body=body, timeout=timeout)


def run_flow(flow_id: str, text: str, session_id: str, tweaks: dict, timeout: float = 60) -> str:
    body = {"input_value": text, "input_type": "chat", "output_type": "chat", "session_id": session_id, "tweaks": tweaks}
    d = lf("POST", f"/api/v1/run/{flow_id}?stream=false", body, timeout=timeout)
    try:
        return d["outputs"][0]["outputs"][0]["results"]["message"]["text"]
    except Exception:
        raise JeenError("flow returned no message")


def messages(flow_id: str, session_id: str) -> list:
    d = lf("GET", f"/api/v1/monitor/messages?flow_id={flow_id}&session_id={session_id}")
    msgs = d if isinstance(d, list) else (d or {}).get("messages", [])
    return [m for m in msgs if m.get("session_id") == session_id]


def delete_session(session_id: str) -> None:
    try:
        lf("DELETE", f"/api/v1/monitor/messages/session/{session_id}")
    except JeenError as e:
        if "404" not in str(e):
            raise


# ---------- LLM Core (local engine runs) ----------
def completion(model: str, messages_: list, max_tokens: int = 400, temperature: float = 0.2, timeout: float = 40) -> str:
    wire = [{"type": "message", "role": m["role"], "content": [{"type": "text", "text": m["content"]}]} for m in messages_]
    d = request("POST", LLM_CORE + "/api/v1/completions",
                headers={"Authorization": "Bearer " + secret("JEEN_JWT")},
                body={"model": model, "messages": wire, "stream": False, "maxOutputTokens": max_tokens,
                      "temperature": temperature}, timeout=timeout, retries=1)
    return d.get("outputText") or ""


# ---------- Jeen Talk ----------
def talk(method: str, path: str, body: Any = None, timeout: float = 20) -> Any:
    return request(method, TALK + path, headers={"Authorization": "Bearer " + secret("JEEN_TALK_USER_TOKEN"),
                                                 "X-Organization-Id": TALK_ORG}, body=body, timeout=timeout)
