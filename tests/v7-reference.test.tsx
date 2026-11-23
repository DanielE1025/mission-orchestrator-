import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DirectoryPage } from '../web/src/pages/Directory';
import { WeatherStrip, conditionsOf, wxVerdict } from '../web/src/OpsIntel';
import type { MissionPayload, Risk, WxSample } from '../web/src/types-v2';

const w = (o: Partial<WxSample>): WxSample => ({ airfield: 'KES', name: 'Kestrel', role: 'home', phase: 'landing', time: '20:50', ok: true, summary: 'clear', windKt: 12, windDirDeg: 270, ...o });
const risk = (id: string, severity: Risk['severity'], title: string): Risk => ({ id, severity, category: 'weather', title, detail: '', source: 'Open-Meteo', audience: 'all' });

describe('reference page', () => {
  it('shows the map, live weather, risks and injects, without the register lists', () => {
    const h = renderToStaticMarkup(<DirectoryPage />);
    for (const s of ['Mission area', 'Live weather', 'Mission risks', 'Exercise injects']) expect(h).toContain(s);
    for (const s of ['>Unit registers<', 'Other unit personnel', 'Operating limits', 'reg-sec']) expect(h).not.toContain(s);
  });
  it('verdicts from risks', () => {
    const rs = [risk('XWIND-KES-landing', 'critical', 'Crosswind over limit'), risk('XWIND-KES-takeoff', 'warning', 'x')];
    expect(wxVerdict(w({}), rs)).toMatchObject({ ok: false, severity: 'critical', text: 'Crosswind over limit' });
    expect(wxVerdict(w({ phase: 'target', airfield: 'ALPHA' }), rs).text).toBe('Within limits');
  });
  it('decodes cloud', () => { expect(conditionsOf('LLBG 27012KT 9999 BKN020')).toBe('Broken at 2,000 ft'); });
  it('weather at mission times tiles', () => {
    const m = { weatherPoints: { fetchedAt: null, injects: [], samples: [w({})] }, risks: [] } as unknown as MissionPayload;
    const h = renderToStaticMarkup(<WeatherStrip bare missionTimes title="Weather at mission times" mission={m} onRefreshed={() => {}} />);
    expect(h).toContain('Weather at mission times'); expect(h).toContain('Landing'); expect(h).toContain('Within limits'); expect(h).toContain('official forecast');
  });
});
