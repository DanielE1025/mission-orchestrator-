import json
import shutil
import urllib.request
from datetime import datetime, timezone
from unittest.mock import Mock

import pytest

from backend import jeen, missions
from engine import engine


def unexpected_call(*args, **kwargs):
    pytest.fail("Unexpected external call in an offline test")


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    # Jeen uses curl. The deployed engine uses urllib, including for LLM Core.
    monkeypatch.setattr(jeen, "request", unexpected_call)
    monkeypatch.setattr(jeen, "_curl", unexpected_call)
    monkeypatch.setattr(urllib.request, "urlopen", unexpected_call)
    monkeypatch.setattr(missions, "osm_snapshot", unexpected_call)
    monkeypatch.setattr(jeen, "secret", lambda name: "offline-credential")
    monkeypatch.setattr(jeen, "has_secret", lambda name: False)
    monkeypatch.setattr(engine, "_CACHE", {})
    monkeypatch.setenv("M03_TODAY", missions.TODAY)


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    data = tmp_path / "data"
    data.mkdir()
    monkeypatch.setattr(missions, "DATA", data)
    monkeypatch.setattr(missions, "WS", data / "workspaces")
    (data / "console.key").write_text("offline-console-key\n")
    (data / "flow.json").write_text(json.dumps({"flow_id": "offline-flow"}))
    (data / "published.json").write_text(json.dumps({"active": "m1", "versions": {"m1": 1}}))
    return data


@pytest.fixture
def make_package(workspace):
    def build(mid):
        missions.load_demo_documents(mid)
        return missions.build_package(mid, version=1)

    return build


def fake_weather(url):
    if url.startswith("https://api.open-meteo.com/"):
        return {"current": {"time": "2026-11-23T17:00", "weather_code": 0,
                            "temperature_2m": 20, "wind_speed_10m": 8, "wind_direction_10m": 90}}
    if url.startswith("https://aviationweather.gov/api/data/metar?"):
        return [{"reportTime": "2026-11-23T15:00:00Z", "wdir": 90, "wspd": 8, "temp": 20}]
    unexpected_call()


@pytest.fixture
def deps():
    return engine.Deps(
        llm=Mock(side_effect=unexpected_call),
        get=Mock(side_effect=fake_weather),
        now=lambda: datetime(2026, 11, 23, 15, tzinfo=timezone.utc),
    )


@pytest.fixture
def client(workspace, monkeypatch):
    from fastapi.testclient import TestClient

    from backend import app, channel, talk

    missions.load_demo_documents("m1")
    shutil.copyfile(missions.MDIR / "m1" / "osm-seed.json", missions.ws_dir("m1") / "osm.json")
    monkeypatch.setattr(app, "OK_HOSTS", {"127.0.0.1:4310", "localhost:4310"})
    monkeypatch.setattr(app, "calls", {})
    monkeypatch.setattr(app, "events", [])
    monkeypatch.setattr(channel, "_cache", {})
    monkeypatch.setattr(talk, "ROOT", workspace.parent)
    monkeypatch.setattr(talk, "_last_greeting", {"text": ""})
    (workspace / "talk.json").write_text(json.dumps({"agent_id": "offline-agent"}))

    with TestClient(app.app, base_url="http://127.0.0.1:4310") as test_client:
        yield test_client
