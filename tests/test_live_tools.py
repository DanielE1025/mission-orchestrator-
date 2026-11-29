"""Open-ended live lookups: any public place the caller names (geocoding), multi-day weather, OSM facilities."""
from datetime import datetime, timezone
from unittest.mock import Mock

import pytest

from engine import engine

DANIEL = "Daniel::Raven::operational"
NADIA = "Nadia::Lantern::agency"


@pytest.fixture
def package(make_package):
    return make_package("m1")


def fake_get(url):
    if url.startswith("https://geocoding-api.open-meteo.com/"):
        if "Atlantis" in url:
            return {}
        return {"results": [{"name": "Netanya", "latitude": 32.33, "longitude": 34.86, "country": "Israel", "admin1": "Central District"}]}
    if url.startswith("https://nominatim.openstreetmap.org/search?q="):
        return []
    if url.startswith("https://nominatim.openstreetmap.org/search?amenity="):
        return [{"lat": "30.612", "lon": "34.805", "name": "", "address": {"road": "Ben Gurion Blvd", "town": "Mitzpe Ramon"}},
                {"lat": "30.700", "lon": "34.800", "name": "Paz Ramon", "address": {"village": "Ramon"}}]
    if url.startswith("https://api.open-meteo.com/"):
        hours = ["2026-11-%02dT%02d:00" % (23 + d, h) for d in range(3) for h in range(24)]
        n = len(hours)
        return {"current": {"time": "2026-11-23T17:00", "weather_code": 0, "temperature_2m": 20, "wind_speed_10m": 8, "wind_direction_10m": 90},
                "hourly": {"time": hours, "weather_code": [61] * n, "wind_speed_10m": [15] * n, "wind_direction_10m": [270] * n,
                           "wind_gusts_10m": [30] * n, "visibility": [8000] * n, "temperature_2m": [14] * n},
                "daily": {"time": ["2026-11-23", "2026-11-24", "2026-11-25"], "sunset": ["2026-11-23T16:40"] * 3, "weather_code": [0, 63, 1],
                          "temperature_2m_max": [22, 17, 20], "temperature_2m_min": [12, 11, 10], "wind_speed_10m_max": [10, 22, 9],
                          "wind_gusts_10m_max": [18, 40, 15], "precipitation_probability_max": [0, 80, 5]}}
    if url.startswith("https://aviationweather.gov/"):
        return []
    pytest.fail("unexpected url " + url)


@pytest.fixture
def live(package, deps):
    deps.get = Mock(side_effect=fake_get)
    opened = engine.handle_turn("This is Raven.", DANIEL, "live-call", package, [], [], deps)
    prompts = []

    def llm(msgs):
        prompts.append(msgs[0]["content"])
        return "The live model shows it."

    deps.llm = Mock(side_effect=llm)
    return deps, opened.records, prompts


def ask(package, live, text):
    deps, records, prompts = live
    r = engine.handle_turn(text, DANIEL, "live-call", package, records, [], deps)
    return r, prompts[-1] if prompts else "", [c.args[0] for c in deps.get.call_args_list]


def test_weather_for_any_named_city_is_geocoded_and_not_a_briefing_topic(package, live):
    r, prompt, urls = ask(package, live, "What's the weather in Netanya right now?")
    assert any(u.startswith("https://geocoding-api.open-meteo.com/") and "Netanya" in u for u in urls)
    assert "Netanya (Central District, Israel) (Open-Meteo live model" in prompt
    assert "geo:Netanya" in r.meta["tools"] and "weather:Netanya" in r.meta["tools"]
    assert r.meta["topic"] is None  # does not mark the mission weather briefing as covered
    assert "Never say you have no access" in prompt


def test_tomorrow_and_hour_use_the_forecast_days(package, live):
    r, prompt, urls = ask(package, live, "Is it going to rain in Netanya tomorrow at 6 pm?")
    assert "forecast_days=3" in [u for u in urls if u.startswith("https://api.open-meteo.com/")][-1]
    assert "Forecast for 2026-11-24: rain, 11 to 17 degrees, wind up to 22 knots gusting 40, chance of rain 80 percent" in prompt
    assert "at 18:00 on 2026-11-24: light rain" in prompt


def test_nearest_facility_uses_osm_around_the_named_place(package, live):
    r, prompt, urls = ask(package, live, "Where is the nearest gas station to Mitzpe Ramon?")
    assert any("amenity=fuel" in u and "bounded=1" in u for u in urls)
    assert "Nearest fuel stations to Mitzpe Ramon (OpenStreetMap, live): unnamed, on Ben Gurion Blvd in Mitzpe Ramon" in prompt
    assert "osm_nearby:fuel" in r.meta["tools"]
    assert not any("geocoding" in u for u in urls)  # a package place is never re-geocoded


def test_nearest_facility_without_a_place_searches_around_the_base(package, live):
    r, prompt, urls = ask(package, live, "Any pharmacies nearby?")
    assert "Nearest pharmacies to " in prompt and "osm_nearby:pharmacy" in r.meta["tools"]


def test_distance_between_two_places(package, live):
    r, prompt, _ = ask(package, live, "How far is Netanya from Mitzpe Ramon?")
    assert "kilometers" in prompt and "of Mitzpe Ramon in a straight line" in prompt


def test_unknown_place_is_reported_not_invented(package, live):
    deps, records, prompts = live
    deps.llm.side_effect = lambda msgs: (prompts.append(msgs[0]["content"]) or "I could not find Atlantis on the map.\nQUESTION | where is Atlantis")
    r, prompt, _ = ask(package, live, "What's the weather in Atlantis?")
    assert 'no place called "Atlantis" was found' in prompt
    assert not any(t.startswith("weather:") for t in r.meta["tools"])  # no fallback to the route forecast
    assert r.meta["topic"] is None  # the mission weather topic is not marked covered
    assert not [x for x in r.records if x["kind"] == "request"]  # a map miss is not an open question for command


def test_facility_search_after_a_map_miss_asks_instead_of_using_the_base(package, live):
    r, prompt, urls = ask(package, live, "Where are the nearest pharmacies to Atlantis?")
    assert not any("amenity=" in u for u in urls)
    assert "Ask which town to search around" in prompt


def test_mission_issues_question_naming_a_place_keeps_its_topic(package, live):
    r, prompt, urls = ask(package, live, "What are the mission issues in Eilat?")
    assert r.meta["topic"] == "mission issues" and not urls


@pytest.mark.parametrize("text", ["Weather for the whole route", "Weather at six pm"])
def test_route_and_time_phrases_are_not_geocoded(package, live, text):
    r, prompt, urls = ask(package, live, text)
    assert not any("geocoding" in u or "search?q=" in u for u in urls)


@pytest.mark.parametrize("text", [
    "What's the weather at Silver Dawn and near Granite?",
    "Weather at Ra ven and Gran ite",
    "Weather at Car ter",
    "Weather at SD zero one",
    "Weather in Alfa exercise area",
    "Weather in Sector Delta",       # another mission's private place
    "Weather at Blue Horizon",       # another mission's name
    "Weather in Port Calder",        # the fictional mission's city
    "Weather at Bluehorizon",        # joined
    "Weather at Danielcarter",
    "Weather at Raben",              # one sound changed
    "Weather at Alfaarea",
    "Weather at Maya",               # short exact crew names
    "Weather at Leah",
])
def test_sensitive_terms_and_spoken_variants_are_never_sent_out(package, live, text):
    r, prompt, urls = ask(package, live, text)
    assert not any("geocoding" in u or "search?q=" in u for u in urls), urls


def test_fictional_mission_makes_no_live_calls(make_package, deps):
    pkg = make_package("m4")
    deps.get = Mock(side_effect=AssertionError("no live call on a fictional mission"))
    opened = engine.handle_turn("This is Lantern.", NADIA, "civil-call", pkg, [], [], deps)
    deps.llm.side_effect = None
    deps.llm.return_value = "Not in the approved picture."
    engine.handle_turn("What's the weather in Tel Aviv and the nearest pharmacy?", NADIA, "civil-call", pkg, opened.records, [], deps)
    deps.get.assert_not_called()


@pytest.mark.parametrize("text,places", [
    ("What is the weather in Tel Aviv right now?", ["Tel Aviv"]),
    ("Weather in New York in three hours", ["New York"]),
    ("nearest hospital to me", []),
    ("whats the wind like over the target", []),
    ("weather at Ben Gurion Airport tomorrow morning", ["Ben Gurion Airport"]),
])
def test_place_phrases(text, places):
    assert engine.place_phrases(text) == places


def test_wanted_time():
    now = datetime(2026, 11, 23, 22, tzinfo=timezone.utc)
    assert engine.wanted_time("tomorrow at 6 pm", now) == (1, "18:00", None)
    assert engine.wanted_time("tonight", now) == (0, "21:00", None)
    assert engine.wanted_time("in three hours", now) == (1, "01:00", 3)


def test_relative_hours_use_the_forecast_place_clock():
    d = {"utc_offset_seconds": -8 * 3600, "current": {"time": "2026-11-23T14:00", "weather_code": 0, "temperature_2m": 15},
         "hourly": {"time": ["2026-11-23T%02d:00" % h for h in range(24)], "weather_code": [0] * 24, "wind_speed_10m": [5] * 24,
                    "wind_direction_10m": [0] * 24, "wind_gusts_10m": [5] * 24, "visibility": [20000] * 24, "temperature_2m": [15] * 24}}
    w = engine.live_weather({"name": "Los Angeles", "lat": 34.05, "lon": -118.24}, None, lambda u: d, 0, 3,
                            datetime(2026, 11, 23, 22, tzinfo=timezone.utc))
    assert w["at"] == "17:00"


def test_live_lookups_stop_at_the_turn_budget(package, live, monkeypatch):
    deps, records, prompts = live
    clock = [1000.0]
    monkeypatch.setattr(engine.time, "monotonic", lambda: clock[0])

    def slow(url):
        clock[0] += 2.5  # every live request takes 2.5 s
        return fake_get(url)

    deps.get = Mock(side_effect=slow)
    r, prompt, urls = ask(package, live, "Weather in Netanya tomorrow and the nearest pharmacy to Netanya?")
    assert 1 <= len(urls) <= 3  # 0, 2.5, 5.0 s; a fourth request would start past the 6 s budget


def test_older_package_without_the_blocklist_makes_no_free_text_lookups(package, live):
    package.pop("sensitive_hashes")
    r, prompt, urls = ask(package, live, "What's the weather in Netanya?")
    assert not any("geocoding" in u or "search?q=" in u for u in urls)


def test_package_blocklist_is_hashes_only(package):
    blob = " ".join(package["sensitive_hashes"]).lower()
    assert "horizon" not in blob and "raven" not in blob and all(len(h) == 16 for h in package["sensitive_hashes"])


@pytest.mark.parametrize("text", ["Weather for departure and arrival?", "Weather at thirteen hundred"])
def test_event_and_time_phrases_keep_the_mission_weather_topic(package, live, text):
    r, prompt, urls = ask(package, live, text)
    assert not any("geocoding" in u or "search?q=" in u for u in urls)
    assert r.meta["topic"] == "weather" and any(t.startswith("weather:") for t in r.meta["tools"])


def test_distance_after_a_miss_does_not_fall_back_to_the_base(package, live):
    r, prompt, _ = ask(package, live, "How far is Eilat from Atlantis?")
    where = [l for l in prompt.splitlines() if l.startswith("Map (")]
    assert where and all("kilometers" not in l for l in where)  # no distance to the base instead of Atlantis


def test_facility_near_a_private_place_does_not_search_the_base(package, live):
    r, prompt, urls = ask(package, live, "Where is the nearest pharmacy to Alpha range?")
    assert not any("amenity=" in u for u in urls)


def test_relative_hours_for_a_mission_place_use_its_clock(package, live, monkeypatch):
    deps, records, prompts = live
    deps.now = lambda: datetime(2026, 11, 23, 22, tzinfo=timezone.utc)
    real = fake_get
    deps.get = Mock(side_effect=lambda u: dict(real(u), utc_offset_seconds=7200) if u.startswith("https://api.open-meteo.com/") else real(u))
    r, prompt, urls = ask(package, live, "Weather at Eilat in three hours?")
    assert "(hourly model) at 03:00" in prompt  # 22:00 UTC + 3 h on Eilat's UTC+2 clock


def test_everyday_weather_words_trigger_the_live_lookup(package, live):
    r, prompt, urls = ask(package, live, "Is it raining in Netanya right now?")
    assert "weather:Netanya" in r.meta["tools"]


def test_a_live_claim_without_a_lookup_is_never_spoken(package, live):
    deps, records, prompts = live
    deps.llm.side_effect = lambda msgs: "The live model shows Paris with light rain, 11 degrees."
    r, prompt, urls = ask(package, live, "Tell me something about Paris")
    assert "live model" not in r.reply and "could not get live data" in r.reply


def test_package_with_an_old_hash_format_makes_no_free_text_lookups(package, live):
    package["sensitive_v"] = 1
    r, prompt, urls = ask(package, live, "What's the weather in Netanya?")
    assert not any("geocoding" in u or "search?q=" in u for u in urls)


@pytest.mark.parametrize("text,topic", [("What are the hot issues on this mission?", "mission issues")])
def test_everyday_words_without_a_place_are_not_weather(package, live, text, topic):
    r, prompt, urls = ask(package, live, text)
    assert not urls and r.meta["topic"] == topic


def test_take_off_is_an_event_not_a_place(package, live):
    r, prompt, urls = ask(package, live, "Weather at take-off")
    assert not any("geocoding" in u for u in urls) and r.meta["topic"] == "weather"


def test_place_names_are_not_read_as_times():
    assert engine.wanted_time("Weather at Sevenoaks")[1] is None


def test_facility_anchor_is_the_place_after_the_facility_word(package, live):
    r, prompt, urls = ask(package, live, "Where is the nearest pharmacy to Alpha range from Eilat?")
    assert not any("amenity=" in u for u in urls) and "Ask which town" in prompt


def test_live_claim_guard_checks_evidence_by_type(package, live):
    deps, records, prompts = live
    deps.llm.side_effect = lambda msgs: "The live model shows Paris with light rain, 11 degrees."
    r, prompt, urls = ask(package, live, "Any pharmacies near Beersheba?")  # map evidence only
    assert "could not get live data" in r.reply


def test_truthful_outage_statement_is_kept(package, live):
    deps, records, prompts = live
    deps.llm.side_effect = lambda msgs: "Per the official forecast, haze at 19:15. The live weather model is unavailable right now."
    deps.get = Mock(side_effect=TimeoutError("down"))
    r, prompt, urls = ask(package, live, "What's the weather going to be?")
    assert "official forecast" in r.reply


def test_production_getter_gets_the_remaining_budget(package, live, monkeypatch):
    deps, records, prompts = live
    seen = []

    class Resp:
        def __init__(self, url):
            self.body = __import__("json").dumps(fake_get(url)).encode()
        def read(self, n=-1):
            b, self.body = self.body, b""
            return b
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False

    def urlopen(req, timeout):
        seen.append(timeout)
        return Resp(req.full_url)

    monkeypatch.setattr(engine.urllib.request, "urlopen", urlopen)
    deps.get = engine.http_get_json
    engine.handle_turn("What's the weather in Netanya tomorrow?", DANIEL, "live-call", package, records, [], deps)
    assert seen and all(0.2 <= t <= 3.5 for t in seen)


@pytest.mark.parametrize("text", ["Weather at Mayah", "Weather at Lea"])
def test_short_names_one_letter_off_are_blocked(package, live, text):
    r, prompt, urls = ask(package, live, text)
    assert not any("geocoding" in u or "search?q=" in u for u in urls)


def test_hot_issues_in_a_place_stay_mission_issues(package, live):
    r, prompt, urls = ask(package, live, "What are the hot issues in Eilat?")
    assert not urls and r.meta["topic"] == "mission issues"


def test_facility_request_sends_only_its_anchor(package, live):
    r, prompt, urls = ask(package, live, "Nearest pharmacy to Alpha range from Netanya")
    assert not urls


def test_unusable_anchor_is_not_replaced(package, live):
    r, prompt, urls = ask(package, live, "Nearest pharmacy to 123 Main Street from Eilat")
    assert not any("amenity=" in u for u in urls)


def test_incomplete_weather_is_a_failure_not_clear_skies():
    with pytest.raises(ValueError):
        engine.live_weather({"name": "X", "lat": 1, "lon": 1}, None, lambda u: {"current": {}})


def test_late_response_is_rejected(monkeypatch):
    clock = [0.0]
    monkeypatch.setattr(engine.time, "monotonic", lambda: clock[0])

    class Resp:
        def read(self, n=-1):
            clock[0] += 5  # one blocking read that ends past the deadline
            return b"" if clock[0] > 5 else b"{}"
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False

    monkeypatch.setattr(engine.urllib.request, "urlopen", lambda req, timeout: Resp())
    with pytest.raises(TimeoutError):
        engine.http_get_json("https://api.open-meteo.com/x", timeout=3.5)


def test_weather_follow_up_without_a_weather_word(package, live):
    deps, records, prompts = live
    first = engine.handle_turn("What's the weather in Netanya?", DANIEL, "live-call", package, records, [], deps)
    r = engine.handle_turn("How about in Eilat tomorrow?", DANIEL, "live-call", package, records + first.records, [], deps)
    assert "weather:Eilat" in r.meta["tools"]


REAL_PLACES = ("London Paris Berlin Madrid Rome Athens Vienna Prague Warsaw Lisbon Dublin Amsterdam Zurich Bern Oslo Moscow Istanbul "
               "Cairo Amman Beirut Dubai Tokyo Sydney Toronto Chicago Boston Miami Larnaca Limassol Antalya Aqaba Netanya Herzliya Hadera "
               "Nahariya Tiberias Nazareth Afula Karmiel Ashdod Ashkelon Sderot Netivot Ofakim Dimona Arad Rehovot Holon Modiin Lod Ramla "
               "Yavne Caesarea Masada Sodom Porto Portland Hebron Jenin Nablus Krakow Sofia Riga Tbilisi").split()


def test_real_places_are_not_over_blocked(package):
    hashes = set(package["sensitive_hashes"])
    assert [p for p in REAL_PLACES if engine.is_sensitive(p, hashes)] == []
