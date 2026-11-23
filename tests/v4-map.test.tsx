import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MissionMap, pointList, riskAirfieldId, riskSeverityByAirfield, routePoints } from '../web/src/MissionMap';
import type { Airfield, GeoContext, Risk, WxSample } from '../web/src/types-v2';

const af = (id: string, name: string, role: string, lat: number, lon: number): Airfield => ({ id, name, role, lat, lon, runwayHeadingDeg: role === 'home' ? 30 : null, elevationFt: 1250, notes: '' });
const airfields = [af('KES', 'Kestrel Air Base', 'home', 30.78, 34.67), af('STH', 'South Air Base', 'alternate', 29.95, 34.93), af('ALPHA', 'Alpha photography area', 'target_area', 30.35, 35.05),
  af('PINE', 'Pine', 'waypoint', 31.25, 34.33), af('CYPRESS', 'Cypress', 'waypoint', 30.62, 34.86)];
const risk = (id: string, severity: Risk['severity']): Risk => ({ id, severity, category: 'weather', title: 't', detail: 'd', source: 's', audience: 'all' });
const sample = { airfield: 'KES', name: 'Kestrel', role: 'home', phase: 'landing', time: '21:10', ok: true, summary: '', windDirDeg: 120, windKt: 30, visibilityKm: 10, night: true, injected: 'x' } as WxSample;
const geo: GeoContext = { fetchedAt: '2026-11-22T10:05:00Z', pois: [{ kind: 'hospital', name: 'Soroka', lat: 31, lon: 34.8, distanceKm: 12, near: 'Pine', osmId: 'way/1' }] };

describe('mission map', () => {
  it('renders without data', () => {
    const h = renderToStaticMarkup(<MissionMap airfields={undefined} />);
    expect(h).toContain('aria-label="Mission map');
    expect(h).toContain('OSM context unavailable · retrying');
    expect(h).toContain('Hospital (OSM)');
  });
  it('renders with data: caption and screen-reader list', () => {
    const h = renderToStaticMarkup(<MissionMap airfields={airfields} geo={geo} risks={[risk('XWIND-KES-landing', 'critical')]} samples={[sample]} />);
    expect(h).toContain('Unit airfields and route: Internal · register');
    expect(h).toContain('not verified');
    expect(h).toContain('Kestrel Air Base, Base, critical risk');
    expect(h).toContain('Wind 120° 30 kt');
    expect(h).toContain('Soroka, hospital (OpenStreetMap)');
    expect(h).not.toContain('OSM context unavailable');
  });
  it('shows the error note when geo failed', () => {
    const h = renderToStaticMarkup(<MissionMap airfields={airfields} geo={{ fetchedAt: '2026-11-22T10:05:00Z', pois: [], error: 'busy' }} />);
    expect(h).toContain('OSM context unavailable · retrying');
  });
  it('helpers: risk airfield id, worst severity, route order', () => {
    expect(riskAirfieldId('VIS_TGT-ALPHA-target')).toBe('ALPHA');
    const m = riskSeverityByAirfield([risk('A-KES-x', 'info'), risk('B-KES-y', 'critical'), risk('C-STH-z', 'warning')]);
    expect(m).toEqual({ KES: 'critical', STH: 'warning' });
    expect(routePoints(airfields).map(a => a.id)).toEqual(['KES', 'PINE', 'CYPRESS', 'ALPHA']);
    expect(pointList(airfields, null, {}, []).length).toBe(5);
  });
});
