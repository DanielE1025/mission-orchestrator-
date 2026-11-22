import { useCallback, useRef, useState } from 'react';
import {
  del,
  formatDateTime,
  patch,
  post,
  uploadDocuments,
  useDocumentsState,
  useMissionState,
} from '../api';
import { t } from '../en';
import type { DocItem, DocType, Published } from '../types-v2';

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

export function DocumentsPage() {
  const { mission, refresh: refreshMission } = useMissionState();
  const { docs, reload } = useDocumentsState();
  const [uploading, setUploading] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [publishedBanner, setPublishedBanner] = useState<Published | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const forceDlg = useRef<HTMLDialogElement>(null);
  const clearDlg = useRef<HTMLDialogElement>(null);

  const onFiles = async (files: FileList | File[]) => {
    const list = [...files];
    if (!list.length) return;
    setUploading(true);
    try {
      await uploadDocuments(list);
      await reload();
      await refreshMission();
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
    try {
      const r = await fetch('/api/mission/publish', {
        method: 'POST',
        headers: { 'X-MBC-Console': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      if (r.status === 409) {
        forceDlg.current?.showModal();
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      const body = await r.json() as Published;
      setPublishedBanner(body);
      await refreshMission();
    } finally {
      setBusy(false);
    }
  };

  const clearDraft = async () => {
    setBusy(true);
    try {
      await post('/api/mission/clear');
      await reload();
      await refreshMission();
      clearDlg.current?.close();
    } finally {
      setBusy(false);
    }
  };

  const refreshWeather = async () => {
    await post('/api/weather/refresh');
    await refreshMission();
  };

  const readiness = mission?.readiness;
  const weather = mission?.weather;
  const items = docs?.docs ?? [];

  return (
    <div className="page documents-page">
      <header className="page-h">
        <h1>{t('docs.title')}</h1>
        <p className="muted intro">{t('docs.intro')}</p>
      </header>

      {mission?.draftChanged && (
        <div className="banner draft-changed" role="status">{t('docs.draft_changed')}</div>
      )}
      {publishedBanner && (
        <div className="banner ok" role="status">
          {t('docs.published_banner', {
            n: publishedBanner.version,
            time: formatDateTime(publishedBanner.at),
            docs: publishedBanner.docCount,
            crew: publishedBanner.crewCount,
          })}
        </div>
      )}

      <section className="panel dropzone" onDragOver={e => e.preventDefault()} onDrop={onDrop} aria-label={t('docs.upload')}>
        <p>{uploading ? t('docs.uploading') : t('docs.drop')}</p>
        <input ref={fileRef} type="file" multiple hidden onChange={e => e.target.files && void onFiles(e.target.files)} />
        <button type="button" className="btn-secondary" disabled={uploading} onClick={() => fileRef.current?.click()}>
          {t('docs.upload')}
        </button>
      </section>

      <section className="panel" aria-labelledby="docs-table-h">
        <h2 id="docs-table-h">{t('docs.title')}</h2>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col">Type</th>
              <th scope="col">Mission</th>
              <th scope="col">Ver.</th>
              <th scope="col">Status</th>
              <th scope="col">Issues</th>
              <th scope="col"><span className="sr-only">Actions</span></th>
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
          </tbody>
        </table>
      </section>

      {readiness && (
        <section className="panel readiness-panel" aria-labelledby="ready-check-h">
          <h2 id="ready-check-h">{t('docs.readiness')}</h2>
          <p className="readiness-head">
            <span className={`pill c-${readiness.level === 'ready' ? 'ok' : readiness.level === 'warnings' ? 'warn' : 'danger'}`}>
              {t((`docs.readiness.${readiness.level === 'ready' ? 'ready' : readiness.level === 'warnings' ? 'warnings' : 'blocked'}`) as 'docs.readiness.ready')}
            </span>
            <span className="num">{t('docs.readiness.score', { score: readiness.score, total: readiness.total })}</span>
          </p>
          <ul className="check-list" role="list">
            {readiness.checks.map(c => (
              <li key={c.id}>
                <span aria-hidden="true">{statusIcon(c.status)}</span>
                <span>{c.label}</span>
                {c.detail && <span className="muted"> — {c.detail}</span>}
              </li>
            ))}
          </ul>
          <div className="actions">
            <button type="button" className="btn-primary" disabled={uploading || busy} aria-busy={busy} onClick={() => {
              if (readiness.level === 'blocked') forceDlg.current?.showModal();
              else void publish();
            }}>
              {t('docs.publish')}
            </button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => clearDlg.current?.showModal()}>
              {t('docs.clear_draft')}
            </button>
          </div>
        </section>
      )}

      <section className="panel weather-card" aria-labelledby="wx-h">
        <h2 id="wx-h">{t('docs.weather.title')}</h2>
        {weather?.ok ? (
          <>
            <p>{weather.summary}</p>
            <p className="muted">{weather.source} · {t('docs.weather.fetched', { time: formatDateTime(weather.fetchedAt) })}</p>
            <button type="button" className="btn-secondary sm" onClick={() => void refreshWeather()}>{t('docs.weather.refresh')}</button>
          </>
        ) : (
          <p className="muted" role="status">{t('docs.weather.unavailable')}</p>
        )}
      </section>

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

function DocRow({ doc, open, onToggle, onType, onRemove }: {
  doc: DocItem; open: boolean; onToggle: () => void;
  onType: (t: DocType) => Promise<void>; onRemove: () => Promise<void>;
}) {
  const chip = doc.status === 'ok' ? 'c-ok' : doc.status === 'warning' ? 'c-warn' : 'c-danger';
  return (
    <>
      <tr>
        <td><button type="button" className="linklike" aria-expanded={open} onClick={onToggle}>{doc.filename}</button></td>
        <td>
          <select value={doc.type} onChange={e => void onType(e.target.value as DocType)} aria-label={`${t('docs.types')} ${doc.filename}`}>
            {DOC_TYPES.map(tp => <option key={tp} value={tp}>{tp}</option>)}
          </select>
        </td>
        <td className="mono">{doc.missionId ?? t('crew.not_provided')}</td>
        <td className="mono">{doc.version ?? t('crew.not_provided')}</td>
        <td><span className={`pill ${chip}`}>{doc.status}</span></td>
        <td>{doc.issues.length ? t('docs.issues', { n: doc.issues.length }) : '—'}</td>
        <td><button type="button" className="sm" onClick={() => void onRemove()}>{t('docs.remove')}</button></td>
      </tr>
      {open && (
        <tr className="doc-detail">
          <td colSpan={7}>
            {doc.issues.length > 0 && (
              <div>
                <strong>Issues</strong>
                <ul>{doc.issues.map((iss, i) => <li key={i}>{iss.level}: {iss.message}</li>)}</ul>
              </div>
            )}
            {Object.keys(doc.extracted).length > 0 && (
              <div>
                <strong>{t('docs.extracted')}</strong>
                <ul>{Object.entries(doc.extracted).map(([k, v]) => <li key={k}>{k}: {v || t('crew.not_provided')}</li>)}</ul>
              </div>
            )}
            <div>
              <strong>{t('docs.preview')}</strong>
              <pre className="preview">{doc.preview}</pre>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
