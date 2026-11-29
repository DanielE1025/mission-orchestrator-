"""Regressions found in the 2026-11 demo runs (offline, no network)."""
import json

import pytest

from engine import engine
from test_engine import NORA, standby_callup, turn


@pytest.fixture
def package(make_package):
    return make_package("m1")


@pytest.mark.parametrize("raw, clean", [
    ("{Daniel::Raven::operational}", "Daniel::Raven::operational"),
    ('"{Yes}"', "Yes"),
    ("{ Start briefing }", "Start briefing"),
    ("Daniel::Raven::operational", "Daniel::Raven::operational"),
    ("", ""),
])
def test_unbrace_strips_talk_wrapping(raw, clean):
    assert engine.unbrace(raw) == clean


def test_parse_crew_id_accepts_talk_braces():
    assert engine.parse_crew_id("{Daniel::Raven::operational}") == engine.parse_crew_id("Daniel::Raven::operational")


def test_console_json_survives_unbrace_with_braced_crew_id(package, workspace, deps):
    """unbrace() would eat the JSON object's own braces: the CONSOLE branch must parse the raw transcript."""
    key = (workspace / "console.key").read_text().strip()
    body = json.dumps({"op": "decision", "req": "REQ-1", "status": "approved", "note": ""})
    result = turn(package, deps, body, "{CONSOLE::%s}" % key, [{"kind": "request", "id": "REQ-1", "crew": "P-241"}])
    assert result.meta["path"] == "console"
    assert json.loads(result.reply)["ok"] is True
    deps.llm.assert_not_called()


def test_callup_opener_reads_as_clean_sentences(package, deps):
    callup = dict(standby_callup(), note="Replaces Capt. Maya Brooks on aircraft 241.")
    result = turn(package, deps, "{Start briefing}", NORA, [callup])
    assert result.meta["path"] == "callup_open"
    assert ".." not in result.reply
    assert ", Replaces" not in result.reply
    assert "Silver Dawn. You replace Capt. Maya Brooks on aircraft 241. You need to be at the base by" in result.reply


@pytest.mark.parametrize("words", ["Yes.", "Yes, correct.", "Start briefing", "No, this is a different phone."])
def test_identity_needs_the_callsign_in_the_callers_own_words(package, deps, words):
    """2026-11-26: the Talk relay copied an example callsign the caller never said. The engine must not confirm."""
    result = engine.handle_turn(words, "{Daniel::Raven::operational}", "call-x", package, [], [], deps)
    assert result.meta["path"] == "id_ask"
    assert result.reply == "Thank you. Say your callsign."
    assert result.records == []
    deps.llm.assert_not_called()


@pytest.mark.parametrize("words", ["Raven.", "{Raven}", "This is Raven", "Ra-ven", "raven, over"])
def test_identity_accepts_spoken_callsign(package, deps, words):
    result = engine.handle_turn(words, "Daniel::Raven::operational", "call-y", package, [], [], deps)
    assert "identity confirmed" in result.reply


def test_identity_locks_after_three_failures(package, deps):
    history = [("assistant", "I could not verify that callsign. Please say your callsign again.")] * 2
    result = engine.handle_turn("Falcon.", "Daniel::Falcon::operational", "call-z", package, [], history, deps)
    assert result.meta["path"] == "id_locked"


def test_spoken_callsign_does_not_match_inside_other_words():
    assert not engine.callsign_spoken("I like spikes", "Pike")
    assert engine.callsign_spoken("Pike here", "Pike")


@pytest.mark.parametrize("crew_id", ["Daniel::::operational", "{Daniel::}", "Daniel::<callsign>::operational"])
def test_line_confirmation_without_callsign_asks_for_it(package, deps, crew_id):
    """2026-11-26 take 3: the relay called the tool on "Yes" with an empty callsign and the caller heard 'could not verify'."""
    result = engine.handle_turn("Yes, that's my operational phone.", crew_id, "call-q", package, [], [], deps)
    assert result.reply == "Thank you. Say your callsign."
