import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { createMicGate } from '../web/src/micgate';

const mk = () => { vi.useFakeTimers(); const onOpen = vi.fn(); const warn = vi.fn(); return { g: createMicGate(onOpen, { warn }), onOpen, warn }; };

describe('call-window mic gate (§8)', () => {
  it('starts closed; opens on the first agent response after the early-ident was sent', () => {
    const { g, onOpen, warn } = mk(); g.start();
    g.response(); expect(g.isOpen()).toBe(false);           // greeting before the ident does not count
    g.identSent(); vi.advanceTimersByTime(1200); g.response();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('response'); expect(warn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10000); g.response(); expect(onOpen).toHaveBeenCalledTimes(1); // timer cleared, no double open
    vi.useRealTimers();
  });
  it('opens after 5 s with no response and logs a warning without names or codes', () => {
    const { g, onOpen, warn } = mk(); g.start(); g.identSent();
    vi.advanceTimersByTime(4999); expect(onOpen).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); expect(onOpen).toHaveBeenCalledExactlyOnceWith('timeout');
    expect(warn).toHaveBeenCalledTimes(1); expect(warn.mock.calls[0][0]).not.toMatch(/[0-9]{4}|[א-ת]/);
    vi.useRealTimers();
  });
  it('early-ident never sent: responses are ignored and the mic opens at 5 s', () => {
    const { g, onOpen, warn } = mk(); g.start(); g.response(); g.response();
    vi.advanceTimersByTime(5000); expect(onOpen).toHaveBeenCalledExactlyOnceWith('timeout');
    expect(warn.mock.calls[0][0]).toContain('not sent'); vi.useRealTimers();
  });
});

describe('mute button while gated', async () => {
  const { MuteButton } = await import('../web/src/mutebutton');
  it('aria-disabled with mic gate hint, no pressed state', () => {
    const h = renderToStaticMarkup(<MuteButton gated muted={false} onToggle={() => {}} />);
    expect(h).toContain('aria-disabled="true"'); expect(h).toContain('Microphone opens in a moment'); expect(h).not.toContain('aria-pressed');
  });
  it('open: normal toggle with visible state', () => {
    const h = renderToStaticMarkup(<MuteButton gated={false} muted onToggle={() => {}} />);
    expect(h).not.toContain('aria-disabled'); expect(h).toContain('aria-pressed="true"');
  });
  it('call window wiring: polite one-shot announcement, gate starts on connect, mic not enabled by prebind', () => {
    const src = readFileSync('web/src/call.tsx', 'utf8');
    expect(src).toMatch(/role="status" aria-live="polite">\{micMsg\}/);
    expect(src).toMatch(/setMicMsg\(t\('call\.mic_open'\)\)/);
    expect(src).toMatch(/await rm\.connect\(ws_url, token\)[^\n]*\n\s*g\.start\(\)/);
    expect(src).not.toMatch(/\.focus\(\)/);
  });
});
