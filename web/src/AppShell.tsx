import { useEffect, useState, type ReactNode } from 'react';
import { JeenLogo } from './brand';
import { t } from './en';
import type { MissionPayload } from './types-v2';

export type Route = 'ops' | 'intel' | 'documents' | 'directory';

export function useHashRoute(): [Route, (r: Route) => void] {
  const parse = (): Route => {
    const h = location.hash.replace(/^#\/?/, '');
    if (h === 'documents') return 'documents';
    if (h === 'directory') return 'directory';
    return 'ops';
  };
  const [route, setRoute] = useState<Route>(parse);
  useEffect(() => {
    const onHash = () => setRoute(parse());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const go = (r: Route) => {
    location.hash = `#/${r === 'ops' ? 'ops' : r}`;
    setRoute(r);
  };
  return [route, go];
}

type ShellProps = {
  route: Route;
  onNavigate: (r: Route) => void;
  mission: MissionPayload | null;
  children: ReactNode;
};

export function AppShell({ route, onNavigate, mission, children }: ShellProps) {
  const [navOpen, setNavOpen] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 899px)');
    const sync = () => setNavOpen(!mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  const pub = mission?.published;
  const mid = mission?.mission?.id ?? '—';
  return (
    <div className={`shell${navOpen ? '' : ' nav-collapsed'}`}>
      <button type="button" className="nav-toggle sm" aria-expanded={navOpen} onClick={() => setNavOpen(o => !o)}>
        {t('nav.toggle')}
      </button>
      <nav className="sidebar" aria-label="Main navigation">
        <div className="sidebar-brand">
          <JeenLogo size={24} />
          <span className="sidebar-product">{t('app.product')}</span>
        </div>
        <ul className="nav-links" role="list">
          {(['ops', 'documents', 'directory'] as const).map(id => (
            <li key={id}>
              <a
                href={`#/${id === 'ops' ? 'ops' : id}`}
                className={route === id ? 'active' : undefined}
                aria-current={route === id ? 'page' : undefined}
                onClick={e => { e.preventDefault(); onNavigate(id); }}
              >
                {t(id === 'ops' ? 'nav.ops' : id === 'documents' ? 'nav.documents' : 'nav.directory')}
              </a>
            </li>
          ))}
        </ul>
        <footer className="sidebar-foot">
          <div className="muted">{t('nav.footer.mission', { id: mid })}</div>
          <div className="muted">
            {pub ? t('nav.footer.version', { n: pub.version }) : t('nav.footer.unpublished')}
          </div>
        </footer>
      </nav>
      <div className="shell-main">{children}</div>
    </div>
  );
}