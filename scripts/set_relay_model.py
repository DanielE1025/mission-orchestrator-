"""Set the relay LLM row of the Mission 03 Final Talk agent (never the v2 agent). Usage: set_relay_model.py <llm_row_id>"""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend import jeen, talk
aid = talk.ids()["agent_id"]
mp = jeen.talk("GET", f"/agents/{aid}/model-preferences")
mp["model_preferences"]["llm_model_id"] = sys.argv[1]
jeen.talk("PUT", f"/agents/{aid}/model-preferences", {"model_preferences": mp["model_preferences"], "model_configs": mp.get("model_configs") or {}})
print("relay llm =", jeen.talk("GET", f"/agents/{aid}/model-preferences")["model_preferences"]["llm_model_id"])
