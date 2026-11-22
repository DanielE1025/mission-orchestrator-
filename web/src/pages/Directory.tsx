import { useEffect, useState } from 'react';
import { fetchDirectory, formatDateTime } from '../api';
import { t } from '../en';
import type { Contact, Person } from '../types-v2';

export function DirectoryPage() {
  const [people, setPeople] = useState<Person[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [meta, setMeta] = useState<{ source: string; loadedAt: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetchDirectory()
      .then(d => {
        setPeople(d.people);
        setContacts(d.contacts);
        setMeta({ source: d.source, loadedAt: d.loadedAt });
      })
      .catch(() => setErr('Could not load directory'));
  }, []);

  const phoneCell = (v: string | null, warn?: boolean) =>
    v ? <span className="mono">{v}</span> : <span className={warn ? 'c-warn' : 'muted'}>{t('directory.phone_missing')}</span>;

  return (
    <div className="page directory-page">
      <header className="page-h">
        <h1>{t('directory.title')}</h1>
        {meta && (
          <p className="muted">{t('directory.built_in', { source: meta.source, time: formatDateTime(meta.loadedAt) })}</p>
        )}
        {err && <p className="err" role="alert">{err}</p>}
      </header>

      <section className="panel" aria-labelledby="people-h">
        <h2 id="people-h">{t('directory.people')}</h2>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t('directory.col.service_no')}</th>
                <th scope="col">{t('directory.col.rank')}</th>
                <th scope="col">{t('directory.col.name')}</th>
                <th scope="col">{t('directory.col.role')}</th>
                <th scope="col">{t('directory.col.unit')}</th>
                <th scope="col">{t('directory.col.qualifications')}</th>
                <th scope="col">{t('directory.col.civilian')}</th>
                <th scope="col">{t('directory.col.operational')}</th>
              </tr>
            </thead>
            <tbody>
              {people.map(p => (
                <tr key={p.serviceNo}>
                  <td className="mono">{p.serviceNo}</td>
                  <td>{p.rank}</td>
                  <td>{p.firstName} {p.lastName}</td>
                  <td>{t((`role.${p.role}`) as 'role.pilot')}</td>
                  <td>{p.unit}</td>
                  <td>{p.qualifications.join('; ') || t('crew.not_provided')}</td>
                  <td>{phoneCell(p.civilianPhone)}</td>
                  <td>{phoneCell(p.operationalPhone, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel" aria-labelledby="contacts-h">
        <h2 id="contacts-h">{t('directory.contacts')}</h2>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">{t('directory.col.name')}</th>
              <th scope="col">{t('directory.col.function')}</th>
              <th scope="col">{t('directory.col.phone')}</th>
              <th scope="col">{t('directory.col.notes')}</th>
            </tr>
          </thead>
          <tbody>
            {contacts.map(c => (
              <tr key={c.name + c.phone}>
                <td>{c.name}</td>
                <td>{c.function}</td>
                <td className="mono">{c.phone}</td>
                <td className="muted">{c.notes || t('crew.not_provided')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}