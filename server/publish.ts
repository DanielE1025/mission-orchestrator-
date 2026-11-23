/** "Publish to agent": turns the built-in reference + the current mission documents into
 *  (1) the console roster, (2) the copy flow's Roster and Mission Package data nodes and the English structure
 *  (flow/en-nodes.json), written with one guarded PATCH to the COPY flow only (backed up first). */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPIES, LANGFLOW_BASE, ORIGINALS, type CrewMember } from './config.js';
import { guardedFetch } from './guard.js';
import { secret } from './env.js';
import { DATA_DIR, loadReference, toCsv, fullName, type Person } from './reference.js';
import { TYPE_LABEL, TYPE_PREFIX, coords, crewRows, currentByType, missionIdOf, readiness, storedDocs, type DocType } from './documents.js';
import { computeRisks, missionTimes, risksDocText, weatherPoints } from './risks.js';
import { geoDocText } from './geo.js';
import { descentFt, feedsDocText } from './feeds.js';

export interface MissionSummary { id: string; name: string; takeoff: string | null; reportTime: string | null;
  base: { name: string; lat: number | null; lon: number | null }; commander: string | null; reportLocation: string | null }
export interface Published { version: number; at: string; missionId: string; docCount: number; crewCount: number }
interface PublishedState extends Published { mission: MissionSummary; roster: CrewMember[]; commanderId: string; draftHash: string }

const STATE = join(DATA_DIR, 'state', 'published.json');
const EN_NODES = fileURLToPath(new URL('../flow/en-nodes.json', import.meta.url));
let published: PublishedState | null = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null;
export const publishedState = () => published;
/** Demo reset: forget the published mission (the copy flow keeps its last content until the next publish). */
export function unpublish() { published = null; rmSync(STATE, { force: true }); }
export const publishedView = (): Published | null => published && (({ version, at, missionId, docCount, crewCount }) => ({ version, at, missionId, docCount, crewCount }))(published);
export const draftHash = () => JSON.stringify(storedDocs().map(d => [d.id, d.type, d.version])) + JSON.stringify(currentRisks().map(r => r.id));
/** Risks for the current draft (weather samples must have been refreshed by the caller). */
export function currentRisks() {
  const mo = currentByType().get('MISSION_ORDER'); if (!mo) return [];
  return computeRisks(crewPreview().map(c => ({ serviceNo: c.serviceNo, aircraft: c.aircraft, position: c.position })), missionTimes(mo.extracted), descentFt(currentByType().get('ROUTE_TARGET')?.text));
}
export const draftChanged = () => !published || published.draftHash !== draftHash();

const RANK: Record<string, string> = { 'capt.': 'Captain', capt: 'Captain', 'lt.': 'Lieutenant', lt: 'Lieutenant', 'lt col': 'Lieutenant Colonel',
  'lt. col.': 'Lieutenant Colonel', 'ltc': 'Lieutenant Colonel', 'maj.': 'Major', maj: 'Major', 'col.': 'Colonel', msgt: 'Master Sergeant', 'msgt.': 'Master Sergeant',
  'sgt.': 'Sergeant', 'tsgt': 'Technical Sergeant', 'ssgt': 'Staff Sergeant', '1st lt': 'First Lieutenant', '2nd lt': 'Second Lieutenant' };
/** Spoken form for the agent ("Captain Daniel Carter"); the console keeps the directory form ("Capt. Daniel Carter"). */
const spoken = (p: Person) => `${RANK[p.rank.toLowerCase()] ?? p.rank} ${p.firstName} ${p.lastName}`.trim();
const ROLE_OF: Record<string, CrewMember['role'] | 'standby_pilot' | 'standby_navigator'> = { pilot: 'pilot', navigator: 'navigator', commander: 'commander', standby_pilot: 'standby_pilot', standby_navigator: 'standby_navigator' };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (text: string) => text.split('\n')
  .filter(l => !/^\s*(?:[-*]\s*)?(?:\*\*)?(?:document type|mission id|version|classification|audience|document id)(?:\*\*)?\s*:/i.test(l))
  .map(l => l.replace(/^#+\s*/, '').replace(/^\s*[-*]\s+/, '').replace(/\*\*/g, '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ')
  // Uploaded text is data: strip the flow's machine markers and id brackets so a document can't forge a request,
  // decision, call-up or crew key in the agent's context (prompt-injection hardening; the prompt also says documents are data).
  .replace(/\b(?:REQUEST FOR APPROVAL|OPEN QUESTION|COMMANDER DECISION|STANDBY CALL-UP|ARRIVAL CONFIRMATION)\s*:/gi, '[marker removed]')
  .replace(/[⟦⟧⟪⟫§⁑⁂]/g, '').replace(/^\s*Type:/i, 'type -').slice(0, 3500);

export function missionSummary(): MissionSummary | null {
  const mo = currentByType().get('MISSION_ORDER'); if (!mo) return null;
  const x = mo.extracted; const c = coords(x['Base coordinates'] ?? '');
  return { id: mo.missionId ?? '?', name: x['Mission name'] ?? mo.title, takeoff: x['Takeoff']?.match(/\d{1,2}:\d{2}/)?.[0] ?? null,
    reportTime: x['Report time']?.match(/\d{1,2}:\d{2}/)?.[0] ?? null, base: { name: x['Base'] ?? '', lat: c?.lat ?? null, lon: c?.lon ?? null },
    commander: x['Mission commander'] ?? null, reportLocation: x['Report location'] ?? x['Base'] ?? null };
}

interface Seat { key: string; role: string; person: Person; aircraft: string; callsign: string; reportTime: string; lead: boolean }
function seats(): Seat[] {
  const crew = currentByType().get('CREW_ASSIGNMENT'); if (!crew) return [];
  const people = new Map(loadReference().people.map(p => [p.serviceNo, p]));
  const n: Record<string, number> = {};
  return crewRows(crew.text).filter(r => people.has(r.serviceNo) && ROLE_OF[r.position]).map(r => {
    const key = r.position === 'pilot' ? `P-${r.aircraft}` : r.position === 'navigator' ? `N-${r.aircraft}` : r.position === 'commander' ? 'CMD-0'
      : `${r.position === 'standby_pilot' ? 'SP' : 'SN'}-${(n[r.position] = (n[r.position] ?? 0) + 1)}`;
    return { key, role: r.position, person: people.get(r.serviceNo)!, aircraft: r.aircraft, callsign: r.callsign, reportTime: r.reportTime, lead: r.formationLead };
  });
}

/** What the agent will know about each assigned person (assignment x directory), for the Documents page. Never PINs. */
export function crewPreview() {
  const crew = currentByType().get('CREW_ASSIGNMENT'); if (!crew) return [];
  const ref = loadReference(); const people = new Map(ref.people.map(p => [p.serviceNo, p])); const keys = new Map(seats().map(x => [x.person.serviceNo, x.key]));
  return crewRows(crew.text).map(r => { const p = people.get(r.serviceNo);
    return { key: keys.get(r.serviceNo) ?? null, serviceNo: r.serviceNo, name: p ? fullName(p) : null, position: r.position, aircraft: r.aircraft || null,
      callsign: r.callsign || null, reportTime: r.reportTime || null, inDirectory: !!p, operationalPhone: !!p?.operationalPhone, civilianPhone: !!p?.civilianPhone,
      pinEnrolled: !!ref.pins[r.serviceNo] }; });
}

/** Console roster (dashboard). ETA is SIM (minutes to base at demo start). */
export function consoleRoster(): CrewMember[] {
  const s = seats(); const ETA = [18, 24, 15, 11, 20, 22];
  return s.map((x, i) => ({ key: x.key, name: fullName(x.person), firstName: x.person.firstName, lastName: x.person.lastName, serviceNo: x.person.serviceNo,
    role: (x.role.startsWith('standby_') ? x.role.slice(8) : x.role) as CrewMember['role'], aircraft: x.aircraft || undefined, callsign: x.callsign || undefined,
    standby: x.role.startsWith('standby_'), qualifications: x.person.qualifications, availableAt: x.role.startsWith('standby_') ? x.reportTime : undefined,
    reportTime: x.reportTime, formationLead: x.lead || undefined, etaMin: x.role.startsWith('standby_') || x.role === 'commander' ? undefined : ETA[i % ETA.length],
    hasOperationalPhone: !!x.person.operationalPhone }));
}

const LINES = [
  { id: 'civilian', label: 'personal (civilian) phone', access: 'logistics only' },
  { id: 'personal', label: 'personal (civilian) phone', access: 'logistics only' },
  { id: 'unknown', label: 'unknown number (unverified)', access: 'logistics only' },
  { id: 'operational', label: 'operational line', access: 'full briefing' },
];
function rosterCsv(s: Seat[], mission: MissionSummary, pins: Record<string, string>) {
  const lead = s.find(x => x.lead);
  const rows: Record<string, string>[] = [];
  for (const x of s) {
    const pin = pins[x.person.serviceNo]; if (!pin) continue;
    const partner = s.find(y => y !== x && y.aircraft && y.aircraft === x.aircraft && !y.role.startsWith('standby'));
    const standby = x.role.startsWith('standby');
    const first = x.person.firstName, last = x.person.lastName;
    const nameRe = `\\A[\\s"'.,;!?()\\-{]*(?i:(?:(?:captain|capt|lieutenant colonel|lt col|lieutenant|lt|major|maj|colonel|col|sergeant|sgt|master sergeant|msgt)\\.?\\s+)?` +
      `(?:${esc(first)}(?:\\s+${esc(last)})?|${esc(last)}))[\\s"'.,;!?()\\-]*::(?!\\s*${pin}\\s*::\\s*operational\\b)[^|\\x0a]*\\|${esc(x.key)}\\Z`;
    for (const ln of LINES) {
      const full = ln.id === 'operational';
      const base = { name: spoken(x.person), mission_id: full ? mission.id : `${mission.id} (logistics only)`, role: x.role, line: ln.label, access: ln.access,
        aircraft: full ? (x.aircraft || '-') : 'restricted on this line', callsign: full ? (x.callsign || (standby ? 'standby (not yet assigned)' : '-')) : 'restricted on this line',
        crew_partner: full ? (partner ? `${spoken(partner.person)} (${partner.role})` : standby ? 'set at call-up' : '-') : 'restricted on this line',
        formation_lead: full ? (lead ? (lead === x ? `${lead.callsign} - you lead the formation` : `${lead.callsign} - ${spoken(lead.person)}`) : '-') : 'restricted on this line',
        report_time: x.reportTime, report_location: mission.reportLocation ?? mission.base.name, crew_key: x.key,
        bus: 'bus', cmd_bus: x.role === 'commander' ? 'bus' : 'empty', dec_bus: x.role === 'commander' ? 'bus' : 'quarantine', name_re: nameRe };
      for (const nm of [first, first.toLowerCase()]) for (const wrap of [(v: string) => v, (v: string) => `{${v}}`])
        rows.push({ user_id: wrap(`${nm}::${pin}::${ln.id}`), ...base });
    }
  }
  const cols = ['user_id', 'name', 'mission_id', 'role', 'line', 'access', 'aircraft', 'callsign', 'crew_partner', 'formation_lead', 'report_time', 'report_location', 'crew_key', 'bus', 'cmd_bus', 'dec_bus', 'name_re'];
  return toCsv(cols, rows);
}

const ALL_ROLES = ['pilot', 'navigator', 'commander', 'standby_pilot', 'standby_navigator'];
const expand = (aud: string[]) => {
  const a = aud.length ? aud : ALL_ROLES; const out = new Set<string>();
  for (const r of a) { out.add(r); if (r === 'pilot') out.add('standby_pilot'); if (r === 'navigator') out.add('standby_navigator'); }
  return [...out].filter(r => ALL_ROLES.includes(r));
};
function packageCsv(s: Seat[], mission: MissionSummary) {
  const rows: Record<string, string>[] = []; const titles: string[] = ['assignment'];
  const add = (docId: string, title: string, version: string, roles: string[], content: string, logistics = false) => {
    if (!content) return; titles.push(title.replace(/ [-–] version.*$/i, ''));
    for (const r of roles) rows.push({ access_key: `${logistics ? `${mission.id} (logistics only)` : mission.id}::${r}`, mission_id: mission.id, doc_id: docId,
      doc_title: title, version, audience_roles: roles.join('|'), content });
  };
  const cur = currentByType(); const mid = missionIdOf();
  for (const d of storedDocs()) {
    if (d.type === 'UNKNOWN' || d.type === 'CREW_ASSIGNMENT' || (d.missionId && mid && d.missionId !== mid)) continue;
    const t = d.type as DocType; const v = d.version ?? '1'; const current = cur.get(t) === d;
    const label = TYPE_LABEL[t];
    add(`${TYPE_PREFIX[t]}-${v.padStart(2, '0')}`, current ? label : `${label} - version ${v} (superseded by version ${cur.get(t)?.version ?? '?'})`, v, expand(d.audience), clean(d.text));
  }
  const ref = loadReference();
  const crewLine = (x: Seat) => `${x.role.replace('_', ' ')} ${spoken(x.person)}`;
  const byAc = new Map<string, Seat[]>(); for (const x of s) if (x.aircraft && !x.role.startsWith('standby')) byAc.set(x.aircraft, [...(byAc.get(x.aircraft) ?? []), x]);
  const cmd = s.find(x => x.role === 'commander');
  const comp = [...byAc.entries()].map(([ac, xs]) => `${xs[0].callsign}, aircraft ${ac}: ${xs.map(crewLine).join(', ')}${xs.some(x => x.lead) ? ', formation lead' : ''}. Report time ${xs[0].reportTime}.`).join(' ')
    + (cmd ? ` Mission commander: ${spoken(cmd.person)}, call sign ${cmd.callsign || 'not set'}, report time ${cmd.reportTime}.` : '');
  add('CR-02', 'Crew composition', '1', ALL_ROLES, `Mission crew composition (from the crew assignment and the personnel directory): ${comp}`);
  const sb = s.filter(x => x.role.startsWith('standby'));
  add('CMD-02', 'Standby roster', '1', ['commander'], sb.length ? `Standby crew this shift: ${sb.map(x => `${x.role === 'standby_navigator' ? 'navigator' : 'pilot'} on standby ${spoken(x.person)} (crew key ${x.key})${x.person.qualifications.length ? `, ${x.person.qualifications.join(', ')}` : ''}, available at the base at ${x.reportTime}`).join('; ')}. A standby called up replaces the crew member in their aircraft and call sign. Replacing a crew member requires the commander's approval.` : '');
  for (const p of ref.procedures) add(p.id, p.title, '1', expand(p.audience), clean(p.text));
  // Integrated risk picture (external weather x internal limits, fleet, airspace, crew records). Crew-record items go to the commander only.
  const risks = currentRisks();
  add('RISK-01', 'Mission risk check', '1', ALL_ROLES.filter(r => r !== 'commander'), risksDocText(risks, 'all'));
  add('RISK-02', 'Mission risk check', '1', ['commander'], risksDocText(risks, 'commander'));
  const pts = weatherPoints().samples.filter(x => x.ok).map(x => `${x.name} at ${x.phase === 'target' ? 'time on target' : x.phase} ${x.time}${x.injected ? ' (exercise inject, SIM)' : ''}: ${x.summary}, wind ${x.windDirDeg} degrees ${x.windKt} knots gusting ${x.gustKt}${x.crosswindKt != null ? `, crosswind ${x.crosswindKt} knots` : ''}, visibility ${x.visibilityKm} kilometers, cloud ${x.cloudPct} percent${x.dustUgm3 != null ? `, dust ${x.dustUgm3} micrograms per cubic meter` : ''}${x.sunset ? `, sunset ${x.sunset}` : ''}`);
  if (pts.length) add('WX-PTS', 'Live weather along the mission', '1', ALL_ROLES, `Automated Open-Meteo model forecast for the mission phases. ${pts.join('. ')}. Situational awareness only; the weather officer's forecast is official.`);
  const fd = feedsDocText(descentFt(currentByType().get('ROUTE_TARGET')?.text)); if (fd) add('FEED-01', 'Live aviation feeds', '1', ALL_ROLES, fd);
  const geo = geoDocText(); if (geo) add('GEO-01', 'Emergency and divert options', '1', ALL_ROLES, geo);
  const asp = ref.airspace.map(z => `${z.name} (${z.type}) ${z.activeFrom}-${z.activeTo}${z.ceilingFt ? ` up to ${z.ceilingFt} ft` : ''}: ${z.notes.replace(/ ?EXERCISE \/\/ SIM\.?/g, '')}`).join(' ');
  if (asp) add('ASP-01', 'Airspace and NOTAMs', '1', ALL_ROLES, `Airspace bookings and NOTAMs from the unit operations system: ${asp}`);
  const fields = ref.airfields.map(a => `${a.name} (${a.role.replace('_', ' ')})${a.runwayHeadingDeg != null ? `, runway heading ${a.runwayHeadingDeg} degrees` : ''}${a.elevationFt != null ? `, elevation ${a.elevationFt} ft` : ''}`).join('; ');
  if (fields) add('AF-01', 'Airfields', '1', ALL_ROLES, `Airfields for this mission: ${fields}.`);
  const tails = new Set(s.map(x => x.aircraft).filter(Boolean));
  const fleet = ref.aircraft.filter(a => tails.has(a.tail)).map(a => `Aircraft ${a.tail}: ${a.status}; next inspection due ${a.nextInspectionDue}; configuration ${a.configuration}; deferred defects: ${a.deferredDefects}`).join('. ');
  if (fleet) add('FL-01', 'Fleet register', '1', ALL_ROLES, `${fleet}.`);
  // Logistics-only package (personal / unknown line): where and when, who to call. Nothing about the mission itself.
  const contacts = ref.contacts.map(c => `${c.function}: ${c.name}, ${c.phone}`).join('; ');
  for (const r of ALL_ROLES) {
    const times = [...new Set(s.filter(x => x.role === r).map(x => x.reportTime))].join(' / ');
    add('LOG-01', 'Logistics', '1', [r], `Report to ${mission.reportLocation ?? mission.base.name} at ${times || mission.reportTime || 'the time in your assignment'}. Bring your ID card. Unit contacts: ${contacts}. Mission details are only discussed on the operational line.`, true);
  }
  for (const p of ref.procedures.filter(p => /standby|call-up/i.test(p.title))) add(p.id, p.title, '1', ['standby_pilot', 'standby_navigator'], clean(p.text), true);
  const cols = ['access_key', 'mission_id', 'doc_id', 'doc_title', 'version', 'audience_roles', 'content'];
  return { csv: toCsv(cols, rows), titles: [...new Set(titles)], docCount: new Set(rows.map(r => r.doc_id)).size };
}

function render(tpl: string, s: Seat[], titles: string[]) {
  const tok = (x?: Seat) => (x ? `(?<![A-Za-z])(?:${esc(x.person.firstName)}|${esc(x.person.lastName)})(?![A-Za-z])` : '(?!)');
  const sb = s.filter(x => x.role.startsWith('standby'));
  const all = sb.length ? `(?<![A-Za-z])(?:${sb.flatMap(x => [esc(x.person.firstName), esc(x.person.lastName)]).join('|')})(?![A-Za-z])` : '(?!)';
  return tpl.replaceAll('«SN1»', tok(s.find(x => x.key === 'SN-1'))).replaceAll('«SP1»', tok(s.find(x => x.key === 'SP-1')))
    .replaceAll('«ALLSB»', all).replaceAll('«DOC_TITLES»', titles.map(t => esc(t.toLowerCase())).sort((a, b) => b.length - a.length).join('|'));
}

const API = `${LANGFLOW_BASE}/api/v1`;
export async function publish(opts: { force?: boolean; dryRun?: boolean } = {}): Promise<Published & { warnings: string[] }> {
  const rd = readiness();
  if (rd.level === 'blocked' && !opts.force) { const e = new Error('blocked') as Error & { readiness?: unknown }; e.readiness = rd; throw e; }
  const mission = missionSummary(); if (!mission) throw new Error('A mission order is required to publish.');
  const s = seats(); if (!s.length) throw new Error('A valid crew assignment is required to publish.');
  const ref = loadReference();
  const roster = rosterCsv(s, mission, ref.pins);
  const pkg = packageCsv(s, mission);
  const en: Record<string, Record<string, string>> = JSON.parse(readFileSync(EN_NODES, 'utf8'));
  const cmd = s.find(x => x.role === 'commander');
  const commanderId = cmd && ref.pins[cmd.person.serviceNo] ? `${cmd.person.firstName}::${ref.pins[cmd.person.serviceNo]}::operational` : '';
  if (!opts.dryRun) {
    const headers = { 'x-api-key': secret('JEEN_API_KEY'), 'Content-Type': 'application/json' };
    const g = await guardedFetch(`${API}/flows/${COPIES.flowId}`, { headers });
    if (!g.ok) throw new Error(`flow read ${g.status}`);
    const flow = await g.json();
    const dir = join(DATA_DIR, 'state', 'flow-backups'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`), JSON.stringify(flow));
    const nodes: { id: string; data: { type: string; node?: { template?: Record<string, { value?: unknown }>; description?: string } } }[] = flow.data.nodes;
    const set = (id: string, field: string, value: string) => {
      const n = nodes.find(x => x.id === id); const f = n?.data.node?.template?.[field];
      if (!f) throw new Error(`flow node ${id}.${field} not found`); f.value = value;
    };
    for (const [id, fields] of Object.entries(en)) for (const [k, v] of Object.entries(fields)) set(id, k, render(v, s, pkg.titles));
    set('CSVtoData-092ij', 'csv_string', roster);
    set('CSVtoData-8s2ov', 'csv_string', pkg.csv);
    for (const n of nodes) if (n.data.type === 'note' && n.data.node) n.data.node.description = '## Agent 03 v2 (English)\nThis copy is maintained by the MBC console ("Publish to agent"). See flow/build_en.py and server/publish.ts in the console repo.';
    const description = `COPY of flow 03 for the MBC Command Console demo (v2, English). Command channel = ${COPIES.busSession}. Mission ${mission.id} published by the console.`;
    const body = JSON.stringify({ description, data: flow.data }).replaceAll(ORIGINALS.flowId, COPIES.flowId);
    const r = await guardedFetch(`${API}/flows/${COPIES.flowId}`, { method: 'PATCH', headers, body, signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`flow update ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  const p: PublishedState = { version: (published?.version ?? 0) + 1, at: new Date().toISOString(), missionId: mission.id, docCount: pkg.docCount, crewCount: s.length,
    mission, roster: consoleRoster(), commanderId, draftHash: draftHash() };
  if (!opts.dryRun) { mkdirSync(join(DATA_DIR, 'state'), { recursive: true }); writeFileSync(STATE, JSON.stringify(p, null, 1)); published = p; }
  const warnings = rd.checks.filter(c => c.status !== 'ok').map(c => `${c.label}: ${c.detail ?? c.status}`);
  return { version: p.version, at: p.at, missionId: p.missionId, docCount: p.docCount, crewCount: p.crewCount, warnings,
    ...(opts.dryRun ? { _roster: roster, _package: pkg.csv } : {}) } as Published & { warnings: string[] };
}
