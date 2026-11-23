import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CrewBoard, RiskChip, StandbyPanel } from '../web/src/Operations';
import { AppShell } from '../web/src/AppShell';
import type { Risk } from '../web/src/types-v2';

const mem = (key: string, name: string, role: string, callsign?: string) => ({ member: { key, name, role, callsign, aircraft: callsign ? '1' : undefined }, status: 'not_called', topics: [], activeCalls: 0 });
const base = { readiness: { level: 'ok', notBriefed: [], pending: 0, urgentNotBriefed: null }, inbox: [], standby: [], log: [], orphanDecisions: [], meta: { mode: 'live' } };
const names = new Map();
const noop = () => true;

describe('v6 layout determinism', () => {
  it('empty crew: no group headings, single muted line with link', () => {
    const h = renderToStaticMarkup(<CrewBoard state={{ ...base, crew: [] } as any} names={names} startCall={noop} focusItem={() => {}} />);
    expect(h).toContain('No crew yet: publish a mission in');
    expect(h).toContain('href="#/documents"');
    expect(h).not.toContain('group-h');
  });
  it('crew sorted naturally; pilot before navigator; command last', () => {
    const crew = [mem('c', 'Cmd', 'commander'), mem('n2', 'Nav Two', 'navigator', 'Silver 10'), mem('p2', 'Pil Two', 'pilot', 'Silver 10'), mem('n1', 'Nav One', 'navigator', 'Silver 2'), mem('p1', 'Pil One', 'pilot', 'Silver 2')];
    const h = renderToStaticMarkup(<CrewBoard state={{ ...base, crew } as any} names={names} startCall={noop} focusItem={() => {}} />);
    const idx = (s: string) => h.indexOf(s);
    expect(idx('Silver 2')).toBeLessThan(idx('Silver 10'));
    expect(idx('Pil One')).toBeLessThan(idx('Nav One'));
    expect(idx('Nav One')).toBeLessThan(idx('Pil Two'));
    expect(idx('Pil Two')).toBeLessThan(idx('Nav Two'));
    expect(idx('Nav Two')).toBeLessThan(idx('Cmd'));
  });
  it('standby: empty line and role/name order', () => {
    expect(renderToStaticMarkup(<StandbyPanel standby={[]} names={names} startCall={noop} />)).toContain('No standby crew yet');
    const sb = [{ ...mem('p', 'Zed', 'pilot'), status: 'available' }, { ...mem('n', 'Yan', 'navigator'), status: 'available' }, { ...mem('p0', 'Abe', 'pilot'), status: 'available' }];
    const h = renderToStaticMarkup(<StandbyPanel standby={sb as any} names={names} startCall={noop} />);
    expect(h.indexOf('Yan')).toBeLessThan(h.indexOf('Abe'));
    expect(h.indexOf('Abe')).toBeLessThan(h.indexOf('Zed'));
  });
  it('risk chip: counts, link, hidden when none', () => {
    const r = (severity: string) => ({ id: severity, severity }) as unknown as Risk;
    const h = renderToStaticMarkup(<RiskChip risks={[r('critical'), r('warning'), r('warning'), r('info')]} />);
    expect(h).toContain('href="#/intel"');
    expect(h).toContain('1 critical');
    expect(h).toContain('2 warning');
    expect(renderToStaticMarkup(<RiskChip risks={[r('info')]} />)).toBe('');
    expect(renderToStaticMarkup(<RiskChip risks={undefined} />)).toBe('');
  });
  it('sidebar: Operations, Mission Documents, Reference data (no Mission intel page)', () => {
    const h = renderToStaticMarkup(<AppShell route="ops" onNavigate={() => {}} mission={null}>x</AppShell>);
    expect(h).not.toContain('Mission intel');
    expect(h.indexOf('Operations')).toBeLessThan(h.indexOf('Mission Documents'));
    expect(h.indexOf('Mission Documents')).toBeLessThan(h.indexOf('Reference data'));
  });
});

describe('reference data page robustness', () => {
  it('t() never throws on a data-driven key that is not in the copy table', async () => {
    const { t } = await import('../web/src/en');
    expect(t('role.operations officer' as 'role.pilot')).toBe('Operations officer');
  });
});
