import re
from unittest.mock import Mock

import pytest

from backend import jeen, missions


CONSOLE_HEADERS = {"X-M03-Console": "1"}


@pytest.fixture
def publish(monkeypatch):
    fake = Mock(return_value={"mission": "m1", "version": 2, "sections": 10, "ms": 0})
    monkeypatch.setattr(missions, "publish", fake)
    return fake


def json_keys(value):
    if isinstance(value, dict):
        for key, child in value.items():
            yield key
            yield from json_keys(child)
    elif isinstance(value, list):
        for child in value:
            yield from json_keys(child)


def test_lists_four_missions(client):
    response = client.get("/api/missions")

    assert response.status_code == 200
    payload = response.json()
    assert [mission["id"] for mission in payload["missions"]] == ["m1", "m2", "m3", "m4"]
    assert payload["active"] == "m1"


def test_mission_detail_never_exposes_callsign_keys(client):
    response = client.get("/api/missions/m1")

    assert response.status_code == 200
    payload = response.json()
    assert payload["id"] == "m1"
    assert payload["roster"]
    assert payload["documents"]
    assert "callsign" not in set(json_keys(payload))


@pytest.mark.parametrize("method, path", [
    ("POST", "/api/missions/m1/activate"),
    ("DELETE", "/api/missions/m1/documents/offline-doc"),
])
def test_write_requires_console_header(client, publish, method, path):
    response = client.request(method, path)

    assert response.status_code == 403
    assert response.json() == {"error": "missing console header"}
    publish.assert_not_called()


def test_activate_with_console_header_uses_offline_publish(client, workspace, publish):
    state_file = workspace / "published.json"
    original = state_file.read_bytes()

    response = client.post("/api/missions/m1/activate", headers=CONSOLE_HEADERS)

    assert response.status_code == 200
    assert response.json()["mission"] == "m1"
    assert response.json()["version"] == 2
    publish.assert_called_once_with("m1")
    assert state_file.read_bytes() == original


def test_rejects_bad_host(client):
    response = client.get("/api/missions", headers={"Host": "untrusted.example:4310"})

    assert response.status_code == 403
    assert response.json() == {"error": "forbidden host"}


def test_unknown_mission_returns_404_for_reads_and_writes(client, publish):
    read = client.get("/api/missions/missing")
    write = client.post("/api/missions/missing/activate", headers=CONSOLE_HEADERS)

    for response in (read, write):
        assert response.status_code == 404
        assert response.json() == {"detail": "unknown mission"}
    publish.assert_not_called()


def test_call_token_uses_fake_langflow_and_talk_responses(client, monkeypatch):
    token = {"token": "offline-token", "ws_url": "wss://offline.invalid", "room_name": "offline-room"}
    responses = {
        ("GET", jeen.LANGFLOW + "/api/v1/monitor/messages?flow_id=offline-flow&session_id=m03f-m1-bus"): [],
        ("GET", jeen.TALK + "/agents/offline-agent"): {"name": "Offline agent", "instructions": "Test instructions"},
        ("PUT", jeen.TALK + "/agents/offline-agent"): None,
        ("POST", jeen.TALK + "/livekit/token"): token,
    }
    transport = Mock(side_effect=lambda method, url, **kwargs: responses[method, url])
    monkeypatch.setattr(jeen, "request", transport)

    opened = client.post("/api/calls", headers=CONSOLE_HEADERS, json={"mission": "m1", "crewKey": "P-241"})
    assert opened.status_code == 200
    call_id = opened.json()["callId"]
    response = client.post(f"/api/calls/{call_id}/token", headers=CONSOLE_HEADERS)

    assert response.status_code == 200
    assert response.json() == token
    assert [call.args for call in transport.call_args_list] == list(responses)
    greeting = transport.call_args_list[2].kwargs["body"]["agent_metadata"]["greeting_message"]
    assert greeting.startswith("Daniel, this is Mission Command.")


@pytest.mark.parametrize("mid", ["m1", "m2", "m3"])
def test_mission_detail_never_exposes_callsign_values(client, mid):
    import shutil
    missions.load_demo_documents(mid)
    shutil.copyfile(missions.MDIR / mid / "osm-seed.json", missions.ws_dir(mid) / "osm.json")
    callsigns = {p["callsign"].lower() for p in missions.definition(mid)["roster"]}
    response = client.get(f"/api/missions/{mid}")
    assert response.status_code == 200
    body = response.text.lower()
    leaked = sorted(c for c in callsigns if re.search(r"\b%s\b" % re.escape(c), body))
    assert leaked == []


def test_call_trace_is_bound_to_one_engine_call_and_never_returns_text(client, monkeypatch):
    from backend import channel
    import json as _json
    recs = [
        {"kind": "turn", "crew": "P-241", "call": "c-old", "path": "llm", "a": "old", "at": "2026-11-26T09:00:01+02:00", "src": []},
        {"kind": "turn", "crew": "N-241", "call": "c-x", "path": "llm", "a": "other crew", "at": "2026-11-26T23:59:58+02:00", "src": []},
        {"kind": "turn", "crew": "P-241", "call": "c-new", "line": "civilian", "path": "open_logistics", "q": "Raven", "a": "x",
         "at": "2026-11-26T23:59:50+02:00", "src": [{"kind": "synthetic", "label": "Crew roster"}]},
        {"kind": "turn", "crew": "P-241", "call": "c-new", "line": "civilian", "path": "llm", "a": "Report at 17:00.", "topic": None,
         "at": "2026-11-26T23:59:59+02:00", "src": []},
        {"kind": "turn", "crew": "P-241", "call": "c-parallel", "line": "operational", "path": "llm", "a": "secret", "at": "2026-11-26T23:59:59+02:00",
         "src": [{"kind": "doc", "label": "Mission order v1"}]},
    ]
    monkeypatch.setattr(channel, "records", lambda mid, max_age=3.0: recs)
    opened = client.post("/api/calls", headers=CONSOLE_HEADERS, json={"mission": "m1", "crewKey": "P-241", "line": "civilian"})
    cid = opened.json()["callId"]
    from backend import app as app_mod
    app_mod.calls[cid]["startedIso"] = "2026-11-26T12:00:00+02:00"
    body = client.get(f"/api/calls/{cid}/trace").json()
    assert [t["path"] for t in body["turns"]] == ["open_logistics", "llm"]  # only the first engine call after the console call opened
    assert body["verified"] is True and body["access"] == "logistics" and body["line"] == "civilian"
    dumped = _json.dumps(body)
    assert "Raven" not in dumped and "secret" not in dumped and '"a"' not in dumped


def test_state_log_never_contains_the_identifying_utterance(client, monkeypatch):
    from backend import channel
    recs = [{"kind": "turn", "crew": "P-241", "call": "c1", "path": "open", "q": "This is Raven.", "a": "Daniel, identity confirmed.",
             "at": "2026-11-26T10:00:00+02:00", "src": []}]
    monkeypatch.setattr(channel, "records", lambda mid, max_age=3.0: recs)
    s = client.get("/api/missions/m1/state").json()
    assert "Raven" not in str(s) and s["log"][0]["q"] == "(identity verified)"


def test_mission_summary_lists_agent_and_labelled_sources(client):
    m = client.get("/api/missions").json()["missions"][0]
    assert m["agent"]["name"] and m["crewCount"] >= 1
    assert {s["kind"] for s in m["sources"]} <= {"live", "snapshot", "internal", "synthetic", "doc"}
