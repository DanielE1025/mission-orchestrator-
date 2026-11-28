# Jeen Defense. — Video walkthrough (presenter)

Product label everywhere: **Jeen Defense.** (with the period). The UI never shows callsigns; use the **Presenter card** below when placing calls.

Console: `zsh scripts/run.sh` → [http://127.0.0.1:4310](http://127.0.0.1:4310). Voice requires Jeen Talk configured in `../mbc-console-grok/.env`.

## Before recording

1. Load demo documents on each mission (**Mission documents** → **Load demo documents**).
2. Select the mission you will demo in the sidebar (marks **Agent live** and publishes that package).
3. If a prior test left channel state, **Operations** → **Reset mission**.

## Walkthrough — one beat per feature

| # | Moment | What to show / say |
|---|--------|-------------------|
| 1 | **Select mission** | Sidebar: pick M1 / M2 / M3. Toast: agent context switched; only that mission’s data is in the voice agent. |
| 2 | **Mission documents** | Upload or demo load; readiness pill (ready / incomplete). Mention publish happens on activate. |
| 3 | **Intel & live data** | Weather grid (Open-Meteo), route map + hospitals, **Similar past missions** (last activity + security incidents), automated checks, logistics block. |
| 4 | **Call crew — identification** | **Operations** → **Start call** → pick **Simulated caller ID** (operational line). Answer opening line question; give callsign when asked. |
| 5 | **Briefing order** | Accept topics in order: **mission briefing** → **weather** → **mission issues** (console progress chips mirror this). |
| 6 | **Civilian line** | Same crew, **civilian** line: logistics/contacts only; no full tactical briefing (try asking for route details). |
| 7 | **Wrong callsign** | Operational line, deliberately wrong callsign, then correct one — or hear “not assigned to the active mission” if callsign belongs to another mission. |
| 8 | **Impersonation** | Verified as one crew member, then claim to be another — engine should reject. |
| 9 | **Standby flow** | Active crew requests standby (during call or via channel); **Command inbox** shows request → **Approve** → **Call up** standby from their card with operational line → standby reports **ETA**. |
| 10 | **Late ETA** | If ETA is late, inbox **Accept late arrival** → call standby again; arrival logged, briefing offered. |
| 11 | **Mid-call mission switch** | With M1 active, caller uses another mission’s callsign → not assigned. Switch sidebar to M2, activate; old mission callsign no longer valid until that mission is active. |
| 12 | **Reset mission** | **Reset mission** clears Langflow channel `m03f-<mid>-bus` for a clean take. |

Optional angles: **unknown** caller line; commander-only issues (commander callsign vs line crew); M1 superseded weather doc under `missions/m1/extra/` for versioning story on documents page.

## Presenter card

Callsigns and which **simulated line** to choose in the call menu (**operational** = full briefing, **civilian** = personal phone). Ryan Hayes (M1) has **civilian only** on file.

### M1 — Operation Silver Dawn (SD-01)

| Name | Role | Callsign | Phone line |
|------|------|----------|------------|
| Capt. Daniel Carter | pilot | Raven | operational or civilian |
| Capt. Maya Brooks | navigator | Comet | operational or civilian |
| Capt. Ethan Cole | pilot | Bishop | operational or civilian |
| Lt. Ryan Hayes | navigator | Tango | **civilian only** |
| Lt Col Ron Mitchell | commander | Lighthouse | operational or civilian |
| Capt. Nora Adler | standby navigator | Willow | operational or civilian |
| Capt. Grant Ross | standby pilot | Granite | operational or civilian |

### M2 — Operation Desert Lifeline (DL-02)

| Name | Role | Callsign | Phone line |
|------|------|----------|------------|
| Maj. Leah Navarro | pilot | Falcon | operational or civilian |
| Capt. Jonah Reyes | copilot | Atlas | operational or civilian |
| MSgt Dana Price | loadmaster | Ember | operational or civilian |
| Lt Col Sarah Klein | commander | Harbor | operational or civilian |
| Capt. Owen Hart | standby copilot | Cedar | operational or civilian |

### M3 — Operation Blue Horizon (BH-03)

| Name | Role | Callsign | Phone line |
|------|------|----------|------------|
| Capt. Noah Grant | pilot | Orca | operational or civilian |
| Lt. Ella Moss | copilot | Pike | operational or civilian |
| SSgt Ben Avery | hoist operator | Marlin | operational or civilian |
| Maj. Rachel Stone | commander | Beacon | operational or civilian |
| Lt. Sam Ortiz | standby copilot | Drift | operational or civilian |

## Scripted checks (optional)

```zsh
.venv/bin/python scripts/talk_tests.py
.venv/bin/python scripts/demo_questions.py          # engine path (Langflow /run)
.venv/bin/python scripts/demo_questions.py --talk   # end to end through Jeen Talk
```

Reports from `demo_questions.py` land in `data/reports/`.