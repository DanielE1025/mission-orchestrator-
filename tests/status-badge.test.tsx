import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TopBar } from '../web/src/App';
import { t } from '../web/src/he';

const names = new Map();
const noop = () => {};

describe('status badge + h1 semantics', () => {
  it('h1 accessible name is exactly "לוח בקרה"', () => {
    const html = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'mock', resetEnabled: true } } as any} conn="live" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    expect(html).toContain('<h1>לוח בקרה</h1>');
    expect(html).not.toMatch(/<h1>[^<]*מצב הדגמה/);
    expect(html).not.toMatch(/<h1>[^<]*חי/);
    expect(html).not.toMatch(/<h1>[^<]*תקינה/);
  });

  it('header has exactly one status element (the badge) and demo mode contains no "חי" text', () => {
    const html = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'mock', resetEnabled: true } } as any} conn="live" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    expect((html.match(/role="status"/g) ?? []).length).toBe(1);
    expect(html).toContain('מצב הדגמה');
    expect(html).not.toContain('חי');
  });

  it('demo mode badge reads "מצב הדגמה" and never "תקינה"', () => {
    const html = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'mock', resetEnabled: true } } as any} conn="down" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    expect(t('app.demo')).toBe('מצב הדגמה');
    expect(html).toContain('מצב הדגמה');
    expect(html).not.toContain('תקינה');
  });

  it('disconnected never shows "תקינה" (shows "מנותק")', () => {
    const html = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'live', resetEnabled: true } } as any} conn="down" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    expect(html).toContain('מנותק');
    expect(html).not.toContain('תקינה');
  });

  it('connecting/reconnecting show "מתחבר…" (not "מנותק")', () => {
    const a = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'live', resetEnabled: true } } as any} conn="connecting" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    const b = renderToStaticMarkup(
      <TopBar state={{ meta: { mode: 'live', resetEnabled: true } } as any} conn="reconnecting" reconnect={noop} onReset={noop} onResetFail={noop} names={names} />,
    );
    expect(a).toContain('מתחבר…'); expect(a).not.toContain('מנותק');
    expect(b).toContain('מתחבר…'); expect(b).not.toContain('מנותק');
  });
});

