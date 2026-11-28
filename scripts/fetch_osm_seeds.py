"""Fetch the OpenStreetMap snapshot (hospitals + airfields near each mission's public route points) into
missions/<id>/osm-seed.json, with backoff (Overpass rate-limits). Run once; the demo then never waits on Overpass."""
import json, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend import missions
for mid in missions.MISSION_IDS:
    seed = missions.MDIR / mid / "osm-seed.json"
    for attempt in range(6):
        if seed.exists() and json.loads(seed.read_text()).get("hospitals"):
            break
        o = missions.osm_snapshot(mid, force=True)
        if o.get("hospitals"):
            seed.write_text(json.dumps(o)); print(mid, "ok", [h["name"] for h in o["hospitals"][:5]], flush=True); break
        print(mid, "retry", attempt, o.get("error"), flush=True); time.sleep(45 * (attempt + 1))
