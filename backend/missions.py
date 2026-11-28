"""Mission workspaces (3 missions), the active mission, package building and publishing to the engine node.

Isolation rules:
- every mission has its own folder (uploaded documents), its own command channel (Langflow session) and its own package;
- the engine node holds exactly ONE package: the active mission's. Switching the mission replaces it (one PATCH);
- other missions contribute nothing but hashes of their callsigns (to tell a caller "not on the active mission").
"""
from __future__ import annotations

import json
import re
import secrets
import shutil
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Dict, List, Optional

from . import documents, jeen
from engine.engine import SENSITIVE_V, km, live_weather, norm, sensitive_hash_set, sensitive_terms, sha

ROOT = Path(__file__).resolve().parent.parent
MDIR = ROOT / "missions"
DATA = ROOT / "data"
WS = DATA / "workspaces"
MISSION_IDS = ["m1", "m2", "m3", "m4"]
ENGINE_NODE = "MissionEngine-m03"
_lock = threading.RLock()


def bus_session(mid: str) -> str:
    return f"m03f-{mid}-bus"


def flow_id() -> Optional[str]:
    p = DATA / "flow.json"
    return json.loads(p.read_text())["flow_id"] if p.exists() else None


def console_key() -> str:
    p = DATA / "console.key"
    if not p.exists():
        DATA.mkdir(parents=True, exist_ok=True)
        p.write_text(secrets.token_urlsafe(24))
        p.chmod(0o600)
    return p.read_text().strip()


def definition(mid: str) -> dict:
    if mid not in MISSION_IDS:
        raise KeyError(mid)
    return json.loads((MDIR / mid / "mission.json").read_text())


def gazetteer() -> List[dict]:
    return json.loads((MDIR / "places.json").read_text())["places"]


def places_for(m: dict) -> List[dict]:
    """Public gazetteer + this mission's own points (event times, key points, non-public exercise areas)."""
    out = {p["name"]: dict(p) for p in gazetteer()}
    for pt in m.get("points", []):
        if pt.get("place"):
            base = out.get(pt["place"])
            if base:
                base.update({k: v for k, v in pt.items() if k in ("event", "key_point", "role")})
                base["event_time"] = pt.get("time")
        else:
            p = dict(pt)
            p["event_time"] = pt.get("time")
            out[p["name"]] = p
    return list(out.values())


# ---------- workspace (uploaded documents) ----------
def ws_dir(mid: str) -> Path:
    d = WS / mid
    (d / "files").mkdir(parents=True, exist_ok=True)
    return d


def docs(mid: str) -> List[dict]:
    p = ws_dir(mid) / "docs.json"
    return json.loads(p.read_text()) if p.exists() else []


def _save_docs(mid: str, ds: List[dict]) -> None:
    (ws_dir(mid) / "docs.json").write_text(json.dumps(ds, indent=1))


def add_document(mid: str, filename: str, data: bytes) -> dict:
    m = definition(mid)
    safe = Path(filename).name[:120]
    d = documents.parse(safe, data, m["code"])
    with _lock:
        ds = [x for x in docs(mid) if x["filename"] != safe]
        ds.append(d)
        (ws_dir(mid) / "files" / safe).write_bytes(data)
        _save_docs(mid, ds)
    return d


def remove_document(mid: str, doc_id: str) -> bool:
    with _lock:
        ds = docs(mid)
        keep = [d for d in ds if d["id"] != doc_id]
        for d in ds:
            if d["id"] == doc_id:
                (ws_dir(mid) / "files" / d["filename"]).unlink(missing_ok=True)
        _save_docs(mid, keep)
        return len(keep) != len(ds)


def clear_documents(mid: str) -> None:
    with _lock:
        shutil.rmtree(ws_dir(mid))
        ws_dir(mid)


def load_demo_documents(mid: str) -> int:
    clear_documents(mid)
    n = 0
    for f in sorted((MDIR / mid / "documents").glob("*")):
        if f.suffix.lower() in (".md", ".txt", ".csv", ".pdf"):
            add_document(mid, f.name, f.read_bytes())
            n += 1
    return n


HOSP_OK = re.compile(r"hospital|medical cent(er|re)|health care campus|soroka|yoseftal|rambam", re.I)
HOSP_BAD = re.compile(r"mental|maternity|clinic|relief|dental|laborator|x-ray|^hospital( \d+)?$|^asuta$|aqaba|^al[- ]|naser", re.I)


def good_hospital(name: str) -> bool:
    """General hospitals only (OSM tags are noisy: clinics, kindergartens, cross-border entries)."""
    return bool(name) and all(ord(ch) < 0x0250 for ch in name) and bool(HOSP_OK.search(name)) and not HOSP_BAD.search(name)


# ---------- live data prepared at publish (cached per mission) ----------
def osm_snapshot(mid: str, force: bool = False) -> dict:
    """Hospitals and airfields near the PUBLIC route points (OpenStreetMap Overpass). Cached on disk; Overpass is
    slow and rate-limited, so the engine never depends on it during a call."""
    cache = ws_dir(mid) / "osm.json"
    seed = MDIR / mid / "osm-seed.json"  # snapshot shipped with the demo, so the demo never waits on Overpass
    if not cache.exists() and seed.exists() and not force:
        cache.write_text(seed.read_text())
    if cache.exists() and not force:
        c = json.loads(cache.read_text())
        if c.get("hospitals") and time.time() - c.get("ts", 0) < 7 * 86400:
            return c
    m = definition(mid)
    pts = [p for p in places_for(m) if p.get("public") and p.get("event_time")]
    if not pts:
        return {}
    pad = 0.6  # hospitals within ~60 km of the route still matter for a diversion
    bb = "%.3f,%.3f,%.3f,%.3f" % (min(p["lat"] for p in pts) - pad, min(p["lon"] for p in pts) - pad,
                                  max(p["lat"] for p in pts) + pad, max(p["lon"] for p in pts) + pad)
    # Israel only (the bounding box crosses borders): area filter on the country boundary.
    q = ('[out:json][timeout:60];area["ISO3166-1"="IL"][admin_level=2]->.il;'
         '(nwr["amenity"="hospital"](area.il)(%s);nwr["aeroway"="aerodrome"](area.il)(%s););out center tags 150;' % (bb, bb))
    last, d = "", None
    import subprocess
    for ep in ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"):
        try:  # curl: the system Python's TLS stack fails the handshake with some Overpass hosts
            r = subprocess.run(["curl", "-sS", "-m", "60", "-A", "jeen-mission03-demo/1.0 (exercise; jeen.ai)", "-H", "Accept: application/json",
                                "--data-urlencode", "data=" + q, ep], capture_output=True, timeout=70)
            d = json.loads(r.stdout)
            break
        except Exception as e:
            last, d = str(e)[:80], None
    if not d:
        old = json.loads(cache.read_text()) if cache.exists() else {}
        old["error"] = "Overpass unavailable: " + last
        return old
    hs, afs = [], []
    for e in d.get("elements", []):
        la, lo = e.get("lat") or (e.get("center") or {}).get("lat"), e.get("lon") or (e.get("center") or {}).get("lon")
        if la is None:
            continue
        tg = e.get("tags", {})
        name = tg.get("name:en") or tg.get("name")
        if not name or not all(ord(ch) < 0x0250 for ch in name):  # Latin-script names only (spoken in English)
            continue
        near = min(pts, key=lambda p: km((p["lat"], p["lon"]), (la, lo)))
        item = {"name": name, "lat": la, "lon": lo, "near": near["name"], "km": round(km((near["lat"], near["lon"]), (la, lo)))}
        if tg.get("amenity") == "hospital":
            if not good_hospital(name) or tg.get("healthcare") == "clinic":
                continue
            hs.append(item)
        else:
            afs.append(item)
    hs.sort(key=lambda h: h["km"])
    afs.sort(key=lambda h: h["km"])
    seen, hs2 = set(), []
    for h in hs:  # one entry per hospital name
        if h["name"] not in seen:
            seen.add(h["name"]); hs2.append(h)
    out = {"ts": time.time(), "fetched": time.strftime("%H:%M"), "source": "OpenStreetMap (Overpass)",
           "hospitals": hs2[:10], "airfields": afs[:8]}
    cache.write_text(json.dumps(out))
    return out


def weather_snapshot(mid: str) -> List[dict]:
    """Open-Meteo at the PUBLIC key points and mission times (console display + automated checks)."""
    m = definition(mid)
    out = []
    for p in places_for(m):
        if not p.get("event_time") or not p.get("public"):
            continue
        try:
            w = live_weather(p, p["event_time"], get=lambda u: jeen.request("GET", u, headers={}, timeout=8))
            w.update(event=p.get("event"), time=p["event_time"], role=p.get("role"))
            out.append(w)
        except Exception as e:
            out.append({"place": p["name"], "event": p.get("event"), "time": p["event_time"], "error": type(e).__name__})
    (ws_dir(mid) / "weather.json").write_text(json.dumps({"ts": time.time(), "points": out}))
    return out


def cached_weather(mid: str) -> dict:
    p = ws_dir(mid) / "weather.json"
    return json.loads(p.read_text()) if p.exists() else {}


def automated_issues(mid: str, wx: List[dict]) -> List[dict]:
    """Register issues + live-weather checks against the mission's limits (wind, visibility)."""
    import re as _re
    m = definition(mid)
    out = [dict(i) for i in m.get("register_issues", [])]
    lim = m.get("limits", {})
    for w in wx:
        f = w.get("forecast") or ""
        mw = _re.search(r"wind \w+ (\d+) knots(?: gusting (\d+))?", f)
        mv = _re.search(r"visibility (\d+) kilometers", f)
        if mw and lim.get("max_wind_kt"):
            g = int(mw.group(2) or mw.group(1))
            if g >= lim["max_wind_kt"] - 5:
                out.append({"id": "WX-" + norm(w["place"])[:8], "severity": "critical" if g >= lim["max_wind_kt"] else "warning",
                            "title": "Wind near the limit at %s" % w["place"], "detail": "Live model shows %s at %s (%s), limit %d knots" % (f, w["place"], w.get("time"), lim["max_wind_kt"]),
                            "source": "Open-Meteo live model vs unit limits", "concerns": []})
        if mv and lim.get("min_visibility_km") and int(mv.group(1)) < lim["min_visibility_km"]:
            out.append({"id": "WXV-" + norm(w["place"])[:8], "severity": "critical", "title": "Low visibility at %s" % w["place"],
                        "detail": "Live model shows visibility %s km at %s, minimum %d" % (mv.group(1), w.get("time"), lim["min_visibility_km"]),
                        "source": "Open-Meteo live model vs unit limits", "concerns": []})
    return out


# ---------- internal archive: similar past missions ----------
TODAY = "2026-11-23"  # demo date (the archive is synthetic); override with M03_TODAY


def similar_history(mid: str, limit: int = 3) -> List[dict]:
    """Rank past sorties by similarity to this mission: same profile (+3), each shared area (+2), recency (+0..1)."""
    import datetime as _dt
    import os as _os
    m = definition(mid)
    today = _dt.date.fromisoformat(_os.environ.get("M03_TODAY", TODAY))
    out = []
    for r in json.loads((MDIR / "history.json").read_text())["records"]:
        shared = [a for a in r["areas"] if a in m.get("areas", [])]
        days = (today - _dt.date.fromisoformat(r["date"])).days
        score = (3 if r["profile"] == m.get("profile") else 0) + 2 * len(shared) + max(0.0, 1 - days / 120)
        if score < 2:
            continue
        why = []
        if r["profile"] == m.get("profile"):
            why.append("same mission profile")
        if shared:
            why.append("same area (%s)" % ", ".join(shared))
        out.append(dict(r, days_ago=days, similarity=round(score, 1), why=" and ".join(why)))
    out.sort(key=lambda r: -r["similarity"])
    return out[:limit]


def last_activity(mid: str) -> Optional[dict]:
    m = definition(mid)
    hs = [r for r in similar_history(mid, 20) if set(r["areas"]) & set(m.get("areas", []))]
    return min(hs, key=lambda r: r["days_ago"]) if hs else None


# ---------- package ----------
def validate_topics(m: dict) -> None:
    """Mission-defined topics must compile before a package is published (a bad pattern must not reach the live engine)."""
    for t, pat in (m.get("topic_words") or {}).items():
        if t not in (m.get("topics") or []):
            raise ValueError("topic_words names unknown topic %r" % t)
        re.compile(pat)


def build_package(mid: str, version: int, wx: Optional[List[dict]] = None, osm: Optional[dict] = None) -> dict:
    m = definition(mid)
    validate_topics(m)
    roles = {p["role"] for p in m["roster"]} | {"commander"}
    for d in docs(mid):
        for s in d["sections"]:
            bad = [r for r in s.get("roles", []) if r not in roles]
            if bad:
                raise ValueError("%s: section '%s' names unknown role(s) %s" % (d["filename"], s["title"], ", ".join(bad)))
    ds = docs(mid)
    rd = documents.readiness(ds, m.get("required_docs"))
    cur = set(rd["current"])
    sections = []
    for d in ds:
        if d["id"] not in cur:
            continue
        for i, s in enumerate(d["sections"]):
            sec = {"id": "%s#%d" % (d["id"], i), "doc": "%s v%d" % (d["type_label"], d["version"]), "title": s["title"],
                   "text": s["text"], "topics": s["topics"], "core": s.get("core", False)}
            if s.get("roles"):
                sec["roles"] = s["roles"]
            sections.append(sec)
    others = []
    for o in MISSION_IDS:
        if o != mid:
            others += [sha(norm(p["first"]) + ":" + norm(p["callsign"])) for p in definition(o)["roster"]]  # name AND callsign
    # words of EVERY mission that must never reach a public map/weather service, as salted spoken-variant hashes
    # (engine.is_sensitive); hashes only, so the active package still holds no text of other missions
    sens = sensitive_hash_set([t for o in MISSION_IDS for t in sensitive_terms(definition(o), places_for(definition(o)))])
    wx = wx if wx is not None else cached_weather(mid).get("points", [])
    osm = osm if osm is not None else (json.loads((ws_dir(mid) / "osm.json").read_text()) if (ws_dir(mid) / "osm.json").exists() else {})
    roster = [{k: v for k, v in p.items() if k != "lines"} for p in m["roster"]]
    return {
        "engine": "mission03-final", "version": version, "published_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "mission": {**{k: m[k] for k in ("id", "code", "name", "kind", "summary", "report_time", "report_place", "takeoff", "landing", "base")},
                    **{k: m[k] for k in ("topics", "topic_words", "rules", "commander_rules", "roster_label") if m.get(k)}},
        "bus": bus_session(mid), "console_key_hash": sha(console_key()), "roster": roster, "sections": sections,
        "logistics": m.get("logistics", ""), "places": places_for(m), "osm": {k: osm.get(k) for k in ("fetched", "hospitals", "airfields") if osm.get(k)},
        "issues": automated_issues(mid, wx), "other_mission_callsign_hashes": others, "sensitive_hashes": sens, "sensitive_v": SENSITIVE_V,
        "history": similar_history(mid), "today": TODAY,
    }


def state_file() -> Path:
    return DATA / "published.json"


def published() -> dict:
    p = state_file()
    return json.loads(p.read_text()) if p.exists() else {"active": None, "versions": {}}


def publish(mid: str, refresh_live: bool = True) -> dict:
    """Make `mid` the active mission: build its package and write it into the engine node (only that field)."""
    with _lock:
        t0 = time.time()
        wx = weather_snapshot(mid) if refresh_live else None
        osm = osm_snapshot(mid) if refresh_live else None
        st = published()
        version = st["versions"].get(mid, 0) + 1
        pkg = build_package(mid, version, wx, osm)
        fid = flow_id()
        if not fid:
            raise jeen.JeenError("flow not deployed (run scripts/deploy_flow.py)")
        flow = jeen.lf("GET", f"/api/v1/flows/{fid}")
        nodes = flow["data"]["nodes"]
        eng = [n for n in nodes if n["id"] == ENGINE_NODE]
        if len(nodes) != 3 or len(flow["data"]["edges"]) != 2 or not eng:
            raise jeen.JeenError("flow graph changed outside the console (expected 3 nodes / 2 edges): redeploy with scripts/deploy_flow.py")
        eng[0]["data"]["node"]["template"]["package_json"]["value"] = json.dumps(pkg, ensure_ascii=True)
        jeen.lf("PATCH", f"/api/v1/flows/{fid}", {"data": flow["data"]}, timeout=60)
        st["active"] = mid
        st["versions"][mid] = version
        st.setdefault("at", {})[mid] = time.strftime("%H:%M:%S")
        state_file().write_text(json.dumps(st, indent=1))
        return {"mission": mid, "version": version, "sections": len(pkg["sections"]), "chars": len(json.dumps(pkg)),
                "issues": len(pkg["issues"]), "ms": int((time.time() - t0) * 1000)}
