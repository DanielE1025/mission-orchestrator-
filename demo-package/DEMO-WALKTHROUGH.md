# Agent 03 · Mission Briefing Companion: demo walkthrough (v2, English)

About 8 minutes. Everything is fictional exercise data (EXERCISE // SIM). PINs are on the [presenter card](PRESENTER-CARD.md) only; they never appear on screen.

## Before the demo (presenter, 5 minutes)
1. Start the console: `zsh scripts/run-live.sh` → open http://127.0.0.1:4310.
2. Mission Documents → **Clear draft**. Operations → **Reset demo** (clears the command channel `mbc-console-bus` only).
3. Keep `demo-package/` open in Finder for drag and drop. Allow pop-ups for 127.0.0.1 and the microphone.

## Act 1: the administrator prepares the mission (2 minutes)
1. **Personnel Directory.** "This is built-in reference data, maintained centrally: 15 people with service numbers, civilian and operational phones, unit contacts and standing procedures. Note one person has no operational phone on file. PINs are enrolled server-side and never shown."
2. **Mission Documents.** Drag in `upload/01-mission-order.md` and `upload-extra/02-crew-assignment-v1-with-error.csv`.
   - The type and mission are detected from the document header. The draft crew assignment shows errors: an unknown service number and a missing report time. Readiness is **Blocked**.
3. Drag in the clean `upload/02-crew-assignment.csv`: it supersedes the draft; the **Mission crew** table shows all 7 people matched to the directory, with phones and PIN status.
4. Drag in the rest: `03` to `07` (optionally `upload-pdf/04-threat-assessment.pdf` instead of the `.md` to show PDF intake), plus `upload-extra/05-weather-forecast-v1-superseded.md` to show versioning (v1 is marked superseded by v2) and `upload-extra/99-unrelated-memo.md` (caught: wrong mission SD-09, no type). Remove the memo.
5. Point at **Live weather (Open-Meteo)**: fetched automatically for the base coordinates and takeoff time in the mission order; labelled as a model snapshot, the weather officer's forecast stays official.
6. Readiness turns **Ready** → **Publish to agent**. "The agent can now brief only from this package; the dashboard is built from it."

## Act 2: the integrated picture (1.5 minutes)
Operations shows three layers, and says where each fact comes from:
- **Internal reference** (unit systems, maintained centrally): personnel, fleet register, airfields, airspace bookings / NOTAMs, operating limits, crew duty & rest, qualifications, procedures (page *Reference data*).
- **Mission documents** (uploaded for this mission): the published package, version and time.
- **External live data** (free, public): Open-Meteo weather at takeoff, time on target, landing and the alternate, sunset and desert dust; OpenStreetMap hospitals and airfields near the route (Overpass).
Point at **Mission risks**, where the sources are fused:
- *Critical, command only:* Lt. Ryan Hayes, night currency lapses at 20:00 before the 20:50 landing, and 11.8 duty hours against a 10-hour limit (internal records). That's the reason for a standby call-up.
- *Warning:* aircraft 255 lands at night (sunset from Open-Meteo) with a landing light inoperative (fleet register); the alternate's runway is shortened by works during the landing window (NOTAM).
- *Info:* the Alpha range booking fits time on target with a 16-minute margin.
**Exercise inject (SIM):** press *Haze over Alpha*. The risk list gains "visibility 3.5 km, abort criterion", the agent's package is republished automatically, and from the next turn the agent briefs it (labelled as an exercise inject). Clear the inject afterwards.
The **mission map** (OpenStreetMap) shows the route, target area, alternate, and nearest hospitals and airfields from OSM.

## Act 3: the aircrew member calls in (3 minutes)
1. On Daniel Carter's card: **Start call → Operational line (SIM)**.
   - Agent: "Hi Daniel, this is Mission Command. This is urgent. I see you're calling from your operational phone. Is that correct?" → "Yes." → "Please say your four-digit PIN." → PIN.
   - "Who am I flying with, and when is takeoff?" → Maya Brooks, aircraft 241, Silver 1, takeoff 18:30.
   - "What's the weather at the target?" → quotes forecast **version 2** (which replaced version 1): haze at Alpha from 19:15, visibility down to 4 km.
2. "My navigator Maya isn't feeling well. Tell the commander I recommend a replacement." → "I've sent a readiness alert to Mission Command…". **Console:** the request appears in the inbox within seconds, with standby Nora Adler suggested.
3. Ask "Anything I should know about my aircraft and the landing?" as Ethan (aircraft 255) to hear the fused risk: night landing + landing light + alternate runway works.
4. Optionally end with "End the briefing" → "We still have… End anyway?" → "Yes" → short close, the call ends itself.

## Act 4: command decides, the standby is called up (2 minutes)
1. In the inbox press **Approve**. It shows as approved only once the decision is recorded on the channel (about 10 s).
2. **Call Nora Adler** (call-up): "This is an urgent call-up… calling from your operational phone. Is that correct?" → "Yes" → her PIN → "You've been called up… What time will you get there?" → "Five oh five." → "Great. I've logged 17:05. See you at the base." **Console:** Nora "Confirmed arrival 17:05"; Maya "Replaced".
3. Call Daniel again (operational): "Update from Mission Command: Captain Nora Adler confirmed arrival at the base at 17:05." Ask "Summary please" for the four-part summary.

## Act 4b: the commander asks for the risk picture
Call Ron Mitchell (commander, PIN on the card): "What should I worry about before takeoff?" → Hayes currency and duty time (critical, command only), haze at Alpha vs the 5 km abort criterion, then the decision needed (waiver or standby).

## Act 5: security on the identification path (1 minute)
1. Daniel, **Civilian line**: confirm "Yes", PIN → logistics only (report 17:00, squadron briefing room). "Can you brief me on the route?" → "I can't discuss mission details on this line. Call back from your operational phone."
2. Talking point: caller ID can be spoofed, so recognising the number only *identifies*; the PIN *authenticates*; the line type *authorizes* how much is said. This is enforced in the briefing flow's data (separate need-to-know packages per line), not by the voice agent's goodwill.

## If something goes wrong
- PIN not recognized: say the four digits again, slowly, in one breath.
- Request not in the inbox after 30 s: check the live log; ask once more ("Please tell the commander").
- Readiness blocked: the checklist names the failing item.
- Two failures in a row: restore the stable Hebrew demo (snapshots/stable-2026-11-22/README.md).
