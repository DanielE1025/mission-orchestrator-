import { t } from './en';

/** §8: while the gate is closed the button stays focusable but aria-disabled, and says the mic opens shortly. */
export function MuteButton({ gated, muted, onToggle }: { gated: boolean; muted: boolean; onToggle: () => void }) {
  return <button className="btn-secondary" aria-disabled={gated || undefined} aria-pressed={gated ? undefined : muted} onClick={gated ? undefined : onToggle}>
    {gated ? <><span aria-hidden="true">🎙̸ </span>{t('call.mic_gate')}</> : <>{muted ? t('call.unmute') : t('call.mute')} <kbd>M</kbd></>}</button>;
}
