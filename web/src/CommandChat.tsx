import { useEffect, useRef, useState } from 'react';
import { api, hhmm, type State } from './api';
import { Card, Icon, Pill } from './ui';

type Sent = { uid: string; to: string[]; text: string };
type ChatLine = { role: 'user' | 'assistant'; text: string; at: string; sent?: Sent[]; ms?: number };
type Notify = (t: string, tone?: 'ok' | 'danger') => void;

const EXAMPLES = ['Who has not called in yet?', 'Tell Maya the takeoff moved to 18:45', 'Tell everyone: briefing room changed to room 4'];

/** The commander's text line to the agent: questions about the mission, and manual messages to one person, several or
    everyone. Messages are spoken to each recipient at the start of their next operational call; delivery shows live. */
export function CommandChat({ mission, active, state, notify }: { mission: string; active: boolean; state: State | null; notify: Notify }) {
  const [log, setLog] = useState<ChatLine[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    api<{ messages: ChatLine[] }>(`/api/missions/${mission}/chat`).then(r => { if (live) setLog(r.messages); }).catch(() => undefined);
    return () => { live = false; };
  }, [mission]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [log, busy]);

  const send = async (t = text) => {
    const msg = t.trim();
    if (!msg || busy) return;
    setBusy(true);
    setText('');
    setLog(l => [...l, { role: 'user', text: msg, at: new Date().toTimeString().slice(0, 8) }]);
    try {
      const r = await api<{ messages: ChatLine[] }>(`/api/missions/${mission}/chat`, 'POST', { text: msg });
      setLog(r.messages);
    } catch (e) {
      notify((e as Error).message, 'danger');
      setLog(l => l.slice(0, -1));
      setText(msg);
    } finally {
      setBusy(false);
    }
  };

  const status = (uid: string) => state?.messages?.find(m => m.id === uid);

  return (
    <Card title="Command chat" icon="bolt" className="cchat">
      <div className="cc-log" aria-live="polite">
        {!log.length && <div className="cc-empty">
          <p className="muted small">Ask the agent about the mission, or give it a message for one person, several, or the whole crew.
            Each recipient hears it at the start of their next operational call.</p>
          <div className="cc-ex">{EXAMPLES.map(x => <button key={x} className="btn ghost sm" disabled={!active || busy} onClick={() => void send(x)}>{x}</button>)}</div>
        </div>}
        {log.map((l, i) => (
          <div key={i} className={`cc-msg ${l.role}`}>
            <div className="cc-bubble">{l.text}</div>
            {l.sent?.map(s => {
              const st = status(s.uid);
              return <div key={s.uid} className="cc-sent">
                <span className="cc-sent-h"><Icon name="phone" size={13} /> {s.uid} · “{s.text}”</span>
                <span className="cc-to">{(st?.to ?? s.to.map(n => ({ name: n, delivered: false, key: n }))).map(r =>
                  <Pill key={r.key} tone={r.delivered ? 'ok' : 'muted'}>{r.delivered ? <Icon name="check" size={12} /> : <Icon name="clock" size={12} />} {r.name}</Pill>)}</span>
              </div>;
            })}
            <span className="cc-at num muted">{l.at.slice(0, 5)}{l.ms ? ` · ${(l.ms / 1000).toFixed(1)} s` : ''}</span>
          </div>))}
        {busy && <div className="cc-msg assistant"><div className="cc-bubble cc-typing" aria-label="Agent is answering"><i /><i /><i /></div></div>}
        <div ref={end} />
      </div>
      <form className="cc-input" onSubmit={e => { e.preventDefault(); void send(); }}>
        <input value={text} onChange={e => setText(e.target.value)} maxLength={800} disabled={!active}
          placeholder={active ? 'Message the agent…' : 'Activate this mission to use the command chat'} aria-label="Message to the agent" />
        <button className="btn primary sm" type="submit" disabled={!active || busy || !text.trim()}>Send</button>
      </form>
      {!!state?.messages?.length && <p className="muted small cc-foot">{state.messages.length} message{state.messages.length > 1 ? 's' : ''} sent ·{' '}
        {state.messages.reduce((n, m) => n + m.to.filter(r => !r.delivered).length, 0)} awaiting delivery · last {hhmm(state.messages[state.messages.length - 1].at)}</p>}
    </Card>
  );
}
