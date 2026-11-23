import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const FIELDS = 'id,name,role,lat,lon,runway_heading_deg,elevation_ft,notes\n'
  + 'KES,Kestrel Air Base,home,30.78,34.67,30,1250,\n'
  + 'ALPHA,Alpha photography area,target_area,30.35,35.05,,1900,\n'
  + 'PINE,Pine crater checkpoint,waypoint,30.60,34.85,,0,\n';
const poi = { kind: 'hospital', name: 'Old Hospital', lat: 31.25, lon: 34.28, distanceKm: 4.6, near: 'Old checkpoint', osmId: 'way/1' };

let dataDir: string;
let geo: typeof import('../server/geo.js');
const writeCache = (key: string) => writeFileSync(join(dataDir, 'state', 'geo-cache.json'), JSON.stringify({ key, fetchedAt: '2026-11-22T10:45:12.422Z', pois: [poi] }));

beforeAll(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'mbc-geo-'));
  vi.stubEnv('MBC_DATA_DIR', dataDir);
  mkdirSync(join(dataDir, 'reference')); mkdirSync(join(dataDir, 'state'));
  writeFileSync(join(dataDir, 'reference', 'airfields.csv'), FIELDS);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Overpass at capacity'); }));
});
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); rmSync(dataDir, { recursive: true, force: true }); });

describe('OSM geo cache when Overpass is down', () => {
  it('keeps the last good result for the same route points', async () => {
    writeCache('30.35,35.05;30.6,34.85');
    vi.resetModules(); geo = await import('../server/geo.js');
    const c = await geo.refreshGeo(true);
    expect(c?.pois.map(p => p.name)).toEqual(['Old Hospital']);
    expect(c?.error).toBeUndefined();
    expect(geo.geoDocText()).toContain('Old Hospital');
  });

  it('drops a result fetched for other route points, so stale POIs never reach the agent', async () => {
    writeCache('30.35,35.05;31.25,34.33;30.62,34.86');
    vi.resetModules(); geo = await import('../server/geo.js');
    const c = await geo.refreshGeo(true);
    expect(c?.pois).toEqual([]);
    expect(c?.error).toMatch(/capacity/);
    expect(geo.geoDocText()).toBe('');
  });
});
