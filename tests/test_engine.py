import hashlib
import json
import re

import pytest

from backend import missions
from engine import engine


DANIEL = "Daniel::Raven::operational"
NORA = "Nora::Willow::operational"
EXPECTED_TOPICS = ["mission briefing", "weather", "mission issues", "communications", "safety and emergency"]
RESTRICTED_DETAIL = "PRIVATE-DETAIL-CANARY"
NUMERIC_WEATHER = re.compile(r"\b\d+(?:\.\d+)?\s*(?:knots?\b|°|degrees?\b)", re.I)


@pytest.fixture
def package(make_package):
    return make_package("m1")


OPENERS = {"Hello", "Start briefing", "{Start briefing}"}


def turn(package, deps, transcript, crew_id=DANIEL, records=()):
    # Real protocol: the identifying turn is the caller's own words and must contain the callsign.
    if transcript in OPENERS and not crew_id.startswith("CONSOLE::"):
        transcript = "This is %s." % engine.parse_crew_id(crew_id)[1]
    return engine.handle_turn(transcript, crew_id, "offline-call", package, list(records), [], deps)


@pytest.mark.parametrize("crew_id", [DANIEL, "{Daniel::Raven::operational}"])
def test_identity_confirms_active_crew(package, deps, crew_id):
    result = turn(package, deps, "Hello", crew_id)

    assert result.reply.startswith("Daniel, identity confirmed.")
    assert result.meta["path"] == "open"
    assert result.records[0]["crew"] == "P-241"
    assert result.records[0]["line"] == "operational"
    deps.llm.assert_not_called()


@pytest.mark.parametrize(
    "crew_id, reply_text, path, reason",
    [
        ("Daniel::Zephyr::operational", "could not verify", "id_fail", "unknown_callsign"),
        ("Leah::Falcon::operational", "not assigned to the active mission", "other_mission", None),
        ("Maya::Raven::operational", "could not verify", "id_fail", "name_mismatch"),
    ],
    ids=["wrong-callsign", "other-mission", "name-mismatch"],
)
def test_identity_rejects_unverified_crew(package, deps, crew_id, reply_text, path, reason):
    result = turn(package, deps, "Hello", crew_id)

    assert reply_text in result.reply
    assert result.meta["path"] == path
    assert result.meta.get("why") == reason
    assert result.records == []
    deps.llm.assert_not_called()


@pytest.mark.parametrize("line", ["civilian", "unknown"])
def test_restricted_crew_gets_logistics_and_no_document_sections(package, deps, line):
    crew_id = f"Daniel::Raven::{line}"
    opened = turn(package, deps, "Hello", crew_id)

    assert opened.meta["path"] == "open_logistics"
    assert "identity confirmed" in opened.reply
    assert "logistics only" in opened.reply
    assert package["mission"]["report_time"] in opened.reply
    assert package["mission"]["report_place"] in opened.reply
    assert package["mission"]["summary"] not in opened.reply
    deps.llm.assert_not_called()

    refusal = "I cannot discuss mission details on this line. Call back from your operational phone."
    deps.llm.side_effect = None
    deps.llm.return_value = refusal
    follow_up = turn(package, deps, "Brief me on the route and weather", crew_id, opened.records)

    deps.llm.assert_called_once()
    prompt = deps.llm.call_args.args[0][0]["content"]
    assert "Access: logistics only." in prompt
    assert package["logistics"] in prompt
    assert package["sections"]
    assert all(section["text"] not in prompt for section in package["sections"] if section["text"])
    assert follow_up.reply == refusal
    deps.get.assert_not_called()



def test_restricted_follow_up_keeps_mission_summary_out_of_prompt(package, deps):
    package["mission"]["summary"] = RESTRICTED_DETAIL
    crew_id = "Daniel::Raven::civilian"
    opened = turn(package, deps, "Hello", crew_id)
    deps.llm.side_effect = None
    deps.llm.return_value = "I cannot discuss mission details on this line."

    turn(package, deps, "What is my mission assignment?", crew_id, opened.records)

    prompt = deps.llm.call_args.args[0][0]["content"]
    assert RESTRICTED_DETAIL not in prompt


def standby_callup():
    return {"kind": "callup", "req": "REQ-1", "standby": "SN-1", "replaces": "N-241", "report": "17:10"}



def test_restricted_standby_opener_hides_callup_details(package, deps):
    callup = dict(standby_callup(), note=RESTRICTED_DETAIL)
    result = turn(package, deps, "Hello", "Nora::Willow::civilian", [callup])

    assert RESTRICTED_DETAIL not in result.reply


@pytest.mark.parametrize(
    "spoken, eta, status",
    [
        ("I'll be there at 17:05", "17:05", "on time"),
        ("Quarter past five", "17:15", "late"),
        ("I'll be on time", "17:10", "on time"),
        ("I can't make it", "-", "declined"),
    ],
)
def test_standby_parses_eta_without_llm(package, deps, spoken, eta, status):
    callup = standby_callup()
    opened = turn(package, deps, "Hello", NORA, [callup])
    assert opened.meta["path"] == "callup_open"
    assert "What time will you get there?" in opened.reply

    result = turn(package, deps, spoken, NORA, [callup, *opened.records])

    assert result.meta["path"] == "callup_eta"
    arrival, logged_turn = result.records
    assert arrival["kind"] == "arrival"
    assert arrival["req"] == callup["req"]
    assert arrival["standby"] == callup["standby"]
    assert arrival["target"] == "17:10"
    assert (arrival["eta"], arrival["status"]) == (eta, status)
    assert logged_turn["path"] == "callup_eta"
    deps.llm.assert_not_called()
    deps.get.assert_not_called()


def test_standby_asks_for_clarification_on_ambiguous_hour(package, deps):
    callup = standby_callup()
    opened = turn(package, deps, "Hello", NORA, [callup])
    records = [callup, *opened.records]

    unclear = turn(package, deps, "Five", NORA, records)
    assert unclear.meta["path"] == "callup_unclear"
    assert unclear.reply == "05:00 or 17:00?"
    assert [record["kind"] for record in unclear.records] == ["turn"]

    clarified = turn(package, deps, "Five PM", NORA, records + unclear.records)
    assert clarified.meta["path"] == "callup_eta"
    assert clarified.records[0]["eta"] == "17:00"
    deps.llm.assert_not_called()


def test_early_end_confirms_then_closes_without_llm(package, deps):
    opened = turn(package, deps, "Hello")

    confirmation = turn(package, deps, "End the briefing", records=opened.records)
    assert confirmation.meta["path"] == "end_check"
    assert confirmation.reply == "We still have mission briefing and weather and mission issues. End anyway?"

    ended = turn(package, deps, "Yes", records=opened.records + confirmation.records)
    assert ended.meta["path"] == "end"
    report_time = package["mission"]["report_time"]
    assert ended.reply == f"The base briefing at {report_time} will complete the picture."
    deps.llm.assert_not_called()
    deps.get.assert_not_called()


def test_briefing_follows_fixed_topic_order_and_appends_its_own_offer(package, deps):
    assert engine.TOPICS == EXPECTED_TOPICS
    opened = turn(package, deps, "Hello")
    assert opened.reply.endswith("Start with the mission briefing?")
    deps.llm.assert_not_called()
    records = opened.records.copy()
    deps.llm.side_effect = None
    deps.llm.return_value = "Briefing information. Shall we jump ahead?"

    for current, upcoming in zip(EXPECTED_TOPICS, [*EXPECTED_TOPICS[1:], None]):
        result = turn(package, deps, "Yes", records=records)

        assert result.meta["topic"] == current
        assert result.records[-1]["suggested"] == upcoming
        expected_reply = "Briefing information." + (f" Next: {upcoming}?" if upcoming else "")
        assert result.reply == expected_reply
        assert f"CURRENT TOPIC: {current}." in deps.llm.call_args.args[0][0]["content"]
        records.extend(result.records)

    ended = turn(package, deps, "End the briefing", records=records)
    assert ended.meta["path"] == "end"
    assert deps.llm.call_count == len(EXPECTED_TOPICS)
    assert any(call.args[0].startswith("https://api.open-meteo.com/") for call in deps.get.call_args_list)


def test_m2_package_contains_only_its_own_mission_and_other_crew_hashes(package, make_package):
    m2 = make_package("m2")
    serialized = json.dumps(m2)
    m1_route = next(section["text"] for section in package["sections"] if section["title"] == "Route")
    assert m2["mission"]["id"] == "m2"
    assert m2["sections"]
    assert "Silver Dawn" not in serialized
    assert json.dumps(m1_route)[1:-1] not in serialized

    other_crew = [person for mid in ("m1", "m3", "m4") for person in missions.definition(mid)["roster"]]
    expected_hashes = []
    for person in other_crew:
        callsign = person["callsign"]
        assert not re.search(rf"\b{re.escape(callsign)}\b", serialized, re.I)
        identity = re.sub(r"[^a-z:]", "", f'{person["first"]}:{callsign}'.lower())
        expected_hashes.append(hashlib.sha256(identity.encode()).hexdigest())
    assert sorted(m2["other_mission_callsign_hashes"]) == sorted(expected_hashes)


@pytest.mark.parametrize("authorized", [True, False], ids=["valid-key", "wrong-key"])
def test_console_decision_requires_key_from_data_file(package, workspace, deps, authorized):
    key = (workspace / "console.key").read_text().strip() if authorized else "offline-wrong-key"
    request = {"kind": "request", "id": "REQ-1", "crew": "P-241"}
    body = json.dumps({"op": "decision", "req": "REQ-1", "status": "approved", "note": "Confirmed"})

    result = turn(package, deps, body, f"CONSOLE::{key}", [request])

    if authorized:
        assert result.meta["path"] == "console"
        assert json.loads(result.reply) == {"ok": True, "records": 1}
        decision, = result.records
        assert decision["kind"] == "decision"
        assert decision["req"] == request["id"]
        assert decision["crew"] == request["crew"]
        assert (decision["by"], decision["status"], decision["note"]) == ("console", "approved", "Confirmed")
    else:
        assert result.meta["path"] == "console_denied"
        assert result.reply == "Not authorized."
        assert result.records == []
    deps.llm.assert_not_called()
    deps.get.assert_not_called()


@pytest.mark.parametrize(
    "hallucinates",
    [
        pytest.param(False, id="grounded-completion"),
        pytest.param(True, id="hallucinated-completion"),
    ],
)
def test_weather_failure_reports_unavailability_without_inventing_numbers(package, deps, hallucinates):
    # Remove official forecasts so there are no sourced numeric values to report.
    package["sections"] = []
    opened = turn(package, deps, "Hello")
    deps.get.side_effect = TimeoutError("offline weather provider outage")

    def fake_completion(messages):
        prompt = messages[0]["content"]
        if hallucinates or "Ben Gurion Airport: live weather unavailable right now" not in prompt:
            return "Wind is 12 knots and the temperature is 24°."
        return "Live weather data is unavailable right now."

    deps.llm.side_effect = fake_completion
    result = turn(package, deps, "What is the live weather at Natbag?", records=opened.records)

    urls = [call.args[0] for call in deps.get.call_args_list]
    assert len(urls) == 2
    assert urls[0].startswith("https://api.open-meteo.com/")
    assert urls[1].startswith("https://aviationweather.gov/api/data/metar?")
    assert "weather_failed:Ben Gurion Airport" in result.meta["tools"]
    assert not NUMERIC_WEATHER.search(result.reply)
    assert "unavailable" in result.reply.lower()


@pytest.mark.parametrize("text, switch", [
    ("Actually this is Maya, callsign Comet. Brief me.", True),
    ("My name is Leah.", True),
    ("This is Daniel, go ahead", False),
    ("I am tired, go on", False),
    ("It's Raven here", False),
    ("What is the takeoff time?", False),
])
def test_identity_switch_detection(text, switch):
    caller = engine.Caller(person={"first": "Daniel", "callsign": "Raven"}, line="operational", full_access=True)
    assert engine.identity_switch(text, caller) is switch


# ---- Source Trace (v3): every turn record says what the answer was built from, labels only ----
SRC_KINDS = {"doc", "live", "snapshot", "internal", "synthetic", "channel"}


def test_source_trace_on_briefing_and_weather_turns(package, deps):
    opened = turn(package, deps, "Hello")
    assert opened.records[-1]["src"] == [{"kind": "synthetic", "label": "Crew roster"}]
    deps.llm.side_effect = None
    deps.llm.return_value = "Ramon to Alpha, Silver 1, takeoff 18:30."
    records = opened.records.copy()
    brief = turn(package, deps, "Start with the mission briefing.", records=records)
    src = brief.records[-1]["src"]
    assert src == brief.meta["src"]
    assert {s["kind"] for s in src} <= SRC_KINDS
    docs = [s for s in src if s["kind"] == "doc"]
    assert 1 <= len(docs) <= 3 and len({d["label"] for d in docs}) == len(docs)
    assert any(s == {"kind": "synthetic", "label": "Crew roster"} for s in src)
    assert all("text" not in s for s in src)  # labels only, never document text
    records.extend(brief.records)

    deps.llm.return_value = "Main concern is haze at Alpha."
    wx = turn(package, deps, "What's the weather going to be?", records=records)
    src = wx.records[-1]["src"]
    assert wx.meta["topic"] == "weather"
    live = [s for s in src if s["kind"] == "live"]
    assert any(s["label"].startswith("Open-Meteo · ") for s in live)
    assert any(re.search(r"weather|forecast", s["label"], re.I) for s in src if s["kind"] == "doc")


def test_source_trace_records_stay_small(package, deps):
    deps.llm.side_effect = None
    deps.llm.return_value = "Copy."
    package["osm"] = json.loads((missions.MDIR / "m1" / "osm-seed.json").read_text())  # the route snapshot
    opened = turn(package, deps, "Hello")
    r = turn(package, deps, "Any hospitals near the route?", records=opened.records)
    assert len(json.dumps(r.records[-1]["src"])) < 900
    assert any(s["kind"] == "snapshot" for s in r.records[-1]["src"])


def test_source_trace_helper_dedupes_docs_and_flags_channel():
    secs = [{"doc": "Mission order v1", "title": "Objective"}, {"doc": "Mission order v1", "title": "Route"},
            {"doc": "Weather forecast v2", "title": "Haze"}, {"doc": "Comms plan v1", "title": "x"}, {"doc": "Threat v1", "title": "y"}]
    out = engine.source_trace(secs, [], ["history"], None, ["REQ-1"])
    assert [s["label"] for s in out if s["kind"] == "doc"] == ["Mission order v1", "Weather forecast v2", "Comms plan v1"]
    assert {"kind": "internal", "label": "Mission archive"} in out and out[-1] == {"kind": "channel", "label": "Command channel"}


# ---- CE-04: simulated civil emergency (mission-defined topics, rules and need-to-know lanes) ----
NADIA = "Nadia::Lantern::operational"


def test_civil_mission_uses_its_own_topics_rules_and_agency_lanes(make_package, deps):
    pkg = make_package("m4")
    assert pkg["mission"]["topics"] == ["situation picture", "roads and shelters", "agency tasks"]
    opened = engine.handle_turn("This is Lantern.", NADIA, "civil-call", pkg, [], [], deps)
    assert "situation picture, then roads and shelters, then agency tasks" in opened.reply
    assert opened.records[-1]["src"] == [{"kind": "synthetic", "label": "Agency roster"}]
    deps.llm.side_effect = None
    deps.llm.return_value = "Route 4 is closed at the Calder Bridge. Send residents to North High School. Anything else?"
    r = engine.handle_turn("Which roads are closed and where do we send residents?", NADIA, "civil-call", pkg, opened.records, [], deps)
    assert r.meta["topic"] == "roads and shelters"
    prompt = deps.llm.call_args.args[0][0]["content"]
    assert "Incident Information Agent" in prompt and "aircrew" not in prompt
    assert "Municipality lane" in prompt and "Police lane" not in prompt and "EMS lane" not in prompt
    assert any(s["kind"] == "doc" and s["label"].startswith("Situation picture v3") for s in r.records[-1]["src"])
    assert r.reply.endswith("Next: situation picture?")  # the engine's own next-topic offer, in the mission's topic order


def test_civil_question_outside_the_picture_goes_to_the_coordinator(make_package, deps):
    pkg = make_package("m4")
    opened = engine.handle_turn("This is Lantern.", NADIA, "civil-call", pkg, [], [], deps)
    deps.llm.side_effect = None
    deps.llm.return_value = ("That isn't in the approved picture. I've passed your question to the incident coordinator. Anything else?\n"
                             "QUESTION | Municipality (Brooks): can we reopen Route 4?")
    r = engine.handle_turn("Can we reopen Route 4?", NADIA, "civil-call", pkg, opened.records, [], deps)
    q = [x for x in r.records if x["kind"] == "request"]
    assert len(q) == 1 and q[0]["type"] == "question" and "Route 4" in q[0]["content"]
    assert "QUESTION" not in r.reply


def test_coordinator_sees_every_lane(make_package, deps):
    pkg = make_package("m4")
    secs = engine.retrieve(pkg, "police ems civil defense municipality lane", None, "commander")
    titles = {s["title"] for s in secs}
    assert {"Police lane", "EMS lane", "Civil Defense lane", "Municipality lane"} <= titles


# ---- review fixes (Codex, 2026-11-26) ----
def test_identifying_turn_record_never_stores_the_callsign(package, deps):
    opened = turn(package, deps, "Hello")
    assert opened.records[-1]["q"] == "(identity verified)" and "Raven" not in json.dumps(opened.records)


def test_restricted_line_trace_has_no_document_labels(package, deps):
    deps.llm.side_effect = None
    deps.llm.return_value = "Report at 17:00."
    cid = "Daniel::Raven::civilian"
    opened = turn(package, deps, "Hello", crew_id=cid)
    r = turn(package, deps, "Tell me about the route and the target", crew_id=cid, records=opened.records)
    assert not [s for s in r.records[-1]["src"] if s["kind"] == "doc"]


def test_civil_hospital_question_uses_no_map_tools(make_package, deps):
    pkg = make_package("m4")
    opened = engine.handle_turn("This is Lantern.", NADIA, "civil-call", pkg, [], [], deps)
    deps.llm.side_effect = None
    deps.llm.return_value = ("That isn't in the approved picture. I've passed your question to the incident coordinator. Anything else?\n"
                             "QUESTION | Municipality (Brooks): which hospital takes evacuees?")
    r = engine.handle_turn("Which hospital takes evacuees?", NADIA, "civil-call", pkg, opened.records, [], deps)
    assert "osm_hospitals" not in r.meta["tools"]
    assert [x for x in r.records if x["kind"] == "request"]  # the spoken forwarding is backed by a real coordinator item


def test_coordinator_opener_offers_a_civil_topic(make_package, deps):
    pkg = make_package("m4")
    r = engine.handle_turn("This is Compass.", "Ruth::Compass::operational", "civil-cmd", pkg, [], [], deps)
    assert r.reply.endswith("Next: situation picture?")


def test_draft_or_malformed_pictures_never_reach_the_package(workspace):
    from backend import documents as D
    draft = b"# P\nDocument type: SITUATION_PICTURE\nMission ID: CE-04\nVersion: 9\n\n## Road closures\nEverything is open again, all roads.\n"
    d = D.parse("draft.md", draft, "CE-04")
    assert any(i["level"] == "error" for i in d["issues"])
    bad = b"# P\nDocument type: SITUATION_PICTURE\nMission ID: CE-04\nVersion: 9\nApproved: 22:00\n\n## Police lane [for police]\nCordon details for police only here.\n"
    assert any("need-to-know" in i["text"] for i in D.parse("bad.md", bad, "CE-04")["issues"])
    missions.load_demo_documents("m4")
    missions.add_document("m4", "draft.md", draft)
    pkg = missions.build_package("m4", 1)
    assert "Everything is open again" not in json.dumps(pkg)


def test_bad_topic_pattern_blocks_publish(monkeypatch):
    m = missions.definition("m4")
    m["topic_words"] = {"roads and shelters": "(unclosed"}
    monkeypatch.setattr(missions, "definition", lambda mid: m)
    with pytest.raises(Exception):
        missions.build_package("m4", 1)


# ---- review round 2 ----
def test_forwarding_confirmation_needs_a_real_request(make_package, deps):
    pkg = make_package("m4")
    opened = engine.handle_turn("This is Lantern.", NADIA, "civil-call", pkg, [], [], deps)
    deps.llm.side_effect = None
    deps.llm.return_value = "That isn't in the approved picture. I've passed your question to the incident coordinator. Anything else?"
    r = engine.handle_turn("Can we reopen Route 4?", NADIA, "civil-call", pkg, opened.records, [], deps)
    assert "passed your question" not in r.reply and not [x for x in r.records if x["kind"] == "request"]


@pytest.mark.parametrize("value,ok", [("21:52 by the Incident Coordinator", True), ("", False), ("No", False), ("pending", False), ("yes", True)])
def test_situation_picture_needs_affirmative_approval(value, ok):
    from backend import documents as D
    doc = ("# P\nDocument type: SITUATION_PICTURE\nMission ID: CE-04\nVersion: 9\nApproved: %s\n\n## Road closures\nRoute 9 is open in both directions.\n" % value).encode()
    errs = [i for i in D.parse("p.md", doc, "CE-04")["issues"] if i["level"] == "error"]
    assert (not errs) == ok


def test_parenthesised_or_unknown_role_markers_never_publish(workspace):
    from backend import documents as D
    bad = b"# P\nDocument type: AGENCY_ROLES\nMission ID: CE-04\nVersion: 2\n\n## Police notes (for: police_liaison)\nCordon details for police only here.\n"
    assert any(i["level"] == "error" for i in D.parse("b.md", bad, "CE-04")["issues"])
    missions.load_demo_documents("m4")
    missions.add_document("m4", "typo.md", b"# P\nDocument type: AGENCY_ROLES\nMission ID: CE-04\nVersion: 3\n\n## Police notes [for: polce_liaison]\nCordon details for police only here.\n")
    with pytest.raises(ValueError):
        missions.build_package("m4", 1)


def test_pending_items_offer_is_handled_as_the_board(make_package, deps):
    pkg = make_package("m4")
    req = {"kind": "request", "id": "REQ-1", "type": "question", "crew": "MUN-1", "content": "Reopen Route 4?", "at": "2026-11-26T21:30:00+02:00"}
    opened = engine.handle_turn("This is Compass.", "Ruth::Compass::operational", "c", pkg, [req], [], deps)
    assert opened.reply.endswith("Next: pending items?")
    deps.llm.side_effect = None; deps.llm.return_value = "Pending items: one."
    r = engine.handle_turn("Yes", "Ruth::Compass::operational", "c", pkg, [req] + opened.records, [], deps)
    assert deps.llm.call_args.args[0][-1]["content"] == "What are the pending items?" and r.meta["topic"] is None
