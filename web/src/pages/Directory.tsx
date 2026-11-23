import { useEffect, useState } from 'react';
import { fetchDirectory, formatDateTime, useMissionState } from '../api';
import { Icon } from '../brand';
import { t } from '../en';
import { MissionMap } from '../MissionMap';
import { AviationFeeds, InjectsPanel, RisksPanel, WeatherStrip } from '../OpsIntel';
import type { Airfield, DirectoryPayload, WxSample } from '../types-v2';

export function DirectoryPage() {
  const [dir, setDir] = useState<DirectoryPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { mission, refresh } = useMissionState();

  useEffect(() => {
    fetchDirectory().then(setDir).catch(() => setErr('Could not load directory'));
  }, []);

  const samples: WxSample[] = mission?.weatherPoints?.samples ?? [];
  const mapAirfields: Airfield[] | undefined = mission?.airfields?.length ? mission.airfields : dir?.airfields;

  return (
    <div className="page directory-page">
      <header className="page-h">
        <h1>{t('directory.title')}</h1>
        {dir && <p className="muted">{t('directory.built_in', { source: dir.source, time: formatDateTime(dir.loadedAt) })}</p>}
        {err && <p className="err" role="alert">{err}</p>}
      </header>

      <aside className="ref-banner" aria-label="About this data">
        <Icon name="clipboard" size={18} />
        <p>Internal: built into the agent. Unit registers (personnel, fleet, airfields, airspace, limits, duty, qualifications, procedures) and live APIs (Open-Meteo, NOAA, OpenStreetMap). External: the documents you upload. Each mission risk shows which source it comes from.</p>
      </aside>

      <section className="panel mission-area" aria-labelledby="area-h">
        <h2 id="area-h">Mission area</h2>
        <MissionMap id="ref-map" airfields={mapAirfields} geo={mission?.geo} risks={mission?.risks} samples={samples} />
      </section>

      <section className="panel live-weather" aria-labelledby="lw-h">
        <h2 id="lw-h">Live weather</h2>
        <WeatherStrip bare missionTimes mission={mission} onRefreshed={() => void refresh()} title="Weather at mission times" />
        <AviationFeeds bare feeds={mission?.feeds} title="Nearest real airports (NOAA METAR/TAF)" />
      </section>

      <div className="intel-top">
        <RisksPanel risks={mission?.risks} />
        <InjectsPanel mission={mission} onChanged={() => void refresh()} />
      </div>
    </div>
  );
}
