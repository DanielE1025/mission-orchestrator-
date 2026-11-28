import json
import time
import urllib.request

from lfx.custom.custom_component.component import Component
from lfx.io import MessageTextInput, MultilineInput, Output
from lfx.schema.message import Message


class MissionEngine(Component):
    display_name = "Mission 03 Probe"
    name = "MissionEngine"
    inputs = [
        MessageTextInput(name="transcript", display_name="Transcript"),
        MessageTextInput(name="crew_id", display_name="Crew id", advanced=True),
        MultilineInput(name="package_json", display_name="Package", value="{}", advanced=True),
    ]
    outputs = [Output(display_name="Reply", name="reply", method="reply")]

    async def reply(self) -> Message:
        out = {}
        for name, url in [
            ("open_meteo", "https://api.open-meteo.com/v1/forecast?latitude=30.78&longitude=34.67&current=temperature_2m,wind_speed_10m"),
            ("overpass", "https://overpass-api.de/api/interpreter?data=" + urllib.request.quote('[out:json][timeout:8];node(around:15000,31.25,34.79)[amenity=hospital];out 3;')),
            ("metar", "https://aviationweather.gov/api/data/metar?ids=LLER&format=json"),
        ]:
            t = time.time()
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "jeen-mission03/1.0"}), timeout=8) as r:
                    body = r.read()[:120].decode("utf-8", "replace")
                out[name] = {"ok": True, "s": round(time.time() - t, 2), "head": body}
            except Exception as e:
                out[name] = {"ok": False, "s": round(time.time() - t, 2), "err": str(e)[:150]}
        try:
            from lfx.memory import aget_messages, astore_message  # noqa: F401
            out["lfx_memory"] = "ok"
        except Exception as e:
            out["lfx_memory"] = str(e)[:150]
        try:
            g = self.graph
            out["graph"] = {"flow_id": str(getattr(g, "flow_id", None)), "session_id": str(getattr(g, "session_id", None)),
                            "user_id": str(getattr(g, "user_id", None))}
        except Exception as e:
            out["graph"] = str(e)[:100]
        out["transcript"] = str(self.transcript)[:60]
        out["crew_id"] = str(self.crew_id)[:60]
        return Message(text=json.dumps(out))
