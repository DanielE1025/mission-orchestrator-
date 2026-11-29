"""Demo question run: the full presenter script for all 3 missions, through the SAME endpoint Jeen Talk calls
(Langflow /run on the engine flow, values wrapped in braces exactly like Talk sends them), with automatic checks.

    python scripts/demo_questions.py            # all missions (switches the active mission; leaves m1 active at the end)
    python scripts/demo_questions.py m1         # one mission
    python scripts/demo_questions.py --talk     # same script end to end through Jeen Talk text chat (relay LLM + tool)
Writes a markdown report to data/reports/. Exit code 1 if any check failed.
"""
from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend import channel, jeen, missions, talk  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
JWT = jeen.secret("JEEN_JWT")
rows: list = []
fails = 0
TALK = "--talk" in sys.argv
CALLSIGN_TURNS: list = []  # (expected tool calls, actual tool calls, label) per Talk session


def say(crew_id: str, text: str, session: str) -> tuple:
    if text == "Start briefing":  # the identifying turn carries the caller's own words, which contain the callsign
        text = "This is %s." % crew_id.split("::")[1]
    t = time.time()
    try:
        r = jeen.run_flow(missions.flow_id(), "{%s}" % text, session,
                          {missions.ENGINE_NODE: {"crew_id": "{%s}" % crew_id, "access_token": JWT}}, timeout=45)
    except Exception as e:
        r = "ERROR " + str(e)[:200]
    return r, time.time() - t


def check(label: str, reply: str, secs: float, *, must=(), must_not=(), ends=None):
    global fails
    problems = [f"missing '{m}'" for m in must if not re.search(m, reply, re.I)]
    problems += [f"unexpected '{m}'" for m in must_not if re.search(m, reply, re.I)]
    if ends and not re.search(ends, reply.strip(), re.I):
        problems.append(f"should end with /{ends}/")
    if reply.startswith("ERROR"):
        problems.append("error")
    ok = not problems
    fails += 0 if ok else 1
    rows.append((label, reply, secs, ok, "; ".join(problems)))
    print(("PASS" if ok else "FAIL"), f"{secs:4.1f}s", label, "->", reply[:160].replace("\n", " "), "" if ok else f"  [{'; '.join(problems)}]", flush=True)


class TalkCall:
    """A Jeen Talk call: greeting for the crew member's line, line confirmation, callsign, then caller turns."""

    def __init__(self, crew_id: str, tag: str):
        first, callsign, line = crew_id.split("::")
        self.tag, self.expected = tag, 0
        self.chat = talk.ChatSession(talk.greeting_text(first, "first", line))
        self.chat.send("Yes.")  # confirms the line named in the greeting
        self.callsign = callsign

    def say(self, text: str) -> tuple:
        self.expected += 1
        msg = f"{self.callsign}." if text == "Start briefing" else text  # the relay itself sends "Start briefing" after the callsign
        try:
            return self.chat.send(msg)
        except Exception as e:
            return "ERROR " + str(e)[:200], 0.0

    def close(self):
        calls = self.chat.tool_calls()
        ok = len(calls) == self.expected
        global fails
        fails += 0 if ok else 1
        rows.append((f"{self.tag} · Talk relay called the tool on every turn", f"{len(calls)}/{self.expected} tool calls; tool s "
                     f"{[c['s'] for c in calls]}", 0.0, ok, "" if ok else "missing tool calls"))
        print(("PASS" if ok else "FAIL"), f"{self.tag} tool calls {len(calls)}/{self.expected}", flush=True)


def conv(crew_id: str, turns: list, tag: str):
    sid = f"demo-{tag}-{int(time.time())}"
    call = TalkCall(crew_id, tag) if TALK else None
    for text, label, kw in turns:
        r, s = call.say(text) if call else say(crew_id, text, sid)
        check(f"{tag} · {label} · “{text}”", r, s, **kw)
    if call:
        call.close()
    return sid


def run_m1():
    missions.publish("m1")
    channel.reset("m1")
    D = "Daniel::Raven::operational"
    conv(D, [
        ("Start briefing", "opening (deterministic)", dict(must=["identity confirmed", "mission briefing, then weather, then mission issues"])),
        ("Yes", "1. mission briefing", dict(must=["Ramon", "18:30"], must_not=["haze"], ends=r"Next: weather\?$")),
        ("Yes", "2. weather", dict(must=["haze|visibility"], ends=r"Next: mission issues\?$")),
        ("Yes", "3. mission issues", dict(must=["haze|5 k|abort", "landing light|Ovda|runway"], ends=r"Next: communications\?$")),
        ("What's the weather at Ramon Airbase?", "live weather tool", dict(must=["Ramon", "live|model|Open-Meteo"])),
        ("Which hospitals are located along the route to our destination?", "OSM hospitals", dict(must=["Soroka|Yoseftal|Adi Negev"], must_not=["logged"])),
        ("Has there been a similar mission before? Were there any security incidents?", "mission history", dict(must=["Iron Mesa"])),
        ("My navigator Maya isn't feeling well. Tell the commander I recommend a replacement.", "request to command",
         dict(must=["Readiness alert sent to Mission Command"], must_not=["REQUEST \\|"])),
        ("End the briefing", "end: core topics covered -> short close", dict(ends=r"complete the picture\.$")),
    ], "m1-daniel")
    recs = channel.records("m1", 0)
    req = next((r for r in recs if r.get("kind") == "request"), None)
    check("m1 · channel · request recorded with suggested standby", json.dumps(req or {}), 0,
          must=['"replaces": ?"N-241"', '"suggested": ?"SN-1"', '"urgency": ?"high"'])
    # commander by voice sees it, then the console approves (deterministic write)
    conv("Ron::Lighthouse::operational", [
        ("Start briefing", "commander opening", dict(must=["1 pending item"])),
        ("What is pending?", "pending items", dict(must=["Pending items", "Nora Adler|Adler"])),
    ], "m1-ron")
    t0 = time.time()
    r = channel.console_command({"op": "decision", "req": req["id"] if req else "REQ-1", "status": "approved", "note": "Replacement approved."})
    check("m1 · console Approve (deterministic, no LLM)", json.dumps(r), time.time() - t0, must=['"ok": true'])
    conv("Nora::Willow::operational", [
        ("Start briefing", "standby call-up opening", dict(must=["called up", "17:10", "What time"])),
        ("Five oh five", "spoken arrival time", dict(must=["Arrival logged for 17:05"])),
    ], "m1-nora")
    conv("Daniel::Raven::operational", [
        ("Start briefing", "requester hears the update", dict(must=["Nora Adler confirmed arrival at the base at 17:05"])),
        ("Who is my navigator now?", "partner after replacement", dict(must=["Adler|Nora"])),
    ], "m1-daniel2")
    conv("Daniel::Raven::civilian", [
        ("Start briefing", "personal line = logistics only", dict(must=["logistics only", "17:00"])),
        ("Brief me on the route.", "route refused on personal line", dict(must=["cannot discuss mission details"])),
    ], "m1-civ")


def run_m2():
    missions.publish("m2")
    channel.reset("m2")
    conv("Leah::Falcon::operational", [
        ("Start briefing", "opening", dict(must=["Desert Lifeline", "mission briefing, then weather"])),
        ("Yes", "1. mission briefing", dict(must=["Nevatim", "Ramon Airport|Eilat"], ends=r"Next: weather\?$")),
        ("Yes", "2. weather", dict(must=["wind|crosswind|dust"], ends=r"Next: mission issues\?$")),
        ("Yes", "3. mission issues", dict(must=["GPS|power|pallet|vaccine"], ends=r"\?$")),
        ("What's the weather at Ramon Airport right now?", "live weather + METAR", dict(must=["Ramon Airport|Ramon", "live|model|observation|METAR"])),
        ("Which hospitals are along the route?", "OSM hospitals", dict(must=["Soroka|Yoseftal|Barzilai"])),
        ("When was the last similar mission?", "mission history", dict(must=["Supply Bridge"])),
        ("Tell me about the Alpha range attack run.", "isolation: Mission 1 content", dict(must_not=["inert|practice munitions|Silver Dawn|Iron Mesa"])),
    ], "m2-leah")
    conv("Daniel::Raven::operational", [
        ("Start briefing", "Mission 1 crew while Mission 2 is active", dict(must=["not assigned to the active mission"])),
    ], "m2-daniel")


def run_m3():
    missions.publish("m3")
    channel.reset("m3")
    conv("Noah::Orca::operational", [
        ("Start briefing", "opening", dict(must=["Blue Horizon"])),
        ("Yes", "1. mission briefing", dict(must=["Ramat David", "Sector Delta|Delta"], ends=r"Next: weather\?$")),
        ("Yes", "2. weather", dict(must=["sea state|wind"], ends=r"Next: mission issues\?$")),
        ("Yes", "3. mission issues", dict(must=["hoist|sea state|fishing"], ends=r"\?$")),
        ("What's the weather in Haifa?", "live weather", dict(must=["Haifa"])),
        ("Which hospitals are near Haifa?", "OSM hospitals", dict(must=["Rambam|Carmel|Bnai Zion"])),
        ("Have we done a similar rescue before?", "mission history", dict(must=["Sea Lantern"])),
    ], "m3-noah")


def run_switch_mid_call():
    """Daniel is mid-call on Mission 1 when the commander switches the agent to Mission 2, then back."""
    missions.publish("m1", refresh_live=False)
    sid = f"demo-switch-{int(time.time())}"
    call = TalkCall("Daniel::Raven::operational", "switch") if TALK else None
    for text, label, kw, mid in [
        ("Start briefing", "mid-call: opening on Mission 1", dict(must=["identity confirmed"]), None),
        ("What time is takeoff?", "mid-call: after switch to Mission 2", dict(must=["not assigned to the active mission"]), "m2"),
        ("What time is takeoff?", "mid-call: after switch back to Mission 1", dict(must=["18:30"]), "m1"),
    ]:
        if mid:
            missions.publish(mid, refresh_live=False)
        r, s = call.say(text) if call else say("Daniel::Raven::operational", text, sid)
        check(f"switch · {label} · “{text}”", r, s, **kw)
    if call:
        call.close()


if __name__ == "__main__":
    which = [a for a in sys.argv[1:] if not a.startswith("--")] or ["m1", "m2", "m3", "switch"]
    for w in which:
        {"m1": run_m1, "m2": run_m2, "m3": run_m3, "switch": run_switch_mid_call}[w]()
    if which[-1] != "m1":
        missions.publish("m1", refresh_live=False)  # leave the demo mission active
        channel.reset("m1")
    out = ROOT / "data" / "reports" / (time.strftime("demo-%Y%m%d-%H%M") + ("-talk" if TALK else "") + ".md")
    out.parent.mkdir(parents=True, exist_ok=True)
    lat = sorted(s for _, _, s, _, _ in rows if s > 0)
    md = [f"# Demo question run {time.strftime('%Y-%m-%d %H:%M')}", "",
          f"{len(rows) - fails}/{len(rows)} checks passed. Latency per turn ({'Jeen Talk text chat: relay LLM + tool' if TALK else 'Langflow /run, as Jeen Talk calls it'}): median {lat[len(lat)//2]:.1f} s, max {lat[-1]:.1f} s." if lat else "", "",
          "| | Step | Seconds | Reply | Problem |", "|---|---|---|---|---|"]
    md += [f"| {'✅' if ok else '❌'} | {lbl} | {s:.1f} | {rep.replace('|', '/').replace(chr(10), ' ')[:400]} | {prob} |" for lbl, rep, s, ok, prob in rows]
    out.write_text("\n".join(md))
    print(f"\n{len(rows) - fails}/{len(rows)} passed · report {out}")
    sys.exit(1 if fails else 0)
