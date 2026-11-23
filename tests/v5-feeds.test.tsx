import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AviationFeeds, DataSources, kpBand, provenanceOf } from '../web/src/OpsIntel';
import type { Feeds, MissionPayload } from '../web/src/types-v2';

const feeds: Feeds = {
  fetchedAt: '2026-11-22T10:05:00Z',
  metars: [{ station: 'LLBG', name: 'Ben Gurion', distanceKm: 42, raw: 'LLBG 221020Z 27012G20KT 9999 FEW030 22/12 Q1014', obsTime: '2026-11-22T10:20:00Z', windDir: 270, windKt: 12, gustKt: 20, visibility: '6+', taf: 'TAF LLBG 221100Z 2212/2318 27010KT 9999 FEW030' }],
  terrain: [{ id: 'A', name: 'Alpha', elevationFt: 1234 }, { id: 'P', name: 'Pine', elevationFt: 800 }],
  kp: { maxKp: 5.3, window: 'x', scale: 'G1' }, errors: ['Elevation: boom 500'],
};

describe('provenanceOf', () => {
  it.each([
    ['Unit qualification records (built-in, SIM)', 'register'],
    ['Exercise inject (SIM)', 'register'],
    ['NOAA SWPC space weather', 'api'],
    ['NOAA aviation weather (METAR)', 'api'],
    ['Open-Meteo', 'api'],
    ['OpenStreetMap (Overpass)', 'api'],
    ['Fleet register x Open-Meteo sunset', 'fused-ra'],
    ['Open-Meteo + unit operating limits', 'fused-ra'],
    ['Open-Meteo elevation x route document', 'fused-ie'],
    ['Open-Meteo (sunset) + mission order', 'fused-ie'],
    ['Uploaded document', 'document'],
  ])('%s -> %s', (src, want) => expect(provenanceOf(src)).toBe(want));
});

describe('AviationFeeds', () => {
  it('renders raw METAR/TAF, terrain, Kp storm and errors', () => {
    const h = renderToStaticMarkup(<AviationFeeds feeds={feeds} />);
    expect(h).toContain('LLBG 221020Z 27012G20KT 9999 FEW030 22/12 Q1014');
    expect(h).toContain('TAF LLBG 221100Z 2212/2318 27010KT 9999 FEW030');
    expect(h).toContain('<details');
    expect(h).toContain('270° 12 kt G20');
    expect(h).toContain('Alpha');
    expect(h).toContain('1,234 ft');
    expect(h).toContain('Storm');
    expect(h).toContain('GPS/HF impact');
    expect(h).toContain('Elevation: unavailable');
    expect(h).toContain('Internal · live APIs: NOAA aviationweather.gov, Open-Meteo, NOAA SWPC. Real-world data near the exercise area, for awareness only.');
  });
  it('quiet Kp has no impact wording; empty feeds are muted', () => {
    expect(kpBand(3.9)).toBe('Quiet'); expect(kpBand(4)).toBe('Unsettled'); expect(kpBand(5)).toBe('Storm');
    const h = renderToStaticMarkup(<AviationFeeds feeds={{ ...feeds, kp: { maxKp: 2, window: 'x', scale: null }, metars: [], terrain: [], errors: [] }} />);
    expect(h).not.toContain('GPS/HF impact');
    expect(h).toContain('unavailable');
  });
});

describe('DataSources legend', () => {
  it('uses the three-way internal/external wording', () => {
    const m = { feeds, published: { version: 3, docCount: 4, at: '2026-11-22T09:00:00Z' } } as unknown as MissionPayload;
    const h = renderToStaticMarkup(<DataSources mission={m} />);
    expect(h).toContain('Internal · registers (8)');
    expect(h).toContain('Internal · live APIs');
    expect(h).toContain('Open-Meteo, NOAA, OSM');
    expect(h).toContain('package v3, 4 docs');
  });
});
