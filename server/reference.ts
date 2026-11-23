/** Built-in reference data: personnel directory, unit contacts, standing procedures, PINs (server-only).
 *  Lives in data/reference/ and is loaded at startup; it is not uploaded per mission. */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = process.env.MBC_DATA_DIR ?? fileURLToPath(new URL('../data', import.meta.url));
export const REF_DIR = join(DATA_DIR, 'reference');

export interface Person { serviceNo: string; rank: string; firstName: string; lastName: string; role: string; unit: string;
  qualifications: string[]; civilianPhone: string | null; operationalPhone: string | null }
export interface Contact { name: string; function: string; phone: string; notes: string }
export interface Procedure { id: string; title: string; audience: string[]; text: string }
export interface Airfield { id: string; name: string; role: 'home' | 'alternate' | 'target_area' | string; lat: number; lon: number; runwayHeadingDeg: number | null; elevationFt: number | null; notes: string }
export interface Aircraft { tail: string; type: string; unit: string; status: string; lastInspection: string; nextInspectionDue: string; configuration: string; deferredDefects: string }
export interface Limit { id: string; parameter: string; appliesTo: string[]; phase: string[]; threshold: number; unit: string; severity: 'warning' | 'critical'; text: string }
export interface Airspace { id: string; name: string; type: string; activeFrom: string; activeTo: string; floorFt: number | null; ceilingFt: number | null; affects: string; notes: string }
export interface Duty { serviceNo: string; dutyStart: string | null; maxDutyHours: number; lastRestHours: number | null; notes: string }
export interface Qualification { serviceNo: string; qualification: string; expires: string; expiresAt: string | null; notes: string }
/** "today 20:00", "+30d", ISO date/time -> ISO timestamp (local time of the server). Relative values keep the demo data valid every day. */
export function resolveExpiry(v: string, now = new Date()): string | null {
  const s = v.trim(); let m;
  if ((m = s.match(/^today\s+(\d{1,2}):(\d{2})$/i))) { const d = new Date(now); d.setHours(+m[1], +m[2], 0, 0); return d.toISOString(); }
  if ((m = s.match(/^\+(\d+)d$/i))) { const d = new Date(now); d.setDate(d.getDate() + +m[1]); d.setHours(23, 59, 0, 0); return d.toISOString(); }
  const t = Date.parse(s); return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** RFC-4180-ish CSV (quotes, doubled quotes, commas and newlines inside quotes). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = []; let f = ''; let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(c => c.trim() !== '')) rows.push(row); row = []; }
    else f += ch;
  }
  row.push(f); if (row.some(c => c.trim() !== '')) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map(h => h.trim().toLowerCase());
  return body.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}
export const csvCell = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
export const toCsv = (cols: string[], rows: Record<string, string>[]) =>
  [cols.map(csvCell).join(','), ...rows.map(r => cols.map(c => csvCell(r[c] ?? '')).join(','))].join('\n') + '\n';

const read = (f: string) => (existsSync(join(REF_DIR, f)) ? readFileSync(join(REF_DIR, f), 'utf8') : '');
const phone = (v: string | undefined) => (v && v.trim() && !/^(n\/?a|none|-)$/i.test(v.trim()) ? v.trim() : null);

let cache: { people: Person[]; contacts: Contact[]; procedures: Procedure[]; pins: Record<string, string>; loadedAt: string;
  airfields: Airfield[]; aircraft: Aircraft[]; limits: Limit[]; qualifications: Qualification[]; airspace: Airspace[]; duty: Duty[] } | null = null;
export function loadReference(force = false) {
  if (cache && !force) return cache;
  const people = parseCsv(read('personnel.csv')).map(r => ({
    serviceNo: r.service_no, rank: r.rank, firstName: r.first_name, lastName: r.last_name, role: r.role, unit: r.unit,
    qualifications: (r.qualifications ?? '').split(';').map(x => x.trim()).filter(Boolean),
    civilianPhone: phone(r.civilian_phone), operationalPhone: phone(r.operational_phone),
  })).filter(p => p.serviceNo);
  const contacts = parseCsv(read('contacts.csv')).map(r => ({ name: r.name, function: r.function, phone: r.phone, notes: r.notes ?? '' }));
  let pins: Record<string, string> = {};
  try { pins = JSON.parse(read('pins.local.json') || '{}'); } catch { pins = {}; }
  const pdir = join(REF_DIR, 'procedures');
  const procedures: Procedure[] = existsSync(pdir) ? readdirSync(pdir).filter(f => /\.md$/i.test(f)).sort().map(f => {
    const text = readFileSync(join(pdir, f), 'utf8');
    const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? f.replace(/\.md$/i, '');
    const aud = text.match(/^Audience:\s*(.+)$/mi)?.[1] ?? 'pilot, navigator, commander, standby_pilot, standby_navigator';
    const id = text.match(/^Document ID:\s*(.+)$/mi)?.[1]?.trim() ?? f.replace(/\.md$/i, '').toUpperCase();
    return { id, title, audience: aud.split(/[,;|]/).map(x => x.trim().toLowerCase()).filter(Boolean), text };
  }) : [];
  const files = ['personnel.csv', 'contacts.csv'].filter(f => existsSync(join(REF_DIR, f)));
  const loadedAt = files.length ? new Date(Math.max(...files.map(f => statSync(join(REF_DIR, f)).mtimeMs))).toISOString() : new Date().toISOString();
  const num = (x: string | undefined) => (x && x.trim() !== '' && !Number.isNaN(+x) ? +x : null);
  const airfields = parseCsv(read('airfields.csv')).map(r => ({ id: r.id, name: r.name, role: r.role, lat: +r.lat, lon: +r.lon,
    runwayHeadingDeg: num(r.runway_heading_deg), elevationFt: num(r.elevation_ft), notes: r.notes ?? '' }));
  const aircraft = parseCsv(read('aircraft.csv')).map(r => ({ tail: r.tail, type: r.type, unit: r.unit, status: r.status, lastInspection: r.last_inspection,
    nextInspectionDue: r.next_inspection_due, configuration: r.configuration, deferredDefects: r.deferred_defects }));
  const limits = parseCsv(read('limits.csv')).map(r => ({ id: r.id, parameter: r.parameter, appliesTo: r.applies_to.split('|'), phase: r.phase.split('|'),
    threshold: +r.threshold, unit: r.unit, severity: (r.severity === 'critical' ? 'critical' : 'warning') as Limit['severity'], text: r.text }));
  const qualifications = parseCsv(read('qualifications.csv')).map(r => ({ serviceNo: r.service_no, qualification: r.qualification, expires: r.expires,
    expiresAt: resolveExpiry(r.expires ?? ''), notes: r.notes ?? '' }));
  const airspace = parseCsv(read('airspace.csv')).map(r => ({ id: r.id, name: r.name, type: r.type, activeFrom: r.active_from, activeTo: r.active_to,
    floorFt: num(r.floor_ft), ceilingFt: num(r.ceiling_ft), affects: r.affects, notes: r.notes ?? '' }));
  const duty = parseCsv(read('crew-duty.csv')).map(r => ({ serviceNo: r.service_no, dutyStart: resolveExpiry(r.duty_start ?? ''), maxDutyHours: num(r.max_duty_hours) ?? 10,
    lastRestHours: num(r.last_rest_hours), notes: r.notes ?? '' }));
  cache = { people, contacts, procedures, pins, loadedAt, airfields, aircraft, limits, qualifications, airspace, duty };
  return cache;
}
export const fullName = (p: Person) => `${p.rank} ${p.firstName} ${p.lastName}`.trim();
/** Directory view for the browser: never includes PINs. */
export function directoryView() {
  const r = loadReference();
  return { people: r.people, contacts: r.contacts, procedures: r.procedures.map(p => ({ id: p.id, title: p.title, audience: p.audience })),
    airfields: r.airfields, aircraft: r.aircraft, limits: r.limits, airspace: r.airspace, duty: r.duty,
    qualifications: r.qualifications.map(({ serviceNo, qualification, expiresAt, notes }) => ({ serviceNo, qualification, expiresAt, notes })),
    source: 'data/reference (built-in)', loadedAt: r.loadedAt };
}
/** Caller-ID lookup (SIM in the demo): number -> person + line type. Digits-only comparison. */
export function lookupNumber(num: string) {
  const d = (x: string | null) => (x ?? '').replace(/\D/g, '');
  const n = d(num); if (!n) return null;
  for (const p of loadReference().people) {
    if (d(p.operationalPhone) === n) return { person: p, line: 'operational' as const };
    if (d(p.civilianPhone) === n) return { person: p, line: 'civilian' as const };
  }
  return null;
}
