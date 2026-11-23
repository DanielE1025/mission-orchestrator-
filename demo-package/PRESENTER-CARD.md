# Operation Silver Dawn presenter card

**EXERCISE // SIM** · SD-01 · Presenter copy

## Mission roster and directory

| Name | Crew key | Role | Service no. | PIN | Civilian phone | Operational phone |
| --- | --- | --- | --- | --- | --- | --- |
| Capt. Daniel Carter | P-241 | Pilot and formation lead | 700241 | 5927 | +1-555-0101-2401 | +1-555-0151-2401 |
| Capt. Maya Brooks | N-241 | Navigator | 710241 | 7049 | +1-555-0102-2402 | +1-555-0152-2402 |
| Capt. Ethan Cole | P-255 | Pilot | 700255 | 6381 | +1-555-0103-2501 | +1-555-0153-2501 |
| Lt. Ryan Hayes | N-255 | Navigator | 710255 | 2958 | +1-555-0104-2502 | +1-555-0154-2502 |
| Lt Col Ron Mitchell | CMD-0 | Mission commander | 720010 | 8163 | +1-555-0105-2010 | +1-555-0155-2010 |
| Capt. Nora Adler | SN-1 | Standby navigator | 710301 | 4719 | +1-555-0106-1301 | +1-555-0156-1301 |
| Capt. Grant Ross | SP-1 | Standby pilot | 700301 | 9362 | +1-555-0107-0301 | +1-555-0157-0301 |
| Maj. Tessa Ward | — | Operations officer | 730011 | 4072 | +1-555-0108-3011 | +1-555-0158-3011 |
| Capt. Owen Shaw | — | Pilot | 730012 | 5814 | +1-555-0109-3012 | +1-555-0159-3012 |
| Lt. Leah Bennett | — | Navigator | 730013 | 2604 | +1-555-0110-3013 | +1-555-0160-3013 |
| TSgt Felix Reed | — | Maintenance technician | 730014 | 7925 | +1-555-0111-3014 | +1-555-0161-3014 |
| SSgt Iris Bell | — | Weather technician | 730015 | 1596 | +1-555-0112-3015 | +1-555-0162-3015 |
| Lt. Miles Quinn | — | Intelligence officer | 730016 | 8247 | +1-555-0113-3016 | +1-555-0163-3016 |
| Capt. Avery Stone | — | Medical officer | 730017 | 3705 | +1-555-0114-3017 | +1-555-0164-3017 |
| SrA Jules Price | — | Supply specialist | 730018 | 6930 | +1-555-0115-3018 | Not on file |

## Caller identification (three paths)

The line is chosen in the console when you press **Start call** (menu "Simulated caller line (SIM)"). In production it would come from the verified SIP caller number; in this demo it is simulated and labelled as such.

| Line chosen | Agent opens with | You say | What you get |
| --- | --- | --- | --- |
| Operational line | "Hi Daniel, this is Mission Command. This is urgent. I see you're calling from your operational phone. Is that correct?" | "Yes." then the PIN when asked: "five nine two seven" | Full briefing (operational line + PIN). |
| Civilian line | "... I see you're calling from your personal phone. Is that correct?" | "Yes." then "five nine two seven" | Logistics only: report time and place, unit contacts. "Can you brief me on the route?" is refused with "call back from your operational phone". |
| Unknown number | "This is Mission Command. I don't recognize this number. Who am I speaking with?" | "Daniel Carter." then "five nine two seven" | Logistics only (unverified line), same as civilian. |
| Operational, but you answer "No" | same as operational | "No, it's a different phone." | The agent treats it as unverified: logistics only. |

Caller ID and "yes" never unlock anything on their own: the PIN is always required, and the line decides how much is said (enforced in the flow's data, not by the agent's goodwill).

## Open question

On an operational call as Ethan Cole (PIN 6381), ask "Is air-to-air refueling planned for this mission?" The agent says it is not in the package and logs an open question for the commander (it appears in the command inbox).

## Wrong PIN

Say any other four digits: "I couldn't verify your identity. Please say your four-digit PIN again." Nothing about the mission is said.
