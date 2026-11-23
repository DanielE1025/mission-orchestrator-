# Operation Silver Dawn demo package

**EXERCISE // SIM** · SD-01

## Built-in reference

The console loads the personnel directory, contacts, and local PIN map from `data/reference/`. The corresponding setup fixtures are in [reference/](reference/).

- `personnel.csv` contains seven assigned crew members and eight additional unit members. Jules Price's operational phone is blank so the directory can show **Not on file**.
- `contacts.csv` contains six unit contacts.
- `pins.local.json` contains fictional PINs keyed by service number. Keep the runtime copy at `data/reference/pins.local.json` git-ignored. Keep the [presenter card](PRESENTER-CARD.md) at the presenter station.

## Upload order

In **Mission Documents**, upload the files for SD-01 in this order.

1. [Mission order](upload/01-mission-order.md)
2. [Crew assignment](upload/02-crew-assignment.csv)
3. [Route and target](upload/03-route-and-target.md)
4. [Threat assessment](upload/04-threat-assessment.md)
5. [Weather forecast](upload/05-weather-forecast.md)
6. [Aircraft and ground crew](upload/06-aircraft-and-ground-crew.md)
7. [Comms plan](upload/07-comms-plan.md)

Check readiness and select **Publish to agent**. The crew roster appears on the operations dashboard after publication. The uploaded forecast covers the exercise conditions for the 18:30 departure. A live weather snapshot, when available, uses the base coordinates from the mission order. For the PDF intake demo, substitute either copy in [upload-pdf/](upload-pdf/) in the corresponding upload slot.

## Validation demo

In step 2, start with [the draft crew assignment](upload-extra/02-crew-assignment-v1-with-error.csv). It includes service number `799999`, which the directory cannot resolve, and Maya Brooks has a blank report time. Replace that upload with the clean crew assignment before publishing.

Upload the [unrelated memo](upload-extra/99-unrelated-memo.md) to show an unrecognized document type and its reference to SD-09. Remove it from the SD-01 draft before publishing.

## Call demo

Use the [presenter card](PRESENTER-CARD.md) for the three caller-identification paths. To demonstrate a crew change, report that Maya is unwell, approve the navigator replacement in the command inbox, and call up Nora Adler. As Nora, confirm arrival at 17:05. Then reconnect as Daniel and ask for an update.
