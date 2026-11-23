import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const uploads = new URL('../demo-package/upload/', import.meta.url);
const reference = new URL('../data/reference/', import.meta.url);
const readUpload = (filename: string) => readFileSync(new URL(filename, uploads));
const assignmentFile = '02-crew-assignment.csv';
const missionFile = '01-mission-order.md';
const weatherFile = '05-weather-forecast.md';
const danielPin = '4821';

let dataDir: string;
let documents: typeof import('../server/documents.js');
let publishing: typeof import('../server/publish.js');
let parseCsv: typeof import('../server/reference.js')['parseCsv'];

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'mbc-v2-package-'));
  vi.stubEnv('MBC_DATA_DIR', dataDir);
  const directory = join(dataDir, 'reference');
  mkdirSync(directory);
  for (const file of ['personnel.csv', 'contacts.csv']) {
    copyFileSync(new URL(file, reference), join(directory, file));
  }

  // Use SIM test PINs so the dry run can run without a local PIN file.
  ({ parseCsv } = await import('../server/reference.js'));
  const crew = parseCsv(readUpload(assignmentFile).toString('utf8'));
  const pins = Object.fromEntries(crew.map(({ service_no }, i) => [service_no, String(3000 + i)]));
  pins['700241'] = danielPin;
  writeFileSync(join(directory, 'pins.local.json'), JSON.stringify(pins));
  documents = await import('../server/documents.js');
  publishing = await import('../server/publish.js');
});

beforeEach(() => documents.clearDocuments());
afterEach(() => vi.restoreAllMocks());
afterAll(() => {
  vi.unstubAllEnvs();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

describe('mission document intake', () => {
  it('uses the document header even when the filename suggests another type', async () => {
    const doc = await documents.addDocument('weather-forecast.md', readUpload(missionFile));
    expect(doc).toMatchObject({
      type: 'MISSION_ORDER', typeSource: 'header', missionId: 'SD-01', status: 'ok',
      extracted: { 'Mission name': 'Operation Silver Dawn', Takeoff: expect.stringMatching(/^18:30/) },
    });
  });

  it('identifies a weather forecast by filename when it has no type header', async () => {
    const withoutType = readUpload(weatherFile).toString('utf8').replace(/^Document type:.*\n/mi, '');
    expect(await documents.addDocument(weatherFile, Buffer.from(withoutType))).toMatchObject({
      type: 'WEATHER_FORECAST', typeSource: 'filename', missionId: 'SD-01', status: 'ok',
    });
  });

  it('flags a document for a different mission and blocks readiness', async () => {
    await documents.addDocument(missionFile, readUpload(missionFile));
    const mismatched = readUpload(weatherFile).toString('utf8').replace('Mission ID: SD-01', 'Mission ID: SD-99');
    const doc = await documents.addDocument(weatherFile, Buffer.from(mismatched));
    expect(doc).toMatchObject({
      missionId: 'SD-99', status: 'error',
      issues: expect.arrayContaining([
        expect.objectContaining({ level: 'error', message: 'Belongs to mission SD-99, not SD-01. It will not be published.' }),
      ]),
    });
    expect(documents.readiness()).toMatchObject({
      level: 'blocked',
      checks: expect.arrayContaining([expect.objectContaining({ id: 'MISSION_IDS', status: 'error' })]),
    });
  });

  it.each([
    ['unknown service_no', { service_no: '999999' }, 'service_no', /service no\. 999999 is not in the personnel directory/],
    ['missing report time', { report_time: '' }, 'report_time', /Daniel Carter has no valid report time/],
  ])('reports a crew assignment error for %s', async (_scenario, changes, field, message) => {
    await documents.addDocument(missionFile, readUpload(missionFile));
    const [header, pilot, ...rest] = readUpload(assignmentFile).toString('utf8').split('\n');
    const columns = header.split(',');
    const cells = pilot.split(',');
    for (const [name, value] of Object.entries(changes)) cells[columns.indexOf(name)] = value;
    const data = Buffer.from([header, cells.join(','), ...rest].join('\n'));
    const doc = await documents.addDocument(assignmentFile, data);
    expect(doc).toMatchObject({
      type: 'CREW_ASSIGNMENT', missionId: 'SD-01', status: 'error',
      issues: expect.arrayContaining([expect.objectContaining({ level: 'error', field, message: expect.stringMatching(message) })]),
    });
  });

  it('warns when the assigned navigators have no standby', async () => {
    await documents.addDocument(missionFile, readUpload(missionFile));
    const data = readUpload(assignmentFile).toString('utf8').split('\n')
      .filter(row => !row.includes(',standby_navigator,')).join('\n');
    const doc = await documents.addDocument(assignmentFile, Buffer.from(data));
    expect(doc.status).toBe('warning');
    expect(doc.issues).toContainEqual({ level: 'warning', message: 'No standby navigator: a navigator who drops out cannot be replaced' });
    expect(doc.issues.some(issue => issue.message.includes('No standby pilot'))).toBe(false);
  });
});

describe('publish dry run', () => {
  it('builds line-specific roster and package CSVs without writing published state or calling the flow', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'));
    for (const filename of readdirSync(uploads).sort()) {
      await documents.addDocument(filename, readUpload(filename));
    }
    expect(documents.readiness().level).toBe('ready');
    const result = await publishing.publish({ dryRun: true });
    expect(result).toMatchObject({ missionId: 'SD-01', crewCount: 7, warnings: [] });
    expect(fetch).not.toHaveBeenCalled();
    expect(publishing.publishedState()).toBeNull();
    expect(existsSync(join(dataDir, 'state', 'published.json'))).toBe(false);

    expect(result).toMatchObject({ _roster: expect.any(String), _package: expect.any(String) });
    const csvs = result as typeof result & { _roster: string; _package: string };
    const roster = parseCsv(csvs._roster);
    expect(roster.find(row => row.user_id === `Daniel::${danielPin}::operational`)).toMatchObject({
      mission_id: 'SD-01', crew_key: 'P-241', role: 'pilot', access: 'full briefing',
      aircraft: '241', callsign: 'Silver 1', crew_partner: 'Captain Maya Brooks (navigator)',
    });
    expect(roster.find(row => row.user_id === `Daniel::${danielPin}::civilian`)).toMatchObject({
      crew_key: 'P-241', role: 'pilot', mission_id: 'SD-01 (logistics only)', access: 'logistics only', report_time: '17:00',
    });
    const civilianRows = roster.filter(row => row.user_id.replace(/\}$/, '').endsWith('::civilian'));
    expect(new Set(civilianRows.map(row => row.crew_key))).toEqual(new Set(['P-241', 'N-241', 'P-255', 'N-255', 'CMD-0', 'SN-1', 'SP-1']));
    for (const row of civilianRows) {
      expect(row).toMatchObject({
        mission_id: 'SD-01 (logistics only)', access: 'logistics only',
        aircraft: 'restricted on this line', callsign: 'restricted on this line',
        crew_partner: 'restricted on this line', formation_lead: 'restricted on this line',
      });
    }

    const pkg = parseCsv(csvs._package);
    const logisticsRows = pkg.filter(row => row.access_key.startsWith('SD-01 (logistics only)::'));
    expect(logisticsRows.map(row => row.access_key).sort()).toEqual(
      ['commander', 'navigator', 'pilot', 'standby_navigator', 'standby_pilot'].map(role => `SD-01 (logistics only)::${role}`),
    );
    for (const row of logisticsRows) {
      expect(row).toMatchObject({ doc_id: 'LOG-01', doc_title: 'Logistics' });
      expect(row.content).toMatch(/^Report to .+ at \d{2}:\d{2}\./);
      expect(row.content).toContain('Unit contacts:');
    }
    expect(pkg.filter(row => row.access_key === 'SD-01::pilot').map(row => row.doc_title)).toEqual(
      expect.arrayContaining(['Mission order', 'Crew composition', 'Weather forecast']),
    );
  });
});
