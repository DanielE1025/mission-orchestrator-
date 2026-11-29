"""Command chat: the commander's text agent at the console, and delivery of its messages on crew voice calls."""
import json

import pytest

from engine import engine

KEY = "offline-console-key"
DANIEL = "Daniel::Raven::operational"
MAYA = "Maya::Comet::operational"


@pytest.fixture
def package(make_package):
    return make_package("m1")


def chat(package, deps, text, records=(), reply="Copy."):
    deps.llm.side_effect = None
    deps.llm.return_value = reply
    t = engine.handle_turn(json.dumps({"op": "chat", "text": text, "history": []}), "CONSOLE::" + KEY, "console", package, list(records), [], deps)
    return json.loads(t.reply), t.records


def call(package, deps, text, crew_id, records, call_id="c1"):
    return engine.handle_turn(text, crew_id, call_id, package, list(records), [], deps)


def test_chat_needs_the_console_key(package, deps):
    t = engine.handle_turn(json.dumps({"op": "chat", "text": "hi"}), "CONSOLE::wrong", "console", package, [], [], deps)
    assert t.reply == "Not authorized." and not t.records


def test_message_to_one_person_is_queued_and_delivered_on_their_next_call(package, deps):
    out, recs = chat(package, deps, "Tell Maya the takeoff moved to 18:45.",
                     reply="Message queued for Capt. Maya Brooks.\nMESSAGE | N-241 | Takeoff has moved to 18:45.")
    assert out["sent"] == [{"uid": "MSG-1", "to": ["Capt. Maya Brooks"], "text": "Takeoff has moved to 18:45."}]
    assert recs[0]["kind"] == "message" and recs[0]["to"] == ["N-241"]
    assert "MSG-1 queued for Capt. Maya Brooks" in out["reply"]
    # Daniel does not get it
    d = call(package, deps, "This is Raven.", DANIEL, recs, "cd")
    assert "Message from Mission Command" not in d.reply
    # Maya hears it once, at the start of her call
    m = call(package, deps, "This is Comet.", MAYA, recs, "cm")
    assert "Message from Mission Command: Takeoff has moved to 18:45." in m.reply
    assert "MSG-1" in m.records[-1]["delivered"]
    assert engine.messages_for(package, recs + m.records, "N-241") == []


def test_message_to_all_reaches_active_crew_not_commander_or_standby(package, deps):
    out, recs = chat(package, deps, "Tell everyone the briefing room changed to room 4.",
                     reply="Sent to all crew.\nMESSAGE | ALL | The briefing room has changed to room 4.")
    rec = recs[0]
    assert rec["to"] == "all"
    assert set(engine.message_recipients(package, recs, rec)) == {"P-241", "N-241", "P-255", "N-255"}


def test_personal_line_hears_only_that_a_message_waits(package, deps):
    out, recs = chat(package, deps, "Tell Maya the takeoff moved.", reply="MESSAGE | Maya | Takeoff has moved to 18:45.")
    m = call(package, deps, "This is Comet.", "Maya::Comet::civilian", recs, "cm")
    assert "18:45" not in m.reply and "message from Mission Command waiting" in m.reply
    assert engine.messages_for(package, recs + m.records, "N-241")  # still undelivered


def test_unknown_recipient_or_callsign_is_not_sent(package, deps):
    out, recs = chat(package, deps, "Tell Bob hi", reply="MESSAGE | Bob | Hello.")
    assert not recs and "could not match Bob" in out["reply"]
    out, recs = chat(package, deps, "Tell Maya", reply="MESSAGE | N-241 | Your callsign Comet is changed.")
    assert not recs and "callsign" in out["reply"]


def test_claimed_send_without_a_machine_line_is_corrected(package, deps):
    out, recs = chat(package, deps, "Tell Maya the takeoff moved.", reply="Done, I sent it to Maya.")
    assert not recs and out["reply"].startswith("Nothing was sent")


def test_question_is_answered_from_the_prompt_context(package, deps):
    out, recs = chat(package, deps, "Who has not called yet?", reply="Nobody has called yet.")
    prompt = deps.llm.call_args.args[0][0]["content"]
    assert "key N-241 (active crew): Capt. Maya Brooks" in prompt and "Comet" not in prompt  # personnel without callsigns
    assert out["reply"] == "Nobody has called yet." and not recs


def test_chat_decision_on_a_pending_request(package, deps):
    req = {"kind": "request", "id": "REQ-1", "crew": "N-241", "type": "request", "category": "personnel", "content": "sick", "at": "x"}
    out, recs = chat(package, deps, "Approve REQ-1", [req], reply="Approved.\nDECISION | REQ-1 | approved | Get well.")
    assert any(r["kind"] == "decision" and r["req"] == "REQ-1" for r in recs)


def test_clarifying_question_is_not_overridden(package, deps):
    out, recs = chat(package, deps, "Tell Maya the takeoff moved.",
                     reply="Capt. Brooks was replaced by Capt. Adler. Should the message go to Capt. Adler, who will receive it at her next call?")
    assert out["reply"].startswith("Capt. Brooks was replaced") and not recs


def test_all_skips_replaced_crew_and_includes_their_replacement(package, deps):
    recs = [{"kind": "callup", "uid": "CU-1", "req": "REQ-1", "standby": "SN-1", "replaces": "N-241"},
            {"kind": "arrival", "uid": "ARR-1", "req": "REQ-1", "standby": "SN-1", "replaces": "N-241", "status": "on time", "eta": "17:05"}]
    msg = {"kind": "message", "uid": "MSG-1", "to": "all", "text": "x"}
    assert set(engine.message_recipients(package, recs, msg)) == {"P-241", "SN-1", "P-255", "N-255"}
