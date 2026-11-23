import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DataSources, InjectsPanel, RisksPanel, WeatherStrip, provenanceOf } from '../web/src/OpsIntel';
import type { MissionPayload, Risk, WxSample } from '../web/src/types-v2';

const risks: Risk[] = [
  { id: 'a', severity: 'critical', category: 'weather', title: 'Crosswind 30 kt at Kestrel', detail: 'Over the limit.', source: 'Exercise inject (SIM)', injected: true, audience: 'all' },
  { id: 'b', severity: 'warning', category: 'aircraft', title: 'Tail 255 landing light', detail: 'Deferred.', source: 'Fleet register x Open-Meteo sunset', audience: 'commander' },
  { id: 'c', severity: 'info', category: 'crew', title: 'Night currency', detail: 'ok', source: 'Unit qualification records (built-in)', audience: 'all' },
];
const sample: WxSample = { airfield: 'KES', name: 'Kestrel Air Base', role: 'home', phase: 'landing', time: '21:10', ok: true, summary: 'strong wind',
  windDirDeg: 120, windKt: 30, gustKt: 41, crosswindKt: 29, visibilityKm: 10, cloudPct: 20, night: true, injected: 'x' };
const mission = { weatherPoints: { fetchedAt: '2026-11-22T10:05:00Z', samples: [sample], injects: ['crosswind_home'] },
  injectsAvailable: { haze_target: 'Haze text', crosswind_home: 'Crosswind text', storm_alternate: 'Storm text' }, published: null } as unknown as MissionPayload;

describe('provenance', () => {
  it('classifies sources', () => {
    expect(provenanceOf('Open-Meteo + unit operating limits')).toBe('fused-ra');
    expect(provenanceOf('Fleet register x Open-Meteo sunset')).toBe('fused-ra');
    expect(provenanceOf('Crew duty and rest log (built-in)')).toBe('register');
  });
});
describe('Operations intel', () => {
  it('risks panel: counts, chips, markers', () => {
    const h = renderToStaticMarkup(<RisksPanel risks={risks} />);
    expect(h).toContain('Mission risks');
    expect(h).toContain('Exercise inject · SIM');
    expect(h).toContain('Command only');
    expect(h).toContain('Fused · register + live API');
    expect(h).toContain('Internal · register');
  });
  it('weather strip tile', () => {
    const h = renderToStaticMarkup(<WeatherStrip mission={mission} onRefreshed={() => {}} />);
    expect(h).toContain('Kestrel Air Base');
    expect(h).toContain('120° 30 kt G41');
    expect(h).toContain('Night');
    expect(h).toContain('Inject');
    expect(h).toContain('Open-Meteo · fetched');
  });
  it('injects panel and data sources', () => {
    const h = renderToStaticMarkup(<InjectsPanel mission={mission} onChanged={() => {}} />);
    expect(h).toContain('Haze over Alpha');
    expect(h).toContain('Clear injects');
    expect(h).toContain('aria-pressed="true"');
    expect(renderToStaticMarkup(<DataSources mission={mission} />)).toContain('External · uploaded documents');
  });
});
