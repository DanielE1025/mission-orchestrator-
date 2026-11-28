"""Builds and deploys the 3-node Mission 03 flow on Jeen Langflow:

    Chat Input ──> Mission 03 Engine (Python, engine/engine.py inlined) ──> Chat Output

The engine node holds the active mission package (JSON) in a field; publish.py updates only that field.
Usage:
    python scripts/deploy_flow.py            # create the flow once (id saved to data/flow.json), else update its code
    python scripts/deploy_flow.py --probe    # deploy the egress/memory probe instead (diagnostics)
"""
from __future__ import annotations

import copy
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend import jeen  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / "data" / "flow.json"
FOLDER = "590984ab-2408-4df4-80da-99288148e023"  # same Langflow project folder as the v2 copy
ENGINE_ID = "MissionEngine-m03"
IN_ID, OUT_ID = "ChatInput-m03", "ChatOutput-m03"
NAME = "Mission 03 · Final (Python engine)"


def component_code(probe: bool = False) -> str:
    if probe:
        return (ROOT / "deploy" / "probe_component.py").read_text()
    engine = (ROOT / "engine" / "engine.py").read_text()
    wrapper = (ROOT / "engine" / "component.py").read_text()
    # One self-contained file: the engine module, then the Langflow wrapper (which imports nothing from it by name).
    marker = "# === LANGFLOW WRAPPER ==="
    return engine.rstrip() + "\n\n\n" + marker + "\n" + wrapper.split("# --- wrapper starts ---", 1)[1]


def handle(d: dict) -> str:
    return json.dumps(d, separators=(",", ":")).replace('"', "œ")


def edge(src: str, src_type: str, src_out: str, out_types: list, tgt: str, field: str, in_types: list, typ: str) -> dict:
    sh = {"dataType": src_type, "id": src, "name": src_out, "output_types": out_types}
    th = {"fieldName": field, "id": tgt, "inputTypes": in_types, "type": typ}
    return {"source": src, "target": tgt, "sourceHandle": handle(sh), "targetHandle": handle(th),
            "data": {"sourceHandle": sh, "targetHandle": th}, "id": f"xy-edge__{src}{handle(sh)}-{tgt}{handle(th)}",
            "animated": False, "className": "", "selected": False}


def build(code: str, package: str = "{}") -> dict:
    built = jeen.lf("POST", "/api/v1/custom_component", {"code": code}, timeout=60)
    node_tpl = built.get("data") or built
    node_tpl["template"]["code"]["value"] = code
    if "package_json" in node_tpl["template"]:
        node_tpl["template"]["package_json"]["value"] = package
    io = json.loads((ROOT / "deploy" / "io_nodes.json").read_text())
    cin, cout = copy.deepcopy(io["ChatInput"]), copy.deepcopy(io["ChatOutput"])
    cin["id"] = cin["data"]["id"] = IN_ID
    cout["id"] = cout["data"]["id"] = OUT_ID
    cin["position"], cout["position"] = {"x": 0, "y": 200}, {"x": 900, "y": 200}
    eng = {"id": ENGINE_ID, "type": "genericNode", "position": {"x": 400, "y": 120},
           "data": {"id": ENGINE_ID, "type": "MissionEngine", "node": node_tpl, "showNode": True}}
    out_name = node_tpl["outputs"][0]["name"]
    edges = [
        edge(IN_ID, "ChatInput", "message", ["Message"], ENGINE_ID, "transcript", ["Message"], "str"),
        edge(ENGINE_ID, "MissionEngine", out_name, ["Message"], OUT_ID, "input_value",
             ["Data", "JSON", "DataFrame", "Table", "Message"], "other"),
    ]
    return {"nodes": [cin, eng, cout], "edges": edges, "viewport": {"x": 0, "y": 0, "zoom": 1}}


def flow_id() -> str | None:
    return json.loads(STATE.read_text())["flow_id"] if STATE.exists() else None


def deploy(probe: bool = False, package: str | None = None) -> str:
    code = component_code(probe)
    fid = flow_id()
    cur = None
    if fid:  # keep the currently published package when only the code changes; never deploy without it
        cur = jeen.lf("GET", f"/api/v1/flows/{fid}")  # raises on failure: abort, do not PATCH
        if package is None:
            for n in cur["data"]["nodes"]:
                if n["id"] == ENGINE_ID:
                    package = n["data"]["node"]["template"].get("package_json", {}).get("value")
            if not package or package == "{}":
                raise SystemExit("could not recover the live package from the flow; not deploying")
    data = build(code, package or "{}")
    desc = "Mission 03 final: Python briefing engine (one component). Managed by mission03-final/scripts/deploy_flow.py."
    if fid:
        backup = ROOT / "data" / "flow-backups" / f"{time.strftime('%Y%m%dT%H%M%S')}.json"
        backup.parent.mkdir(parents=True, exist_ok=True)
        backup.write_text(json.dumps(cur))
        jeen.lf("PATCH", f"/api/v1/flows/{fid}", {"data": data, "description": desc}, timeout=60)
    else:
        r = jeen.lf("POST", "/api/v1/flows/", {"name": NAME, "folder_id": FOLDER, "description": desc, "data": data}, timeout=60)
        fid = r["id"]
        STATE.parent.mkdir(parents=True, exist_ok=True)
        STATE.write_text(json.dumps({"flow_id": fid, "engine_node": ENGINE_ID}, indent=1))
    got = jeen.lf("GET", f"/api/v1/flows/{fid}")
    n, e = len(got["data"]["nodes"]), len(got["data"]["edges"])
    if (n, e) != (3, 2):
        raise SystemExit(f"unexpected graph after deploy: {n} nodes / {e} edges")
    return fid


if __name__ == "__main__":
    fid = deploy(probe="--probe" in sys.argv)
    print("deployed flow", fid)
