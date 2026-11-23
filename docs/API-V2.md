# v2 contract: server API, data formats (shared by Claude = server/flow, Cursor = web UI, Codex = demo data)

All UI text is English, LTR (`<html lang="en" dir="ltr">`). Existing endpoints (`/api/state`, `/api/stream`, `/api/calls`, `/api/decisions`, `/api/reset`) stay; writes still need header `X-MBC-Console: 1`.

## Types
```ts
type DocType = 'MISSION_ORDER'|'CREW_ASSIGNMENT'|'ROUTE_TARGET'|'THREAT_ASSESSMENT'|'WEATHER_FORECAST'|'AIRCRAFT_STATUS'|'COMMS_PLAN';
// required for readiness: all except COMMS_PLAN (recommended)
interface Issue { level: 'error'|'warning'|'info'; message: string; field?: string }
interface DocItem {
  id: string; filename: string; type: DocType|'UNKNOWN'; typeSource: 'header'|'filename'|'manual'|'none';
  title: string; missionId: string|null; version: string|null; classification: string|null;
  uploadedAt: string; size: number; status: 'ok'|'warning'|'error';
  issues: Issue[]; extracted: Record<string, string>;   // e.g. {"Takeoff":"18:30","Commander":"Lt Col Ron Mitchell"}
  preview: string;                                       // first ~600 chars of text
}
interface CheckItem { id: string; label: string; status: 'ok'|'warning'|'error'|'missing'; detail?: string }
interface Readiness { score: number; total: number; level: 'ready'|'warnings'|'blocked'; checks: CheckItem[] }
interface MissionSummary { id: string; name: string; takeoff: string|null; reportTime: string|null;
  base: { name: string; lat: number|null; lon: number|null }; commander: string|null }
interface Published { version: number; at: string; missionId: string; docCount: number; crewCount: number }
interface Weather { ok: boolean; source: 'Open-Meteo'; fetchedAt: string; location: string; validFor: string|null;
  summary: string; tempC?: number; windKt?: number; windDirDeg?: number; gustKt?: number;
  visibilityKm?: number; cloudPct?: number; precipMm?: number; error?: string }
interface Person { serviceNo: string; rank: string; firstName: string; lastName: string; role: string; unit: string;
  qualifications: string[]; civilianPhone: string|null; operationalPhone: string|null }
interface Contact { name: string; function: string; phone: string; notes: string }
type Line = 'operational'|'civilian'|'unknown';
```

## Endpoints (new)
| Method | Path | Body / result |
|---|---|---|
| GET | `/api/mission` | `{ mission: MissionSummary|null, readiness: Readiness, published: Published|null, draftChanged: boolean, weather: Weather|null }` |
| GET | `/api/documents` | `{ docs: DocItem[], required: DocType[] }` |
| POST | `/api/documents` | multipart, field `files` (1..n; .md .txt .csv .pdf .docx, ≤5 MB each) → `{ docs: DocItem[] }` (the new items) |
| PATCH | `/api/documents/:id` | `{ type: DocType }` (manual type override) → `DocItem` |
| DELETE | `/api/documents/:id` | 204 |
| POST | `/api/mission/publish` | `{ force?: boolean }` → `Published`; 409 `{ error, readiness }` when level is `blocked` and not forced |
| POST | `/api/mission/clear` | removes all uploaded docs (draft only; published stays until next publish) |
| GET | `/api/directory` | `{ people: Person[], contacts: Contact[], source: string, loadedAt: string }` (PINs are never sent) |
| POST | `/api/weather/refresh` | → `Weather` |
| POST | `/api/calls` | existing body + `line?: Line` (default `operational`) |

SSE `/api/stream` adds events `mission` (same shape as GET /api/mission) and `documents` (same as GET /api/documents).
`/api/state` crew members get `line?: Line` (line of the latest call) and `access?: 'full'|'logistics'|'none'`.
Before anything is published, `/api/state` roster is empty and the dashboard shows an empty state that links to Mission Documents.

## Upload formats (demo package follows these; the parser also tolerates missing headers)
Markdown / text documents start with a header block (one `Key: value` per line, before the first blank line after the title):
```
# Mission Order: Operation Silver Dawn
Document type: MISSION_ORDER
Mission ID: SD-01
Version: 3
Classification: UNCLASSIFIED // EXERCISE // SIM
Audience: pilot, navigator, commander
```
Body uses `## Section` headings; key facts as `- Key: value` bullets where useful (they appear in `extracted`).
MISSION_ORDER must have bullets: `Mission name`, `Takeoff`, `Report time`, `Base`, `Base coordinates` (`lat, lon`), `Mission commander`.

CREW_ASSIGNMENT is CSV:
`mission_id,service_no,position,aircraft,callsign,report_time,formation_lead,notes`
position ∈ `pilot|navigator|commander|standby_pilot|standby_navigator`; `formation_lead` ∈ `yes|no`; standby rows have `report_time` = latest arrival time.

Built-in reference (shipped in `data/reference/`, loaded at startup, not uploaded):
- `personnel.csv`: `service_no,rank,first_name,last_name,role,unit,qualifications,civilian_phone,operational_phone` (qualifications `;`-separated, phones E.164-ish `+1-555-01xx-xxxx` fictional)
- `contacts.csv`: `name,function,phone,notes`
- `pins.local.json` (git-ignored): `{ "<service_no>": "<4-digit PIN>" }`

## Crew keys (unchanged, the flow depends on them)
pilot/navigator of aircraft NNN → `P-NNN` / `N-NNN`; commander → `CMD-0`; standby → `SP-1`, `SN-1` (second standby of a role → `-2`).
