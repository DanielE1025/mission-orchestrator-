/** Mission-specific documents: upload, text extraction, type detection, validation and the readiness checklist. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DATA_DIR, loadReference, parseCsv, fullName, type Person } from './reference.js';

export type DocType = 'MISSION_ORDER' | 'CREW_ASSIGNMENT' | 'ROUTE_TARGET' | 'THREAT_ASSESSMENT' | 'WEATHER_FORECAST' | 'AIRCRAFT_STATUS' | 'COMMS_PLAN';
export const DOC_TYPES: DocType[] = ['MISSION_ORDER', 'CREW_ASSIGNMENT', 'ROUTE_TARGET', 'THREAT_ASSESSMENT', 'WEATHER_FORECAST', 'AIRCRAFT_STATUS', 'COMMS_PLAN'];
export const REQUIRED: DocType[] = DOC_TYPES.filter(t => t !== 'COMMS_PLAN');
export const TYPE_LABEL: Record<DocType, string> = {
  MISSION_ORDER: 'Mission order', CREW_ASSIGNMENT: 'Crew assignment', ROUTE_TARGET: 'Route and target', THREAT_ASSESSMENT: 'Threat assessment',
  WEATHER_FORECAST: 'Weather forecast', AIRCRAFT_STATUS: 'Aircraft and ground crew', COMMS_PLAN: 'Communications plan',
};
export const TYPE_PREFIX: Record<DocType, string> = { MISSION_ORDER: 'MO', CREW_ASSIGNMENT: 'CR', ROUTE_TARGET: 'RT', THREAT_ASSESSMENT: 'TH',
  WEATHER_FORECAST: 'WX', AIRCRAFT_STATUS: 'AC', COMMS_PLAN: 'CM' };
export interface Issue { level: 'error' | 'warning' | 'info'; message: string; field?: string }
export interface DocItem {
  id: string; filename: string; type: DocType | 'UNKNOWN'; typeSource: 'header' | 'filename' | 'manual' | 'none';
  title: string; missionId: string | null; version: string | null; classification: string | null;
  uploadedAt: string; size: number; status: 'ok' | 'warning' | 'error'; issues: Issue[]; extracted: Record<string, string>; preview: string;
}
interface Stored extends Omit<DocItem, 'status' | 'issues' | 'preview'> { text: string; audience: string[]; parseIssues: Issue[] }
export interface CheckItem { id: string; label: string; status: 'ok' | 'warning' | 'error' | 'missing'; detail?: string }
export interface Readiness { score: number; total: number; level: 'ready' | 'warnings' | 'blocked'; checks: CheckItem[] }
export interface CrewRow { missionId: string; serviceNo: string; position: string; aircraft: string; callsign: string; reportTime: string; formationLead: boolean; notes: string }

const DIR = join(DATA_DIR, 'missions', 'current');
const INDEX = join(DIR, 'index.json');
const load = (): Stored[] => (existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, 'utf8')) : []);
const save = (docs: Stored[]) => { mkdirSync(DIR, { recursive: true }); writeFileSync(INDEX, JSON.stringify(docs, null, 1)); };
let docs: Stored[] = load();

/* ---------- text extraction ---------- */
export async function extractText(filename: string, buf: Buffer): Promise<string> {
  const ext = filename.toLowerCase().split('.').pop();
  if (ext === 'pdf') {
    const { extractText: pdf, getDocumentProxy } = await import('unpdf');
    const doc = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await pdf(doc, { mergePages: true });
    return String(text);
  }
  if (ext === 'docx') {
    const mammoth = await import('mammoth');
    return (await mammoth.extractRawText({ buffer: buf })).value;
  }
  return buf.toString('utf8').replace(/^﻿/, '');
}

/* ---------- parsing ---------- */
const HEADER_KEYS: Record<string, string> = { 'document type': 'type', 'mission id': 'missionId', 'version': 'version', 'classification': 'classification', 'audience': 'audience' };
function headerOf(text: string) {
  const out: Record<string, string> = {};
  for (const line of text.split('\n').slice(0, 25)) {
    const m = line.match(/^\s*(?:[-*]\s*)?(?:\*\*)?([A-Za-z ]{2,20}?)(?:\*\*)?\s*:\s*(.+?)\s*$/);
    if (m && HEADER_KEYS[m[1].toLowerCase()]) out[HEADER_KEYS[m[1].toLowerCase()]] = m[2].replace(/\*\*/g, '').trim();
    if (/^##\s/.test(line)) break;
  }
  return out;
}
function detectType(filename: string, text: string, header: Record<string, string>): { type: DocType | 'UNKNOWN'; source: Stored['typeSource'] } {
  const h = (header.type ?? '').toUpperCase().replace(/[\s-]+/g, '_');
  if ((DOC_TYPES as string[]).includes(h)) return { type: h as DocType, source: 'header' };
  const f = filename.toLowerCase(); const first = text.split('\n')[0]?.toLowerCase() ?? '';
  if (/service_no/.test(first) && /position/.test(first)) return { type: 'CREW_ASSIGNMENT', source: 'filename' };
  const rules: [DocType, RegExp][] = [['MISSION_ORDER', /mission[-_ ]?order|\bopord\b/], ['CREW_ASSIGNMENT', /crew[-_ ]?assign|roster/],
    ['ROUTE_TARGET', /route|target/], ['THREAT_ASSESSMENT', /threat/], ['WEATHER_FORECAST', /weather|forecast|\bwx\b/],
    ['AIRCRAFT_STATUS', /aircraft|ground[-_ ]?crew|maintenance/], ['COMMS_PLAN', /comms|communication|frequenc/]];
  for (const [t, re] of rules) if (re.test(f)) return { type: t, source: 'filename' };
  return { type: 'UNKNOWN', source: 'none' };
}
const bullets = (text: string) => {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/^\s*[-*]\s+(?:\*\*)?([A-Z][A-Za-z /()&'-]{1,40}?)(?:\*\*)?\s*:\s*(.+?)\s*$/gm)) if (!(m[1] in out)) out[m[1].trim()] = m[2].replace(/\*\*/g, '').trim();
  return out;
};
const HHMM = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/;
export function crewRows(text: string): CrewRow[] {
  return parseCsv(text).map(r => ({ missionId: r.mission_id ?? '', serviceNo: r.service_no ?? '', position: (r.position ?? '').toLowerCase(), aircraft: r.aircraft ?? '',
    callsign: r.callsign ?? '', reportTime: r.report_time ?? '', formationLead: /^(yes|y|true|1)$/i.test(r.formation_lead ?? ''), notes: r.notes ?? '' }));
}
export const POSITIONS = ['pilot', 'navigator', 'commander', 'standby_pilot', 'standby_navigator'];

export async function addDocument(filename: string, buf: Buffer): Promise<DocItem> {
  const parseIssues: Issue[] = [];
  let text = '';
  try { text = await extractText(filename, buf); } catch (e) { parseIssues.push({ level: 'error', message: `Could not read the file (${(e as Error).message.slice(0, 80)})` }); }
  if (!text.trim() && !parseIssues.length) parseIssues.push({ level: 'error', message: 'No text could be extracted (a scanned PDF needs OCR first).' });
  const header = headerOf(text);
  const { type, source } = detectType(filename, text, header);
  const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? filename.replace(/\.[^.]+$/, '').replace(/^[0-9]+[-_ ]*/, '').replace(/[-_]+/g, ' ');
  let missionId = header.missionId ?? null;
  const extracted: Record<string, string> = {};
  if (type === 'CREW_ASSIGNMENT') {
    const rows = crewRows(text);
    const ids = [...new Set(rows.map(r => r.missionId).filter(Boolean))];
    missionId = missionId ?? (ids.length === 1 ? ids[0] : null);
    if (ids.length > 1) parseIssues.push({ level: 'error', message: `Rows belong to several missions: ${ids.join(', ')}` });
    extracted['Rows'] = String(rows.length);
    for (const p of POSITIONS) { const n = rows.filter(r => r.position === p).length; if (n) extracted[p.replace('_', ' ').replace(/^./, c => c.toUpperCase())] = String(n); }
  } else Object.assign(extracted, bullets(text));
  if (!missionId) { const m = text.match(/\b(?:mission|operation)\s+(?:id\s*)?:?\s*([A-Z]{2,4}-[0-9]{2,3})\b/i) ?? text.match(/\b([A-Z]{2}-[0-9]{2})\b/); if (m) missionId = m[1]; }
  const s: Stored = { id: randomUUID(), filename: filename.slice(0, 120), type, typeSource: source, title, missionId, version: header.version ?? null,
    classification: header.classification ?? null, uploadedAt: new Date().toISOString(), size: buf.length, extracted, text,
    audience: (header.audience ?? '').split(/[,;|]/).map(x => x.trim().toLowerCase()).filter(Boolean), parseIssues };
  mkdirSync(join(DIR, 'files'), { recursive: true });
  writeFileSync(join(DIR, 'files', `${s.id}-${filename.replace(/[^A-Za-z0-9._-]/g, '_')}`), buf);
  docs.push(s); save(docs);
  return listDocuments().docs.find(d => d.id === s.id)!;
}
export function setType(id: string, type: DocType) {
  const d = docs.find(x => x.id === id); if (!d) return null;
  d.type = type; d.typeSource = 'manual'; save(docs); return listDocuments().docs.find(x => x.id === id)!;
}
export function removeDocument(id: string) { const n = docs.length; docs = docs.filter(d => d.id !== id); save(docs); return docs.length !== n; }
export function clearDocuments() { docs = []; rmSync(DIR, { recursive: true, force: true }); save(docs); }
export const storedDocs = () => docs;

/* ---------- validation ---------- */
const vnum = (v: string | null) => Number((v ?? '').match(/[0-9]+/)?.[0] ?? 0);
/** Current doc per type = highest version (ties: latest upload); others of the same type are superseded. */
export function currentByType() {
  const m = new Map<DocType, Stored>();
  for (const d of docs) if (d.type !== 'UNKNOWN') {
    const c = m.get(d.type);
    if (!c || vnum(d.version) > vnum(c.version) || (vnum(d.version) === vnum(c.version) && d.uploadedAt > c.uploadedAt)) m.set(d.type, d);
  }
  return m;
}
export function missionIdOf(): string | null { return currentByType().get('MISSION_ORDER')?.missionId ?? null; }
const MO_FIELDS = ['Mission name', 'Takeoff', 'Report time', 'Base', 'Base coordinates', 'Mission commander'];

function crewIssues(d: Stored, people: Map<string, Person>): Issue[] {
  const rows = crewRows(d.text); const out: Issue[] = [];
  if (!rows.length) return [{ level: 'error', message: 'No crew rows found (expected CSV columns mission_id, service_no, position, aircraft, callsign, report_time, formation_lead, notes).' }];
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    const at = `Row ${i + 2}`; const p = people.get(r.serviceNo);
    if (!POSITIONS.includes(r.position)) out.push({ level: 'error', message: `${at}: unknown position "${r.position}"`, field: 'position' });
    if (!p) out.push({ level: 'error', message: `${at}: service no. ${r.serviceNo || '(empty)'} is not in the personnel directory`, field: 'service_no' });
    if (seen.has(r.serviceNo)) out.push({ level: 'error', message: `${at}: ${r.serviceNo} is assigned twice`, field: 'service_no' });
    seen.add(r.serviceNo);
    if (!HHMM.test(r.reportTime)) out.push({ level: 'error', message: `${at}: ${p ? fullName(p) : r.serviceNo} has no valid report time`, field: 'report_time' });
    if ((r.position === 'pilot' || r.position === 'navigator') && (!r.aircraft || !r.callsign)) out.push({ level: 'error', message: `${at}: aircraft and callsign are required for ${r.position}s` });
    if (p && !p.operationalPhone) out.push({ level: 'warning', message: `${fullName(p)} has no operational phone on file: only logistics can be given by phone`, field: 'operational_phone' });
  });
  const leads = rows.filter(r => r.formationLead);
  if (leads.length !== 1) out.push({ level: 'warning', message: leads.length ? 'More than one formation lead' : 'No formation lead marked' });
  if (!rows.some(r => r.position === 'commander')) out.push({ level: 'error', message: 'No mission commander in the assignment' });
  for (const role of ['pilot', 'navigator']) if (rows.some(r => r.position === role) && !rows.some(r => r.position === `standby_${role}`))
    out.push({ level: 'warning', message: `No standby ${role}: a ${role} who drops out cannot be replaced` });
  for (const ac of new Set(rows.filter(r => r.aircraft && !r.position.startsWith('standby')).map(r => r.aircraft))) {
    const seats = rows.filter(r => r.aircraft === ac).map(r => r.position);
    if (!seats.includes('pilot') || !seats.includes('navigator')) out.push({ level: 'error', message: `Aircraft ${ac} needs both a pilot and a navigator` });
  }
  return out;
}
function issuesOf(d: Stored, cur: Map<DocType, Stored>, missionId: string | null, people: Map<string, Person>): Issue[] {
  const out: Issue[] = [...d.parseIssues];
  if (d.type === 'UNKNOWN') out.push({ level: 'warning', message: 'Document type not recognized. Choose the type so it can be used.' });
  if (!d.missionId) out.push({ level: 'warning', message: 'No mission ID found in the document header.' });
  else if (missionId && d.missionId !== missionId) out.push({ level: 'error', message: `Belongs to mission ${d.missionId}, not ${missionId}. It will not be published.` });
  if (d.type !== 'UNKNOWN' && cur.get(d.type) && cur.get(d.type) !== d) { const v = cur.get(d.type)!.version; out.push({ level: 'info', message: `Superseded by ${v ? `version ${v}` : 'a newer upload'}. Kept as history; the agent quotes only the current version.` }); }
  if (d.type === 'MISSION_ORDER') {
    for (const f of MO_FIELDS) if (!d.extracted[f]) out.push({ level: 'error', message: `Missing "${f}"`, field: f });
    if (d.extracted['Base coordinates'] && !coords(d.extracted['Base coordinates'])) out.push({ level: 'warning', message: 'Base coordinates are not "lat, lon": live weather is off', field: 'Base coordinates' });
    for (const f of ['Takeoff', 'Report time']) if (d.extracted[f] && !HHMM.test(d.extracted[f].split(/\s/)[0])) out.push({ level: 'error', message: `"${f}" must be HH:MM`, field: f });
  }
  if (d.type === 'CREW_ASSIGNMENT' && cur.get('CREW_ASSIGNMENT') === d) out.push(...crewIssues(d, people));
  if (!d.version && d.type !== 'CREW_ASSIGNMENT') out.push({ level: 'info', message: 'No version in the header (treated as version 1).' });
  return out;
}
export const coords = (s: string) => { const m = s.match(/(-?[0-9]{1,2}(?:\.[0-9]+)?)\s*[,;\s]\s*(-?[0-9]{1,3}(?:\.[0-9]+)?)/); return m ? { lat: +m[1], lon: +m[2] } : null; };

export function listDocuments(): { docs: DocItem[]; required: DocType[] } {
  const cur = currentByType(); const mid = missionIdOf();
  const people = new Map(loadReference().people.map(p => [p.serviceNo, p]));
  return { required: REQUIRED, docs: docs.map(d => {
    const issues = issuesOf(d, cur, mid, people);
    const status = issues.some(i => i.level === 'error') ? 'error' : issues.some(i => i.level === 'warning') ? 'warning' : 'ok';
    const { text, audience: _a, parseIssues: _p, ...rest } = d;
    return { ...rest, issues, status, preview: text.slice(0, 600) };
  }) };
}

export function readiness(): Readiness {
  const cur = currentByType(); const mid = missionIdOf(); const list = listDocuments().docs; const byId = new Map(list.map(d => [d.id, d]));
  const checks: CheckItem[] = [];
  const docCheck = (t: DocType, required: boolean) => {
    const d = cur.get(t); const item = d ? byId.get(d.id)! : undefined;
    const errs = item?.issues.filter(i => i.level === 'error') ?? []; const warns = item?.issues.filter(i => i.level === 'warning') ?? [];
    checks.push({ id: t, label: TYPE_LABEL[t] + (required ? '' : ' (recommended)'),
      status: !item ? (required ? 'missing' : 'warning') : errs.length ? 'error' : warns.length ? 'warning' : 'ok',
      detail: !item ? (required ? 'Not uploaded' : 'Not uploaded; comms questions will go to the commander') : errs[0]?.message ?? warns[0]?.message ?? `${item.filename}${item.version ? ` · v${item.version}` : ''}` });
  };
  for (const t of DOC_TYPES) docCheck(t, REQUIRED.includes(t));
  const wrong = list.filter(d => d.missionId && mid && d.missionId !== mid);
  checks.push({ id: 'MISSION_IDS', label: 'All documents belong to one mission', status: !mid ? 'missing' : wrong.length ? 'error' : 'ok',
    detail: !mid ? 'Needs the mission order' : wrong.length ? `${wrong.map(d => d.filename).join(', ')} belong${wrong.length === 1 ? 's' : ''} to another mission` : `Mission ${mid}` });
  const unknown = list.filter(d => d.type === 'UNKNOWN');
  if (unknown.length) checks.push({ id: 'UNKNOWN', label: 'Every document has a type', status: 'warning', detail: `${unknown.length} document${unknown.length > 1 ? 's' : ''} without a type` });
  const crew = cur.get('CREW_ASSIGNMENT');
  if (crew) {
    const people = new Map(loadReference().people.map(p => [p.serviceNo, p])); const rows = crewRows(crew.text);
    const missing = rows.filter(r => !people.has(r.serviceNo));
    checks.push({ id: 'DIRECTORY', label: 'Every assigned person is in the directory', status: missing.length ? 'error' : 'ok',
      detail: missing.length ? `Not found: ${missing.map(r => r.serviceNo || '(empty)').join(', ')}` : `${rows.length} people matched` });
    const noOp = rows.map(r => people.get(r.serviceNo)).filter((p): p is Person => !!p && !p.operationalPhone);
    checks.push({ id: 'PHONES', label: 'Operational phone on file for every crew member', status: noOp.length ? 'warning' : 'ok',
      detail: noOp.length ? `${noOp.map(fullName).join(', ')}: logistics only by phone` : 'Caller ID can identify every crew member' });
    const pins = loadReference().pins; const noPin = rows.filter(r => people.has(r.serviceNo) && !pins[r.serviceNo]);
    checks.push({ id: 'PINS', label: 'PIN enrolled for every crew member', status: noPin.length ? 'error' : 'ok',
      detail: noPin.length ? `${noPin.length} without a PIN: they cannot be verified` : 'Stored server-side, never shown' });
  }
  const ok = checks.filter(c => c.status === 'ok').length;
  const level = checks.some(c => c.status === 'error' || c.status === 'missing') ? 'blocked' : checks.some(c => c.status === 'warning') ? 'warnings' : 'ready';
  return { score: ok, total: checks.length, level, checks };
}
