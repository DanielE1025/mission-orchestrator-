import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/** One polite + one assertive live region (UX-SPEC §5.1). Polite messages are merged, at most one per 2 s. */
const Ctx = createContext<{ say: (m: string) => void; alert: (m: string) => void }>({ say: () => {}, alert: () => {} });
export const useAnnounce = () => useContext(Ctx);

export function Announcer({ children }: { children: ReactNode }) {
  const [polite, setPolite] = useState(''); const [assertive, setAssertive] = useState('');
  const queue = useRef<string[]>([]); const last = useRef(0); const timer = useRef<number | undefined>(undefined);
  const flush = useCallback(() => {
    timer.current = undefined;
    if (!queue.current.length) return;
    setPolite(queue.current.join('. ')); queue.current = []; last.current = Date.now();
  }, []);
  const say = useCallback((m: string) => {
    queue.current.push(m);
    if (timer.current) return;
    timer.current = window.setTimeout(flush, Math.max(0, 2000 - (Date.now() - last.current)));
  }, [flush]);
  const alert = useCallback((m: string) => setAssertive(m), []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <Ctx.Provider value={{ say, alert }}>
      {children}
      <div role="status" aria-live="polite" className="sr-only">{polite}</div>
      <div role="alert" aria-live="assertive" className="sr-only">{assertive}</div>
    </Ctx.Provider>
  );
}
