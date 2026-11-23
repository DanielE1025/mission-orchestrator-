import { useCallback, useEffect, useRef, useState } from 'react';
import { setPublishedToast } from '../toastflag';
import {
  del,
  formatDateTime,
  hhmm,
  patch,
  post,
  uploadDocuments,
  useDocumentsState,
  useMissionState,
} from '../api';
import { docTypeLabel, roleOf, t } from '../en';
import { Icon } from '../brand';
import type { DocItem, DocType, Issue, MissionCrewMember, MissionSummary, Published, Weather } from '../types-v2';

const DOC_TYPES: (DocType | 'UNKNOWN')[] = [
  'MISSION_ORDER',
  'CREW_ASSIGNMENT',
  'ROUTE_TARGET',
  'THREAT_ASSESSMENT',
  'WEATHER_FORECAST',
  'AIRCRAFT_STATUS',
  'COMMS_PLAN',
  'UNKNOWN',
];

function statusIcon(s: CheckStatus) {
  if (s === 'ok') return '✓';
  if (s === 'warning') return '!';
  if (s === 'error') return '✕';
  return '—';
}
type CheckStatus = 'ok' | 'warning' | 'error' | 'missing';

function issueIcon(level: Issue['level']) {
  if (level === 'error') return '✕';
  if (level === 'warning') return '!';
  return 'ⓘ';
}

/** A document is superseded when the server adds an info issue starting with "Superseded by". */
function superseded(doc: DocItem): string | null {
  const hit = doc.issues.find(i => i.level === 'info' && /^superseded by/i.test(i.message));
  return hit ? hit.message : null;
}


function readinessPublishLabel(level: 'ready' | 'warnings' | 'blocked', errorCount: number) {
  if (level === 'ready') return t('docs.readiness.ready');
  if (level === 'warnings') return t('docs.readiness.warnings');
  return t('docs.publish_blocked', { n: errorCount });
}

const levelCls = (l: 'ready' | 'warnings' | 'blocked') => (l === 'ready' ? 'ok' : l === 'warnings' ? 'warn' : 'danger');
const levelIcon = (l: 'ready' | 'warnings' | 'blocked') => <Icon name={l === 'ready' ? 'check' : l === 'warnings' ? 'alert' : 'x'} size={14} />;

export function DocumentsPage() {
  const { mission, refresh: refreshMission } = useMissionState();
  const { docs, reload } = useDocumentsState();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishedBanner, setPublishedBanner] = useState<Published | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const forceDlg = useRef<HTMLDialogElement>(null);
  const clearDlg = useRef<HTMLDialogElement>(null);
  const demoDlg = useRef<HTMLDialogElement>(null);

  const onFiles = async (files: FileList | File[]) => {
    const list = [...files];
    if (!list.length) return;
    setUploading(true);
    setUploadError(null);
    try {
      await uploadDocuments(list);
      await reload();
      await refreshMission();
    } catch (e) {
      setUploadError(`${t('docs.upload_failed')}${e instanceof Error ? ` (${e.message})` : ''}`);
    } finally {
      setUploading(false);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    void onFiles(e.dataTransfer.files);
  };

  const publish = async (force = false) => {
    setBusy(true);
    setPublishError(null);
    try {
      const r = await fetch('/api/mission/publish', {
        method: 'POST',
        headers: { 'X-MBC-Console': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      if (r.status === 409) {
        const body = await r.json().catch(() => ({})) as { readiness?: unknown; error?: string };
        if (body.readiness && !force) {
          forceDlg.current?.showModal();
          return;
        }
        throw new Error(body.error ?? 'Publish conflict');
      }
      if (!r.ok) {
        const body = await r.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? String(r.status));
      }
      const body = await r.json() as Published;
      setPublishedBanner(body);
      await refreshMission();
      setPublishedToast(`Mission ${body.missionId} published v${body.version} · the agent now briefs from this package`);
    } catch (e) {
      setPublishError(e instanceof Error ? e.message : t('docs.publish_error'));
    } finally {
      setBusy(false);
    }
  };

  const restartDemo = async () => {
    setBusy(true); setPublishError(null);
    try {
      await post('/api/mission/restore-demo');
      await reload();
      await refreshMission();
      demoDlg.current?.close();
    } catch (e) {
      setPublishError(e instanceof Error ? e.message : t('docs.publish_error'));
      demoDlg.current?.close();
    } finally {
      setBusy(false);
    }
  };

  const clearDraft = async () => {
    setBusy(true);
    try {
      await post('/api/mission/clear', { unpublish: true });
      await reload();
      await refreshMission();
      setPublishedBanner(null);
      clearDlg.current?.close();
    } finally {
      setBusy(false);
    }
  };

  const [wxBusy, setWxBusy] = useState(false);
  const refreshWeather = async () => {
    setWxBusy(true);
    try {
      await post('/api/weather/refresh');
    } catch { /* the card keeps showing its unavailable state */ }
    try { await refreshMission(); } finally { setWxBusy(false); }
  };

  const readiness = mission?.readiness;
  const weather = mission?.weather;
  const items = docs?.docs ?? [];
  const draft = mission?.draft ?? mission?.mission;
  const crew = mission?.crew ?? [];
  const blockCount = readiness?.checks.filter(c => c.status === 'error' || c.status === 'missing').length ?? 0;
  const level = readiness?.level;

  return (
    <div className="page documents-page">
      <header className="page-h page-h-actions">
        <div>
          <h1>{t('docs.title')}</h1>
          <p className="muted intro">{t('docs.intro')}</p>
        </div>
        <div className="actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => demoDlg.current?.showModal()}>
            <Icon name="reset" size={14} />{t('docs.restart_demo')}
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => clearDlg.current?.showModal()}>
            {t('docs.clear_draft')}
          </button>
        </div>
      </header>

      {mission?.draftChanged && (
        <div className="banner draft-changed" role="status">{t('docs.draft_changed')}</div>
      )}

      <div className="docs-layout">
        <div className="docs-main">
          <section className="panel dropzone" onDragOver={e => e.preventDefault()} onDrop={onDrop} aria-label={t('docs.upload')}>
            <p className="dz-title"><Icon name="clipboard" size={20} /> {uploading ? t('docs.uploading') : t('docs.drop')}</p>
            <p className="muted dz-hint">{t('docs.drop_hint')}</p>
            {uploadError && <p className="err" role="alert">{uploadError}</p>}
            <input ref={fileRef} type="file" multiple hidden onChange={e => e.target.files && void onFiles(e.target.files)} />
            <button type="button" className="btn-secondary" disabled={uploading} onClick={() => fileRef.current?.click()}>
              {t('docs.upload')}
            </button>
          </section>

          <section className="panel" aria-labelledby="docs-table-h">
            <h2 id="docs-table-h">{t('docs.table_title')} <span className="count-badge num">{items.length}</span></h2>
            <DocsTable>
              <thead>
                <tr>
                  <th scope="col">{t('docs.col.file')}</th>
                  <th scope="col">{t('docs.col.type')}</th>
                  <th scope="col">{t('docs.col.mission')}</th>
                  <th scope="col">{t('docs.col.version')}</th>
                  <th scope="col">{t('docs.col.status')}</th>
                  <th scope="col">{t('docs.col.issues')}</th>
                  <th scope="col"><span className="sr-only">{t('docs.col.actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map(doc => (
                  <DocRow
                    key={doc.id}
                    doc={doc}
                    open={expanded === doc.id}
                    onToggle={() => setExpanded(expanded === doc.id ? null : doc.id)}
                    onType={async type => {
                      await patch(`/api/documents/${doc.id}`, { type });
                      await reload();
                    }}
                    onRemove={async () => {
                      if (!confirm(t('docs.remove_confirm'))) return;
                      await del(`/api/documents/${doc.id}`);
                      await reload();
                      await refreshMission();
                    }}
                  />
                ))}
                {items.length === 0 && (
                  <tr><td colSpan={7} className="muted">{t('docs.empty')}</td></tr>
                )}
              </tbody>
            </DocsTable>
          </section>

          {crew.length > 0 && (
            <section className="panel" aria-labelledby="mission-crew-h">
              <h2 id="mission-crew-h">{t('docs.crew_title')} <span className="count-badge num">{crew.length}</span></h2>
              <div className="table-scroll">
                <table className="data-table crew-assign-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('docs.crew.col_key')}</th>
                      <th scope="col">{t('docs.crew.col_name')}</th>
                      <th scope="col">{t('docs.crew.col_position')}</th>
                      <th scope="col">{t('docs.crew.col_aircraft')}</th>
                      <th scope="col">{t('docs.crew.col_report')}</th>
                      <th scope="col">{t('docs.crew.col_phones')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {crew.map((m, i) => (
                      <CrewAssignRow key={m.key ?? m.serviceNo ?? i} member={m} />
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>

        <aside className="docs-aside" aria-label="Mission preparation">
          {draft && <MissionSummaryCard summary={draft} />}

          {readiness && (
            <section className="panel readiness-panel" aria-labelledby="ready-check-h">
              <h2 id="ready-check-h">{t('docs.readiness')}</h2>
              <p className="readiness-head">
                <span className={`pill c-${levelCls(readiness.level)}`}>
                  {levelIcon(readiness.level)}{readinessPublishLabel(readiness.level, blockCount)}
                </span>
                <span className="num">{t('docs.readiness.score', { score: readiness.score, total: readiness.total })}</span>
              </p>
              <ul className="check-list" role="list">
                {readiness.checks.map(c => (
                  <li key={c.id} className={`check c-${c.status === 'ok' ? 'ok' : c.status === 'warning' ? 'warn' : c.status === 'error' ? 'danger' : 'muted'}`}>
                    <span className="check-ic" aria-hidden="true">{statusIcon(c.status)}</span>
                    <span className="check-body">
                      <span className="check-label">{c.label}</span>
                      <span className="sr-only"> ({c.status})</span>
                      {c.detail && <span className="muted check-detail">{c.detail}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="panel publish-panel" aria-labelledby="publish-h">
            <h2 id="publish-h">{t('docs.publish_block')}</h2>
            {level && (
              <p className={`publish-state c-${levelCls(level)}`}>
                {levelIcon(level)}
                <strong>{readinessPublishLabel(level, blockCount)}</strong>
              </p>
            )}
            {busy && (
              <p className="publish-progress" role="status">
                <span className="spin" aria-hidden="true" /> {t('docs.publishing')}
              </p>
            )}
            {publishError && (
              <p className="err publish-error" role="alert"><Icon name="alert" size={14} /> {t('docs.publish_error')}: {publishError}</p>
            )}
            {(publishedBanner || mission?.published) && !busy && (
              <div className="publish-success" role="status">
                <p>
                  <Icon name="check" size={16} />{' '}
                  {t('docs.published_success', {
                    n: (publishedBanner ?? mission!.published!).version,
                    time: formatDateTime((publishedBanner ?? mission!.published!).at),
                    docs: (publishedBanner ?? mission!.published!).docCount,
                    crew: (publishedBanner ?? mission!.published!).crewCount,
                  })}
                </p>
                <a className="btn-link btn-secondary" href="#/ops">{t('docs.go_ops')}</a>
              </div>
            )}
            <div className="actions">
              <button
                type="button"
                className={level === 'blocked' ? 'btn-secondary btn-outline-danger' : 'btn-primary'}
                disabled={uploading || busy || !readiness}
                aria-busy={busy}
                onClick={() => {
                  if (level === 'blocked') forceDlg.current?.showModal();
                  else void publish();
                }}
              >
                {busy ? <span className="spin" aria-hidden="true" /> : null}
                {level === 'blocked' ? t('docs.publish_anyway') : mission?.published ? t('docs.update_agent') : level === 'warnings' ? t('docs.publish_warn') : t('docs.publish_ready')}
              </button>
            </div>
          </section>

          <section className="panel weather-card" aria-labelledby="wx-h">
            <h2 id="wx-h">{t('docs.weather.title')}</h2>
            {weather?.ok ? (
              <WeatherDetails weather={weather} busy={wxBusy} onRefresh={() => void refreshWeather()} />
            ) : (
              <div className="weather-unavail">
                <p className="c-warn" role="status"><Icon name="alert" size={14} /> {t('docs.weather.unavailable')}{weather?.error ? <span className="muted"> · {weather.error}</span> : null}</p>
                <p className="muted wx-note">{t('docs.weather.official_note')}</p>
                <button type="button" className="btn-secondary" disabled={wxBusy} onClick={() => void refreshWeather()}>{wxBusy ? <span className="spin" aria-hidden="true" /> : <Icon name="reset" size={14} />}{t('docs.weather.retry')}</button>
              </div>
            )}
          </section>
        </aside>
      </div>

      <dialog ref={forceDlg} aria-labelledby="force-t">
        <h2 id="force-t">{t('docs.publish_force_title')}</h2>
        <p>{t('docs.publish_force_body')}</p>
        <div className="actions">
          <button type="button" onClick={() => forceDlg.current?.close()}>{t('inbox.cancel')}</button>
          <button type="button" className="btn-primary" onClick={() => { forceDlg.current?.close(); void publish(true); }}>
            {t('docs.publish_force_confirm')}
          </button>
        </div>
      </dialog>
      <dialog ref={demoDlg} aria-labelledby="demo-t">
        <h2 id="demo-t">{t('docs.restart_demo')}</h2>
        <p>{t('docs.restart_demo_body')}</p>
        <div className="actions">
          <button type="button" onClick={() => demoDlg.current?.close()}>{t('inbox.cancel')}</button>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void restartDemo()}>
            {busy ? <span className="spin" aria-hidden="true" /> : null}{t('docs.restart_demo')}
          </button>
        </div>
      </dialog>
      <dialog ref={clearDlg} aria-labelledby="clear-t">
        <h2 id="clear-t">{t('docs.clear_draft')}</h2>
        <p>{t('docs.clear_confirm')}</p>
        <div className="actions">
          <button type="button" onClick={() => clearDlg.current?.close()}>{t('inbox.cancel')}</button>
          <button type="button" className="btn-reject" onClick={() => void clearDraft()}>{t('docs.clear_draft')}</button>
        </div>
      </dialog>
    </div>
  );
}

function DocsTable({ children }: { children: React.ReactNode }) {
  return (
    <div className="table-scroll">
      <table className="data-table docs-table">{children}</table>
    </div>
  );
}

function MissionSummaryCard({ summary }: { summary: MissionSummary }) {
  const np = t('crew.not_provided');
  return (
    <section className="panel mission-summary-card" aria-labelledby="draft-sum-h">
      <h2 id="draft-sum-h">{t('docs.summary_title')}</h2>
      <p className="ms-id"><span className="mono ms-code">{summary.id}</span> <strong>{summary.name}</strong></p>
      <dl className="fact-list">
        <div><dt>ID</dt><dd className="mono">{summary.id}</dd></div>
        <div><dt>Name</dt><dd>{summary.name}</dd></div>
        <div><dt>Takeoff</dt><dd className="mono">{summary.takeoff ?? np}</dd></div>
        <div><dt>Report time</dt><dd className="mono">{summary.reportTime ?? np}</dd></div>
        <div><dt>Base</dt><dd>{summary.base.name}</dd></div>
        <div><dt>Commander</dt><dd>{summary.commander ?? np}</dd></div>
      </dl>
    </section>
  );
}

function WeatherDetails({ weather, onRefresh, busy }: { weather: Weather; onRefresh: () => void; busy: boolean }) {
  return (
    <>
      <p className="wx-summary">{weather.summary}</p>
      <ul className="wx-metrics" role="list">
        {weather.tempC != null && <li><span className="num">{t('docs.weather.temp', { n: weather.tempC })}</span></li>}
        {weather.windKt != null && (
          <li>
            <span className="num">{t('docs.weather.wind', { dir: weather.windDirDeg ?? '—', kt: weather.windKt })}</span>
            {weather.gustKt != null && <> · <span className="num">{t('docs.weather.gust', { n: weather.gustKt })}</span></>}
          </li>
        )}
        {weather.visibilityKm != null && <li><span className="num">{t('docs.weather.vis', { n: weather.visibilityKm })}</span></li>}
        {weather.cloudPct != null && <li><span className="num">{t('docs.weather.cloud', { n: weather.cloudPct })}</span></li>}
        {weather.validFor && <li>{t('docs.weather.valid', { window: weather.validFor })}</li>}
      </ul>
      <p className="muted wx-src">{weather.location} · <span className="num">{t('docs.weather.fetched', { time: hhmm(weather.fetchedAt) })}</span></p>
      <p className="muted wx-note">{t('docs.weather.official_note')}</p>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onRefresh}>
        {busy ? <span className="spin" aria-hidden="true" /> : <Icon name="reset" size={14} />}{t('docs.weather.refresh')}
      </button>
    </>
  );
}

function CrewAssignRow({ member: m }: { member: MissionCrewMember }) {
  return (
    <tr>
      <td className="mono">{m.key ?? t('crew.not_provided')}</td>
      <td>
        {m.inDirectory && m.name ? <strong className="crew-name">{m.name}</strong> : (
          <span className="c-danger crew-missing"><Icon name="x" size={14} /> {t('docs.crew.not_in_directory')}</span>
        )}
        <div className="muted mono sub">{m.serviceNo}</div>
      </td>
      <td>{roleOf({ role: m.position, name: '' })}</td>
      <td className="mono">
        {[m.aircraft, m.callsign].filter(Boolean).join(' · ') || t('crew.not_provided')}
      </td>
      <td className="mono">{m.reportTime ?? t('crew.not_provided')}</td>
      <td>
        <div className="crew-indicators" role="group" aria-label={t('docs.crew.col_phones')}>
          <BoolChip ok={m.operationalPhone} label={t('docs.crew.op_phone')} />
          <BoolChip ok={m.civilianPhone} label={t('docs.crew.civ_phone')} />
          <BoolChip ok={m.pinEnrolled} label={t('docs.crew.pin')} />
        </div>
      </td>
    </tr>
  );
}

function BoolChip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`bool-chip ${ok ? 'c-ok' : 'c-danger'}`}>
      <Icon name={ok ? 'check' : 'x'} size={14} />
      <span>{label}</span>
      <span className="sr-only">: {ok ? t('docs.crew.yes') : t('docs.crew.no')}</span>
    </span>
  );
}

function DocRow({ doc, open, onToggle, onType, onRemove }: {
  doc: DocItem; open: boolean; onToggle: () => void;
  onType: (t: DocType) => Promise<void>; onRemove: () => Promise<void>;
}) {
  const sup = superseded(doc);
  const statusCls = sup ? 'c-muted' : doc.status === 'ok' ? 'c-ok' : doc.status === 'warning' ? 'c-warn' : 'c-danger';
  const statusLabel = sup ? t('docs.status_superseded') : t((`docs.status.${doc.status}`) as 'docs.status.ok');
  const statusIc = sup ? 'clock' : doc.status === 'ok' ? 'check' : doc.status === 'warning' ? 'alert' : 'x';
  // The superseded marker is shown by the status chip, so the Issues column skips it.
  const shown = sup ? doc.issues.filter(i => i.message !== sup) : doc.issues;
  const firstIssue = shown[0];
  const more = shown.length - 1;
  const expandLabel = open
    ? t('docs.collapse_row', { name: doc.filename })
    : t('docs.expand_row', { name: doc.filename });
  return (
    <>
      <tr className={open ? 'row-open' : undefined}>
        <td className="file-cell">
          <span className="filename" title={doc.filename}>{doc.filename}</span>
          <button type="button" className="sm row-expand" aria-expanded={open} aria-label={expandLabel} onClick={onToggle}>
            {open ? t('docs.hide') : t('docs.details')}
          </button>
        </td>
        <td>
          <select
            className="doc-type-select"
            value={doc.type}
            onChange={e => void onType(e.target.value as DocType)}
            aria-label={`${t('docs.types')} ${doc.filename}`}
          >
            {DOC_TYPES.map(tp => <option key={tp} value={tp}>{docTypeLabel(tp)}</option>)}
          </select>
        </td>
        <td className="mono">{doc.missionId ?? t('crew.not_provided')}</td>
        <td className="mono">{doc.version ?? '—'}</td>
        <td>
          <span className={`pill ${statusCls}`} title={sup ?? undefined}>
            <Icon name={statusIc} size={14} />{statusLabel}
          </span>
        </td>
        <td className="issue-cell">
          {firstIssue ? (
            <span className="issue-line">
              <span className={`issue-snippet c-${firstIssue.level === 'error' ? 'danger' : firstIssue.level === 'warning' ? 'warn' : 'muted'}`} title={firstIssue.message}>
                <Icon name={firstIssue.level === 'error' ? 'x' : firstIssue.level === 'warning' ? 'alert' : 'help'} size={14} />
                <span className="issue-text">{firstIssue.message}</span>
              </span>
              {more > 0 && <span className="muted more-issues num">{t('docs.more_issues', { n: more })}</span>}
            </span>
          ) : <span className="muted">—</span>}
        </td>
        <td><button type="button" className="sm" onClick={() => void onRemove()} aria-label={`${t('docs.remove')} ${doc.filename}`}>{t('docs.remove')}</button></td>
      </tr>
      {open && (
        <tr className="doc-detail">
          <td colSpan={7}>
            <div className="detail-grid">
              {doc.issues.length > 0 && (
                <div className="detail-block">
                  <h3>{t('docs.all_issues')}</h3>
                  <ul className="issue-list">{doc.issues.map((iss, i) => (
                    <li key={i} className={`c-${iss.level === 'error' ? 'danger' : iss.level === 'warning' ? 'warn' : 'muted'}`}>
                      <Icon name={iss.level === 'error' ? 'x' : iss.level === 'warning' ? 'alert' : 'help'} size={14} />
                      <span><span className="sr-only">{iss.level}: </span>{iss.message}</span>
                    </li>
                  ))}</ul>
                </div>
              )}
              {Object.keys(doc.extracted).length > 0 && (
                <div className="detail-block">
                  <h3>{t('docs.extracted')}</h3>
                  <dl className="fact-list compact">
                    {Object.entries(doc.extracted).map(([k, v]) => (
                      <div key={k}><dt>{k}</dt><dd>{v || t('crew.not_provided')}</dd></div>
                    ))}
                  </dl>
                </div>
              )}
              <div className="detail-block detail-preview">
                <h3>{t('docs.preview')}</h3>
                <div className="preview-scroll" tabIndex={0} role="region" aria-label={`${t('docs.preview')} ${doc.filename}`}>
                  <pre className="preview">{doc.preview}</pre>
                </div>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
