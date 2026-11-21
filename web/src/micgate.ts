/** Call-window mic gate (VOICE-COPY-v6 §8). The mic starts muted. It opens when the early-identification message was
 *  sent AND any agent response arrived on lk.transcription after that, or at the latest `timeoutMs` after start().
 *  A timeout opens anyway (identification falls back to code-only) and logs a warning without names or codes.
 *  Presentation only: it never changes what the flow verifies. */
export type GateReason = 'response' | 'timeout';
export interface MicGate { start(): void; identSent(): void; response(): void; isOpen(): boolean; dispose(): void }
export function createMicGate(onOpen: (r: GateReason) => void, opts: {
  timeoutMs?: number; warn?: (msg: string) => void;
  setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (h: unknown) => void;
} = {}): MicGate {
  const ms = opts.timeoutMs ?? 5000, warn = opts.warn ?? ((m: string) => console.warn(m));
  const setT = opts.setTimer ?? ((fn, t) => setTimeout(fn, t)), clrT = opts.clearTimer ?? (h => clearTimeout(h as ReturnType<typeof setTimeout>));
  let sent = false, open = false, h: unknown;
  const fire = (r: GateReason) => {
    if (open) return; open = true; if (h !== undefined) clrT(h);
    if (r === 'timeout') warn(`mic gate: no agent response within ${ms / 1000} s${sent ? '' : ' (early identification not sent)'}; mic opened, identification is code-only`);
    onOpen(r);
  };
  return {
    start() { if (!open && h === undefined) h = setT(() => fire('timeout'), ms); },
    identSent() { sent = true; },
    response() { if (sent) fire('response'); },   // a response before the early-ident (e.g. the greeting) does not count
    isOpen: () => open,
    dispose() { if (h !== undefined) clrT(h); open = true; },
  };
}
