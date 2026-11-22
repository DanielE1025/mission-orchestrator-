/**
 * In-memory fixtures for v2 mission / document / directory endpoints (mock mode).
 * Claude wires these handlers in server/index.ts; the web UI types them per API-V2.
 */
import type {
  CheckItem,
  Contact,
  DocItem,
  DocType,
  DirectoryPayload,
  DocumentsPayload,
  Issue,
  Line,
  MissionPayload,
  MissionSummary,
  Person,
  Published,
  Readiness,
  Weather,
} from '../web/src/types-v2.js';

const REQUIRED: DocType[] = [
  'MISSION_ORDER',
  'CREW_ASSIGNMENT',
  'ROUTE_TARGET',
  'THREAT_ASSESSMENT',
  'WEATHER_FORECAST',
  'AIRCRAFT_STATUS',
];

const DEMO_PEOPLE: Person[] = [
  {
    serviceNo: '4821',
    rank: 'Capt',
    firstName: 'Daniel',
    lastName: 'Mitchell',
    role: 'pilot',
    unit: '241st FS',
    qualifications: ['F-16', 'Lead'],
    civilianPhone: '+1-555-0101-4821',
    operationalPhone: '+1-555-0901-4821',
  },
  {
    serviceNo: '3174',
    rank: 'Capt',
    firstName: 'Maya',
    lastName: 'Brooks',
    role: 'navigator',
    unit: '241st FS',
    qualifications: ['WPN', 'NAV'],
    civilianPhone: '+1-555-0101-3174',
    operationalPhone: '+1-555-0901-3174',
  },
  {
    serviceNo: '5092',
    rank: 'Capt',
    firstName: 'Ethan',
    lastName: 'Grant',
    role: 'pilot',
    unit: '255th FS',
    qualifications: ['F-16'],
    civilianPhone: '+1-555-0101-5092',
    operationalPhone: '+1-555-0901-5092',
  },
  {
    serviceNo: '7710',
    rank: 'Lt',
    firstName: 'Omar',
    lastName: 'Shah',
    role: 'navigator',
    unit: '255th FS',
    qualifications: ['NAV'],
    civilianPhone: null,
    operationalPhone: '+1-555-0901-7710',
  },
  {
    serviceNo: '1108',
    rank: 'Lt Col',
    firstName: 'Ron',
    lastName: 'Mitchell',
    role: 'commander',
    unit: 'Ops Center',
    qualifications: ['CMD'],
    civilianPhone: '+1-555-0100-1108',
    operationalPhone: '+1-555-0900-1108',
  },
  {
    serviceNo: '8891',
    rank: 'Capt',
    firstName: 'Noah',
    lastName: 'Adler',
    role: 'standby_navigator',
    unit: 'Standby pool',
    qualifications: ['NAV', 'STBY'],
    civilianPhone: '+1-555-0101-8891',
    operationalPhone: '+1-555-0901-8891',
  },
];

const DEMO_CONTACTS: Contact[] = [
  { name: 'Base operations', function: 'Tower / ground', phone: '+1-555-0200-100', notes: '24/7 SIM' },
  { name: 'Weather desk', function: 'Met brief', phone: '+1-555-0200-200', notes: 'Shift 0600–1800' },
  { name: 'Maintenance control', function: 'Aircraft status', phone: '+1-555-0200-300', notes: '' },
];

const MISSION: MissionSummary = {
  id: 'SD-01',
  name: 'Operation Silver Dawn',
  takeoff: '18:30',
  reportTime: '17:00',
  base: { name: 'Ramat David AB', lat: 32.67, lon: 35.18 },
  commander: 'Lt Col Ron Mitchell',
};

function checks(docs: DocItem[]): CheckItem[] {
  const types = new Set(docs.map(d => d.type).filter((t): t is DocType => t !== 'UNKNOWN'));
  const missing = REQUIRED.filter(r => !types.has(r));
  return [
    {
      id: 'required-types',
      label: 'Required document types present',
      status: missing.length ? 'missing' : 'ok',
      detail: missing.length ? `Missing: ${missing.join(', ')}` : 'All required types uploaded',
    },
    {
      id: 'mission-id',
      label: 'Mission IDs consistent',
      status: docs.every(d => !d.missionId || d.missionId === MISSION.id) ? 'ok' : 'error',
    },
    {
      id: 'directory',
      label: 'Assigned crew in personnel directory',
      status: 'warning',
      detail: 'Verify after crew assignment upload',
    },
    {
      id: 'phones',
      label: 'Operational phones on file',
      status: DEMO_PEOPLE.some(p => !p.operationalPhone) ? 'warning' : 'ok',
    },
    {
      id: 'standby',
      label: 'Standby defined per role',
      status: 'warning',
    },
    {
      id: 'times',
      label: 'Report and takeoff times parseable',
      status: MISSION.takeoff && MISSION.reportTime ? 'ok' : 'missing',
    },
    {
      id: 'comms',
      label: 'Communications plan (recommended)',
      status: types.has('COMMS_PLAN') ? 'ok' : 'warning',
    },
  ];
}

function readinessFrom(docs: DocItem[]): Readiness {
  const list = checks(docs);
  const score = list.filter(c => c.status === 'ok').length;
  const errors = list.filter(c => c.status === 'error').length;
  const missing = list.filter(c => c.status === 'missing').length;
  const level: Readiness['level'] = errors || missing >= 2 ? 'blocked' : score >= list.length - 1 ? 'ready' : 'warnings';
  return { score, total: list.length, level, checks: list };
}

function sampleDoc(partial: Partial<DocItem> & Pick<DocItem, 'id' | 'filename' | 'type' | 'title'>): DocItem {
  return {
    typeSource: 'header',
    missionId: MISSION.id,
    version: '1',
    classification: 'UNCLASSIFIED // EXERCISE // SIM',
    uploadedAt: new Date().toISOString(),
    size: 2048,
    status: 'ok',
    issues: [],
    extracted: { 'Mission name': MISSION.name, Takeoff: MISSION.takeoff ?? '', 'Report time': MISSION.reportTime ?? '' },
    preview: `# ${partial.title}\n\nDocument type: ${partial.type}\nMission ID: ${MISSION.id}\n\nSimulated mission content for demo.`,
    ...partial,
  };
}

const SEED_DOCS: DocItem[] = [
  sampleDoc({ id: 'doc-mo', filename: 'mission-order.md', type: 'MISSION_ORDER', title: 'Mission Order: Operation Silver Dawn' }),
  sampleDoc({ id: 'doc-wx', filename: 'weather-forecast.md', type: 'WEATHER_FORECAST', title: 'Weather forecast v2' }),
];

export class MockV2State {
  private docs: DocItem[] = [...SEED_DOCS];
  private published: Published | null = null;
  private draftChanged = false;
  private weather: Weather | null = {
    ok: true,
    source: 'Open-Meteo',
    fetchedAt: new Date().toISOString(),
    location: MISSION.base.name,
    validFor: MISSION.takeoff,
    summary: 'Winds 12 kt from 270°, scattered clouds, no precipitation',
    tempC: 22,
    windKt: 12,
    windDirDeg: 270,
    visibilityKm: 10,
    cloudPct: 35,
  };
  readonly directorySource = 'data/reference/personnel.csv';

  getMission(): MissionPayload {
    return {
      mission: this.published ? MISSION : null,
      readiness: readinessFrom(this.docs),
      published: this.published,
      draftChanged: this.draftChanged,
      weather: this.weather,
    };
  }

  getDocuments(): DocumentsPayload {
    return { docs: [...this.docs], required: REQUIRED };
  }

  getDirectory(): DirectoryPayload {
    return {
      people: DEMO_PEOPLE,
      contacts: DEMO_CONTACTS,
      source: this.directorySource,
      loadedAt: new Date().toISOString(),
    };
  }

  addUploadedFiles(files: { name: string; text: string; size: number }[]): DocItem[] {
    const added: DocItem[] = [];
    for (const f of files) {
      const id = `doc-${crypto.randomUUID().slice(0, 8)}`;
      const type = detectType(f.name, f.text);
      const issues: Issue[] = type === 'UNKNOWN' ? [{ level: 'warning', message: 'Could not detect document type' }] : [];
      const item: DocItem = {
        id,
        filename: f.name,
        type,
        typeSource: type === 'UNKNOWN' ? 'none' : 'filename',
        title: f.name.replace(/\.[^.]+$/, ''),
        missionId: MISSION.id,
        version: '1',
        classification: 'UNCLASSIFIED // EXERCISE // SIM',
        uploadedAt: new Date().toISOString(),
        size: f.size,
        status: issues.length ? 'warning' : 'ok',
        issues,
        extracted: {},
        preview: f.text.slice(0, 600),
      };
      this.docs.push(item);
      added.push(item);
    }
    this.draftChanged = !!this.published;
    return added;
  }

  patchDocType(id: string, type: DocType): DocItem | null {
    const d = this.docs.find(x => x.id === id);
    if (!d) return null;
    d.type = type;
    d.typeSource = 'manual';
    d.status = 'ok';
    this.draftChanged = !!this.published;
    return { ...d };
  }

  deleteDoc(id: string): boolean {
    const n = this.docs.length;
    this.docs = this.docs.filter(d => d.id !== id);
    if (this.docs.length !== n) this.draftChanged = !!this.published;
    return this.docs.length < n;
  }

  publish(force = false): { published: Published } | { error: string; readiness: Readiness } {
    const readiness = readinessFrom(this.docs);
    if (readiness.level === 'blocked' && !force) return { error: 'blocked', readiness };
    const version = (this.published?.version ?? 0) + 1;
    this.published = {
      version,
      at: new Date().toISOString(),
      missionId: MISSION.id,
      docCount: this.docs.length,
      crewCount: 6,
    };
    this.draftChanged = false;
    return { published: this.published };
  }

  clearDraft(): void {
    this.docs = [];
    this.draftChanged = false;
  }

  refreshWeather(): Weather {
    this.weather = {
      ok: true,
      source: 'Open-Meteo',
      fetchedAt: new Date().toISOString(),
      location: MISSION.base.name,
      validFor: MISSION.takeoff,
      summary: 'Winds 14 kt from 280°, few clouds',
      tempC: 21,
      windKt: 14,
      windDirDeg: 280,
      visibilityKm: 10,
      cloudPct: 20,
    };
    return this.weather;
  }

  /** SIM: default line on outbound calls */
  defaultLine: Line = 'operational';
}

function detectType(filename: string, text: string): DocType | 'UNKNOWN' {
  const header = /Document type:\s*(\w+)/i.exec(text)?.[1]?.toUpperCase();
  if (header && REQUIRED.includes(header as DocType)) return header as DocType;
  if (header === 'COMMS_PLAN') return 'COMMS_PLAN';
  const lower = filename.toLowerCase();
  if (lower.includes('mission-order') || lower.includes('mission_order')) return 'MISSION_ORDER';
  if (lower.includes('crew')) return 'CREW_ASSIGNMENT';
  if (lower.includes('route') || lower.includes('target')) return 'ROUTE_TARGET';
  if (lower.includes('threat')) return 'THREAT_ASSESSMENT';
  if (lower.includes('weather')) return 'WEATHER_FORECAST';
  if (lower.includes('aircraft')) return 'AIRCRAFT_STATUS';
  if (lower.includes('comms')) return 'COMMS_PLAN';
  return 'UNKNOWN';
}

export const mockV2 = new MockV2State();