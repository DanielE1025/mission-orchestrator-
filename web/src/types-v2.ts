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

export interface MissionCrewMember {
  key: string | null;
  serviceNo: string;
  name: string | null;
  position: string;
  aircraft: string | null;
  callsign: string | null;
  reportTime: string | null;
  inDirectory: boolean;
  operationalPhone: boolean;
  civilianPhone: boolean;
  pinEnrolled: boolean;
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

export type WxPhase = 'takeoff' | 'target' | 'landing';
export interface WxSample {
  airfield: string; name: string; role: string; phase: WxPhase; time: string; ok: boolean; summary: string;
  tempC?: number; windKt?: number; windDirDeg?: number; gustKt?: number; crosswindKt?: number; visibilityKm?: number;
  cloudPct?: number; precipMm?: number; thunderstorm?: boolean; dustUgm3?: number; sunset?: string; night?: boolean;
  injected?: string; error?: string;
}
export interface WeatherPoints { fetchedAt: string | null; samples: WxSample[]; injects: string[] }
export type RiskSeverity = 'critical' | 'warning' | 'info';
export interface Risk {
  id: string; severity: RiskSeverity; category: 'weather' | 'crew' | 'aircraft'; title: string; detail: string;
  source: string; injected?: boolean; audience: 'all' | 'commander';
}
export interface Metar { station: string; name: string; distanceKm: number; raw: string; obsTime: string | null; windDir?: number | 'VRB'; windKt?: number; gustKt?: number; visibility?: string; taf?: string }
export interface Feeds {
  fetchedAt: string | null; metars: Metar[]; terrain: { id: string; name: string; elevationFt: number }[];
  kp: { maxKp: number; window: string; scale: string | null } | null; errors: string[];
}
export type InjectKey = 'haze_target' | 'crosswind_home' | 'storm_alternate';
export type InjectsAvailable = Record<InjectKey, string>;

export interface MissionPayload {
  mission: MissionSummary | null;
  draft: MissionSummary | null;
  crew: MissionCrewMember[];
  readiness: Readiness;
  published: Published | null;
  draftChanged: boolean;
  weather: Weather | null;
  weatherPoints?: WeatherPoints;
  risks?: Risk[];
  feeds?: Feeds;
  injectsAvailable?: InjectsAvailable;
  geo?: GeoContext | null;
  airfields?: Airfield[];
}

export interface DocumentsPayload {
  docs: DocItem[];
  required: DocType[];
}

export interface Procedure {
  id: string;
  title: string;
  audience: string[];
}

export interface Airfield { id: string; name: string; role: string; lat: number; lon: number; runwayHeadingDeg: number | null; elevationFt: number | null; notes: string }
export interface Aircraft { tail: string; type: string; unit: string; status: string; lastInspection: string; nextInspectionDue: string; configuration: string; deferredDefects: string }
export interface Limit { id: string; parameter: string; appliesTo: string[]; phase: string[]; threshold: number; unit: string; severity: 'warning' | 'critical'; text: string }
export interface Airspace { id: string; name: string; type: string; activeFrom: string; activeTo: string; floorFt: number | null; ceilingFt: number | null; affects: string; notes: string }
export interface Duty { serviceNo: string; dutyStart: string | null; maxDutyHours: number; lastRestHours: number | null; notes: string }
export interface Qualification { serviceNo: string; qualification: string; expiresAt: string | null; notes: string }

export interface DirectoryPayload {
  people: Person[];
  airfields?: Airfield[];
  aircraft?: Aircraft[];
  limits?: Limit[];
  airspace?: Airspace[];
  duty?: Duty[];
  qualifications?: Qualification[];
  contacts: Contact[];
  procedures: Procedure[];
  source: string;
  loadedAt: string;
}
export interface GeoPoi { kind: 'hospital' | 'aerodrome'; name: string; lat: number; lon: number; distanceKm: number; near: string; osmId: string; military?: boolean }
export interface GeoContext { fetchedAt: string; pois: GeoPoi[]; error?: string }
