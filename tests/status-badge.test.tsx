import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TopBar } from '../web/src/App';
import { t } from '../web/src/en';

const names = new Map();
const noop = () => {};

describe('status badge + h1 semantics (English v2)', () => {
  it('h1 accessible name is Operations', () => {
    const html = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'mock', resetEnabled: true } } as any} conn="live" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    expect(html).toContain(`<h1>${t('app.title')}</h1>`);
    expect(html).not.toMatch(/<h1>[^<]*Demo mode/);
  });

  it('header has exactly one status element in mock mode', () => {
    const html = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'mock', resetEnabled: true } } as any} conn="live" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    expect((html.match(/role="status"/g) ?? []).length).toBe(1);
    expect(html).toContain(t('app.demo'));
  });

  it('disconnected shows Disconnected', () => {
    const html = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'live', resetEnabled: true } } as any} conn="down" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    expect(html).toContain(t('conn.down'));
  });

  it('connecting shows Reconnecting copy', () => {
    const html = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'live', resetEnabled: true } } as any} conn="connecting" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    expect(html).toContain(t('conn.reconnecting'));
  });
});