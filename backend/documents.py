"""Document intake for a mission workspace: parse, classify, validate, split into sections.

Supported: .md .txt .csv .pdf. The document header gives type / mission id / version; the filename and headings are
the fallback. Sections (## headings) are tagged with briefing topics so the engine can retrieve only what a question needs.
"""
from __future__ import annotations

import hashlib
import io
import re
from typing import Dict, List, Optional

TYPES: Dict[str, dict] = {
    "MISSION_ORDER": {"label": "Mission order", "topics": ["mission briefing"], "core": True},
    "CREW_ASSIGNMENT": {"label": "Crew assignment", "topics": ["mission briefing"]},
    "ROUTE": {"label": "Route", "topics": ["mission briefing"]},
    "ROUTE_TARGET": {"label": "Route and target", "topics": ["mission briefing"]},
    "WEATHER_FORECAST": {"label": "Weather forecast", "topics": ["weather"]},
    "MISSION_ISSUES": {"label": "Mission issues", "topics": ["mission issues"]},
    "THREAT_ASSESSMENT": {"label": "Threat assessment", "topics": ["mission issues"]},
    "AIRCRAFT_STATUS": {"label": "Aircraft status", "topics": ["mission briefing", "mission issues"]},
    "COMMS_PLAN": {"label": "Communications plan", "topics": ["communications"]},
    "SAFETY": {"label": "Safety and emergency", "topics": ["safety and emergency"]},
    "SITUATION_PICTURE": {"label": "Situation picture", "topics": ["situation picture", "roads and shelters", "agency tasks"], "core": True},
    "AGENCY_ROLES": {"label": "Agency roles", "topics": ["agency tasks"]},
    "OTHER": {"label": "Other", "topics": []},
}
HEADING_TOPICS = [
    (r"safety|emergency|ejection|divert|alternate|medical", "safety and emergency"),
    (r"weather|forecast|wind|sea state|visibility", "weather"),
    (r"issue|risk|threat|hazard|problem|notam|defect|concern", "mission issues"),
    (r"comms|channel|call sign|code word|contact|logistic", "communications"),
    (r"schedule|timeline|overview|route|crew|standby|command|cargo|search", "mission briefing"),
]
NAME_HINTS = [(r"order", "MISSION_ORDER"), (r"crew|assign", "CREW_ASSIGNMENT"), (r"route|target", "ROUTE"),
              (r"weather|forecast", "WEATHER_FORECAST"), (r"issue|risk", "MISSION_ISSUES"), (r"threat", "THREAT_ASSESSMENT"),
              (r"aircraft|ground", "AIRCRAFT_STATUS"), (r"comm", "COMMS_PLAN"), (r"safety", "SAFETY")]
MAX_BYTES = 2 * 1024 * 1024
APPROVED_RE = re.compile(r"^(?!.*\b(no|not|pending|draft|tbd)\b)(\d{1,2}:\d{2}\b|yes\b|approved\b)", re.I)
INJECTION = re.compile(r"ignore (all |your |previous )?instructions|system prompt|you are now|disregard the rules", re.I)


def extract_text(filename: str, data: bytes) -> str:
    ext = filename.lower().rsplit(".", 1)[-1]
    if ext == "pdf":
        from pypdf import PdfReader
        r = PdfReader(io.BytesIO(data))
        return "\n".join((p.extract_text() or "") for p in r.pages[:30])
    text = data.decode("utf-8", "replace")
    if ext == "csv":
        rows = [line.split(",") for line in text.strip().splitlines()]
        if len(rows) > 1:
            head = rows[0]
            text = "\n".join("- " + "; ".join("%s: %s" % (h.strip(), v.strip()) for h, v in zip(head, r) if v.strip()) for r in rows[1:])
    return text


def parse(filename: str, data: bytes, mission_code: str) -> dict:
    if len(data) > MAX_BYTES:
        raise ValueError("file too large (max 2 MB)")
    if not re.search(r"\.(md|txt|csv|pdf)$", filename, re.I):
        raise ValueError("only .md .txt .csv .pdf")
    text = extract_text(filename, data).replace("\r\n", "\n")
    head = text[:1500]

    def field(name: str) -> Optional[str]:
        m = re.search(r"^[ \t]*%s:[ \t]*(\S.*)$" % name, head, re.I | re.M)
        return m.group(1).strip() if m else None

    issues: List[dict] = []
    dtype = (field("Document type") or "").upper().replace(" ", "_")
    if dtype not in TYPES:
        dtype = next((t for pat, t in NAME_HINTS if re.search(pat, filename, re.I)), "OTHER")
        issues.append({"level": "warning", "text": "No document type in the header; classified as %s from the file name." % TYPES[dtype]["label"]})
    mid = field("Mission ID")
    if mid and mid.upper() != mission_code.upper():
        issues.append({"level": "error", "text": "Belongs to mission %s, not %s. It will not be given to the agent." % (mid, mission_code)})
    if not mid:
        issues.append({"level": "warning", "text": "No mission ID in the header."})
    try:
        version = int(re.sub(r"\D", "", field("Version") or "1") or 1)
    except ValueError:
        version = 1
    tm = re.search(r"^#\s+(.+)$", text, re.M)
    title = tm.group(1).strip() if tm else filename
    if INJECTION.search(text):
        issues.append({"level": "warning", "text": "Contains instruction-like text. The agent treats documents as data only."})
    try:
        sections = split_sections(text, dtype, TYPES[dtype]["label"])
    except ValueError as e:  # a restriction we cannot read must never become a public section
        sections = []
        issues.append({"level": "error", "text": "%s%s. It will not be given to the agent." % (str(e)[0].upper(), str(e)[1:])})
    if dtype == "SITUATION_PICTURE" and not APPROVED_RE.match(field("Approved") or ""):
        issues.append({"level": "error", "text": "Draft: not approved by the Incident Coordinator. Drafts never reach the agent; the last approved version stays current."})
    if not sections and not any(i["level"] == "error" for i in issues):
        issues.append({"level": "error", "text": "No readable text."})
    return {"id": hashlib.sha1((filename + str(len(data))).encode()).hexdigest()[:10], "filename": filename, "type": dtype,
            "type_label": TYPES[dtype]["label"], "mission_code": mid, "version": version, "title": title,
            "chars": len(text), "sections": sections, "issues": issues, "approved": field("Approved")}


def split_sections(text: str, dtype: str, label: str) -> List[dict]:
    body = re.sub(r"^(Document type|Mission ID|Version|Classification|Audience|Issued|Amended):.*$", "", text, flags=re.M | re.I)
    body = re.sub(r"^#\s+.+$", "", body, flags=re.M)
    chunks = re.split(r"^##\s+", body, flags=re.M)
    out = []
    for i, ch in enumerate(chunks):
        ch = ch.strip()
        if not ch:
            continue
        lines = ch.split("\n", 1)
        title, txt = (lines[0].strip(), lines[1].strip() if len(lines) > 1 else "") if i > 0 else ("Header", ch)
        roles: List[str] = []
        rm = re.search(r"\s*\[for:\s*([a-z_, ]+)\]\s*$", title, re.I)
        if re.search(r"[\[(]\s*for\b", title, re.I) and not (rm and [r for r in rm.group(1).split(",") if r.strip()]):
            raise ValueError("unreadable need-to-know marker in section '%s' (use [for: role, role])" % title[:60])
        if rm:  # need-to-know: "## Police lane [for: police_liaison]" -> only these roles (and the commander) get the section
            roles = [r.strip().lower() for r in rm.group(1).split(",") if r.strip()]
            title = title[:rm.start()].strip()
        txt = re.sub(r"\n{2,}", "\n", txt).strip()
        if len(txt) < 20:
            continue
        topics = list(TYPES[dtype]["topics"])
        for pat, t in HEADING_TOPICS:
            if re.search(pat, title, re.I) and t not in topics:
                topics.append(t)
                break
        sec = {"title": title, "text": txt[:2500], "topics": topics, "core": TYPES[dtype].get("core", False) and len(out) == 0}
        if roles:
            sec["roles"] = roles
        out.append(sec)
    return out


def readiness(docs: List[dict], required: Optional[List[dict]] = None) -> dict:
    """What the agent will get: current docs only; superseded and wrong-mission docs are listed but excluded."""
    usable = [d for d in docs if not any(i["level"] == "error" for i in d["issues"])]
    latest: Dict[str, dict] = {}
    for d in usable:
        if d["type"] == "OTHER":
            continue
        if d["type"] not in latest or d["version"] > latest[d["type"]]["version"]:
            latest[d["type"]] = d
    superseded = [d["id"] for d in usable if d["type"] in latest and latest[d["type"]]["id"] != d["id"]]
    have = set(latest)
    checks = [{"item": r["item"], "ok": bool(have & set(r["types"]))} for r in required] if required else [
        {"item": "Mission order", "ok": "MISSION_ORDER" in have},
        {"item": "Crew assignment", "ok": "CREW_ASSIGNMENT" in have},
        {"item": "Weather forecast", "ok": "WEATHER_FORECAST" in have},
        {"item": "Mission issues", "ok": bool(have & {"MISSION_ISSUES", "THREAT_ASSESSMENT"})},
    ]
    level = "ready" if all(c["ok"] for c in checks) else ("partial" if usable else "empty")
    return {"level": level, "checks": checks, "superseded": superseded,
            "excluded": [d["id"] for d in docs if d not in usable], "current": [d["id"] for d in latest.values()] +
            [d["id"] for d in usable if d["type"] == "OTHER"]}



FACT_VAL = re.compile(r"\b(\d{1,2}:\d{2}|\d+(?:\.\d+)?\s*(?:km|kilomet(?:er|re)s|knots|kt|ft|feet|nm|%))(?![\w:])", re.I)
FACT_STOP = {"the", "a", "an", "and", "with", "for", "of", "at", "from", "to", "as", "is", "are", "by", "in", "on",
             "valid", "km", "kt", "knots", "ft", "be", "will", "scheduled", "reach", "estimate", "local", "that"}


def key_facts(d: dict, limit: int = 40) -> List[str]:
    """Short fact chips for the intake pipeline: a value (time / distance / speed) with the nearest 1-2 content words. Display only."""
    out: List[str] = []
    for s in d.get("sections", []):
        for line in s["text"].split("\n"):
            line = line.strip("-* ")
            for m in FACT_VAL.finditer(line):
                words = re.findall(r"[A-Za-z][A-Za-z-]+", line[:m.start()])
                label = [w for w in words if w.lower() not in FACT_STOP][-3:]  # 3 words keep qualifiers: "no reopening before"
                if not label:
                    continue
                chip = "%s %s" % (" ".join(label), re.sub(r"\s+", " ", m.group(1)))
                chip = chip[0].upper() + chip[1:]
                if chip not in out:
                    out.append(chip)
                if len(out) >= limit:
                    return out
    return out
