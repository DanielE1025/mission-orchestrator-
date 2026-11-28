import type { ReactNode } from 'react';
import type { Source } from './api';

/** Jeen mark + the exact product label "Jeen Defense.". */
export function Brand({ size = 26 }: { size?: number }) {
  return (
    <span className="brand-lockup" aria-label="Jeen Defense.">
      <img src="/brand/jeen-mark.svg" alt="" aria-hidden="true" width={size} height={size} />
      <span className="brand-word" aria-hidden="true">Jeen Defense.</span>
    </span>
  );
}

const P: Record<string, ReactNode> = {
  phone: <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />,
  check: <path d="M20 6 9 17l-5-5" />,
  x: <><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>,
  alert: <><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" /></>,
  reset: <><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></>,
  radar: <><path d="M19.07 4.93A10 10 0 0 0 6.99 3.34" /><path d="M4 6h.01" /><path d="M2.29 9.62A10 10 0 1 0 21.31 8.35" /><path d="M16.24 7.76A6 6 0 1 0 8.23 16.67" /><path d="M12 18h.01" /><path d="M17.99 11.66A6 6 0 0 1 15.77 16.67" /><circle cx="12" cy="12" r="2" /><path d="m13.41 10.59 5.66-5.66" /></>,
  file: <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M10 13H8" /><path d="M16 17H8" /></>,
  globe: <><circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" /><path d="M2 12h20" /></>,
  upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m17 8-5-5-5 5" /><path d="M12 3v12" /></>,
  bolt: <path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />,
  clock: <><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>,
  cloud: <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />,
  hospital: <><path d="M12 6v4" /><path d="M14 14h-4" /><path d="M14 18h-4" /><path d="M14 8h-4" /><path d="M18 12h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2" /><path d="M18 22V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v18" /></>,
  history: <><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></>,
  user: <><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
};
export type IconName = keyof typeof P;
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return <svg className="icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{P[name]}</svg>;
}
export function Pill({ tone = 'muted', children }: { tone?: 'ok' | 'warn' | 'danger' | 'info' | 'muted' | 'brand'; children: ReactNode }) {
  return <span className={`pill t-${tone}`}>{children}</span>;
}
export function Card({ title, icon, actions, children, className }: { title?: ReactNode; icon?: IconName; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ''}`}>
      {(title || actions) && <header className="card-h">{icon && <Icon name={icon} />}<h2>{title}</h2><span className="grow" />{actions}</header>}
      {children}
    </section>
  );
}

const KIND: Record<Source['kind'], string> = { doc: 'DOC', live: 'LIVE', snapshot: 'SNAPSHOT', internal: 'INTERNAL', synthetic: 'SYNTHETIC', channel: 'COMMAND' };
/** Source Trace: the sources one agent answer was built from. `stagger` lights them up one by one (filmed moment). */
export function Trace({ src, dark, stagger, title = 'Built from' }: { src?: Source[]; dark?: boolean; stagger?: boolean; title?: string }) {
  if (!src?.length) return null;
  return (
    <div className={`st${dark ? ' dark' : ''}${stagger ? ' stagger' : ''}`} aria-label={`${title}: ${src.map(x => x.label).join(', ')}`}>
      {title && <span className="st-h">{title}</span>}
      {src.map((x, i) => (
        <span key={i} className={`st-src k-${x.kind}`} style={{ ['--i' as string]: i }}>
          <span className="st-dot" aria-hidden="true" /><b>{KIND[x.kind]}</b><span>{x.label}{x.at ? ` · ${x.at}` : ''}</span>
        </span>))}
    </div>
  );
}
