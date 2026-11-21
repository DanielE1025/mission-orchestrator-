/* Jeen brand: logo and a small Lucide-style line icon set.
   Product UI uses line icons (no emoji). Paths follow Lucide (ISC), 24×24, stroke 1.75. */
import type { ReactNode } from 'react';

/** The Jeen mark: tall lavender tile, coral tile, orange square (matches the official logo). */
export function JeenMark({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 401 401" width={size} height={size} aria-hidden="true" focusable="false">
      <rect x="0" y="65" width="185" height="335" rx="30" fill="#E7B5EA" />
      <rect x="217" y="0" width="184" height="216" rx="30" fill="#E25B4D" />
      <rect x="214" y="248" width="152" height="152" rx="28" fill="#F4A955" />
    </svg>
  );
}

/** Mark + "Jeen" wordmark. Always LTR, even inside the RTL console. */
export function JeenLogo({ size = 28 }: { size?: number }) {
  return (
    <span className="jeen-logo" dir="ltr" lang="en" role="img" aria-label="Jeen">
      <JeenMark size={size} />
      <span className="jeen-word" aria-hidden="true">Jeen</span>
    </span>
  );
}

const PATHS: Record<string, ReactNode> = {
  phone: <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />,
  check: <path d="M20 6 9 17l-5-5" />,
  x: (<><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>),
  alert: (<><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" /></>),
  help: (<><circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><path d="M12 17h.01" /></>),
  clipboard: (<><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M12 11h4" /><path d="M12 16h4" /><path d="M8 11h.01" /><path d="M8 16h.01" /></>),
  forward: (<><path d="m15 17 5-5-5-5" /><path d="M4 18v-2a4 4 0 0 1 4-4h12" /></>),
  reset: (<><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></>),
  clock: (<><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>),
};

export type IconName = keyof typeof PATHS;

/** Decorative icon (always aria-hidden: the text or aria-label beside it carries the meaning). */
export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={`icon${className ? ` ${className}` : ''}`}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
