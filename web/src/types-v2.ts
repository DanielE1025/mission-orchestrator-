/** Shared v2 API types (see docs/API-V2.md). */

export type DocType =
  | 'MISSION_ORDER'
  | 'CREW_ASSIGNMENT'
  | 'ROUTE_TARGET'
  | 'THREAT_ASSESSMENT'
  | 'WEATHER_FORECAST'
  | 'AIRCRAFT_STATUS'
  | 'COMMS_PLAN';

export interface Issue {
  level: 'error' | 'warning' | 'info';
  message: string;
  field?: string;
}

export interface DocItem {
  id: string;
  filename: string;
  type: DocType | 'UNKNOWN';
  typeSource: 'header' | 'filename' | 'manual' | 'none';
  title: string;
  missionId: string | null;
  version: string | null;
  classification: string | null;
  uploadedAt: string;
  size: number;
  status: 'ok' | 'warning' | 'error';
  issues: Issue[];
  extracted: Record<string, string>;
  preview: string;
}

export interface CheckItem {
  id: string;
  label: string;
  status: 'ok' | 'warning' | 'error' | 'missing';
  detail?: string;
}

export interface Readiness {
  score: number;
  total: number;
  level: 'ready' | 'warnings' | 'blocked';
  checks: CheckItem[];
}

export interface MissionSummary {
  id: string;
  name: string;
  takeoff: string | null;
  reportTime: string | null;
  base: { name: string; lat: number | null; lon: number | null };
  commander: string | null;
}

export interface Published {
  version: number;
  at: string;
  missionId: string;
  docCount: number;
  crewCount: number;
}

export interface Weather {
  ok: boolean;
  source: 'Open-Meteo';
  fetchedAt: string;
  location: string;
  validFor: string | null;
  summary: string;
  tempC?: number;
  windKt?: number;
  windDirDeg?: number;
  gustKt?: number;
  visibilityKm?: number;
  cloudPct?: number;
  precipMm?: number;
  error?: string;
}

export interface Person {
  serviceNo: string;
  rank: string;
  firstName: string;
  lastName: string;
  role: string;
  unit: string;
  qualifications: string[];
  civilianPhone: string | null;
  operationalPhone: string | null;
}

export interface Contact {
  name: string;
  function: string;
  phone: string;
  notes: string;
}

export type Line = 'operational' | 'civilian' | 'unknown';

export interface MissionPayload {
  mission: MissionSummary | null;
  readiness: Readiness;
  published: Published | null;
  draftChanged: boolean;
  weather: Weather | null;
}

export interface DocumentsPayload {
  docs: DocItem[];
  required: DocType[];
}

export interface DirectoryPayload {
  people: Person[];
  contacts: Contact[];
  source: string;
  loadedAt: string;
}