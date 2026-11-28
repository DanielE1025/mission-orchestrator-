/* Call window: the URL carries only an opaque call id. Agent speech is shown; the caller's speech and tool payloads are never
   rendered or stored. The opening line is an EXACT greeting set server-side just before the LiveKit token is minted. */
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Room, RoomEvent, Track, type RemoteParticipant, type RemoteTrack } from 'livekit-client';
import '@fontsource/urbanist/400.css';
import '@fontsource/urbanist/700.css';
import './styles.css';
import { api, LINE, roleOf, type Source } from './api';
import { createMicGate, type MicGate } from './micgate';
import { Brand, Trace } from './ui';

type Phase = 'loading' | 'connecting' | 'agent_speaking' | 'listening' | 'thinking' | 'ended' | 'error';
type Info = { mission: { code: string; name: string }; member: { name: string; role: string; flight?: string }; mode: 'briefing' | 'callup'; line: string; voice: 'livekit' | 'none' };
const callId = new URLSearchParams(location.search).get('id') ?? '';
const STATUS: Record<Phase, string> = { loading: 'Connecting…', connecting: 'Connecting to Mission Command…', agent_speaking: 'Mission Command is speaking',
  listening: 'Listening: speak now', thinking: 'Checking the mission package…', ended: 'Call ended', error: 'Connection problem' };

type TraceResp = { line: string; verified: boolean; access: 'full' | 'logistics'; turns: { at: string; topic?: string | null; path?: string; src: Source[] }[] };

/** U6 Context card: who is calling, on which line, and what that line is cleared to hear. Rows fill in as identification progresses.
    The callsign itself never reaches the browser; only "verified". */
function ContextCard({ info, tr, live }: { info: Info; tr: TraceResp | null; live: boolean }) {
  const ok = !!tr?.verified;
  const line = ok && tr?.line ? tr.line : info.line;  // after verification: the line the engine recorded, not the console's pick
  const op = ok ? tr?.access === 'full' : line === 'operational';
  const rows: [string, string, 'ok' | 'wait' | 'warn' | 'off'][] = [
    ['Caller ID', info.member.name, live ? 'ok' : 'wait'],
    ['Line', `${LINE[line] ?? line}${line === 'operational' ? '' : ' · restricted'}`, !live ? 'wait' : line === 'operational' ? 'ok' : 'warn'],
    ['Callsign', ok ? 'Verified' : 'Awaiting…', ok ? 'ok' : 'wait'],
    ['Access', !ok ? '—' : info.mode === 'callup' ? (op ? 'Call-up · mission details' : 'Call-up · logistics only') : op ? 'Full mission briefing' : 'Logistics only', !ok ? 'off' : op ? 'ok' : 'warn'],
  ];
  return (
    <section className="ctx" aria-label="Call context">
      <header><span>Call context</span><span className="ctx-sim">SIM caller ID</span></header>
      {rows.map(([k, v, st], i) => (
        <div key={k} className={`ctx-row ${st}`} style={{ ['--i' as string]: i }}><span className="ctx-k">{k}</span><span className="ctx-v">{v}</span>
          <span className="ctx-ic" aria-hidden="true">{st === 'ok' ? '✓' : st === 'warn' ? '!' : st === 'wait' ? '' : ''}</span></div>))}
    </section>
  );
}

function Call() {
  const [info, setInfo] = useState<Info | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [lines, setLines] = useState<{ id: string; text: string }[]>([]);
  const [muted, setMuted] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const room = useRef<Room | null>(null);
  const gate = useRef<MicGate | null>(null);
  const attempt = useRef(0);
  const [tr, setTr] = useState<TraceResp | null>(null);

  useEffect(() => {
    let n = 0, stop = false;
    const load = async () => {
      try { const d = await api<Info>(`/api/calls/${callId}`); if (!stop) { setInfo(d); document.title = `Call · ${d.member.name}`; setPhase('connecting'); } }
      catch { if (!stop && ++n < 20) setTimeout(load, 300); else if (!stop) { setErr('Call not found.'); setPhase('error'); } }
    };
    void load(); return () => { stop = true; };
  }, []);
  useEffect(() => {
    if (!info) return;
    // Stop after 3 failed beats in a row (call ended or server restarted) instead of polling a dead call forever.
    let misses = 0;
    const beat = () => void api(`/api/calls/${callId}/heartbeat`, 'POST', {})
      .then(() => { misses = 0; })
      .catch(() => { if (++misses >= 3) clearInterval(h); });
    const h = setInterval(beat, 5000); beat();
    return () => clearInterval(h);
  }, [info]);

  useEffect(() => {
    if (!info) return;
    let stop = false;
    const poll = () => void api<TraceResp>(`/api/calls/${callId}/trace`).then(d => { if (!stop) setTr(d); }).catch(() => undefined);
    const h = setInterval(poll, 1500); poll();
    return () => { stop = true; clearInterval(h); };
  }, [info]);

  const connect = useCallback(async () => {
    const gen = ++attempt.current; // a later end/unmount invalidates this attempt
    setErr(null); setLines([]); setPhase('connecting');
    let rm: Room;
    gate.current?.dispose();
    const g = createMicGate(async () => { try { await rm.localParticipant.setMicrophoneEnabled(true); } catch { setErr('Microphone permission denied.'); setPhase('error'); } });
    gate.current = g;
    let tok: { token: string; ws_url: string };
    try { tok = await api(`/api/calls/${callId}/token`, 'POST', {}); } catch (e) { setErr((e as Error).message); setPhase('error'); return; }
    if (gen !== attempt.current) { g.dispose(); return; }
    rm = new Room(); room.current = rm;
    rm.on(RoomEvent.TrackSubscribed, (t: RemoteTrack) => { if (t.kind === Track.Kind.Audio) document.body.appendChild(t.attach()); });
    rm.on(RoomEvent.Disconnected, () => setPhase(p => (p === 'ended' ? p : 'error')));
    rm.registerTextStreamHandler('lk.transcription', async (reader, who) => {
      if (who.identity === rm.localParticipant.identity) { for await (const _ of reader) { /* caller speech is never shown */ } return; }
      const id = reader.info.attributes?.['lk.segment_id'] ?? reader.info.id; let acc = '';
      for await (const chunk of reader) {
        acc += chunk; if (/^[\s.…]*$/.test(acc)) continue;
        g.response();
        setLines(ls => { const k = ls.findIndex(l => l.id === id); if (k < 0) return [...ls, { id, text: acc }].slice(-30); const c = ls.slice(); c[k] = { id, text: acc }; return c; });
      }
    });
    rm.registerTextStreamHandler('tool_calls', async reader => { for await (const _ of reader) { /* never stored or shown */ } });
    const onState = (p: RemoteParticipant) => {
      const s = p.attributes['lk.agent.state'];
      if (s === 'speaking') setPhase('agent_speaking'); else if (s === 'thinking') setPhase('thinking'); else if (s === 'listening') setPhase('listening');
    };
    rm.on(RoomEvent.ParticipantAttributesChanged, (_c, p) => { if (p !== rm.localParticipant) onState(p as RemoteParticipant); });
    try { await rm.connect(tok.ws_url, tok.token); } catch { setErr('Could not join the voice room.'); setPhase('error'); return; }
    if (gen !== attempt.current) { g.dispose(); void rm.disconnect(); return; } // ended while joining
    g.identSent(); g.start(); // mic opens after the greeting starts (or 5 s), so the caller does not talk over it
    rm.remoteParticipants.forEach(onState);
  }, []);
  useEffect(() => { if (info?.voice === 'livekit') void connect(); else if (info) { setErr('Jeen Talk voice is not configured on the console.'); setPhase('error'); } return () => { attempt.current++; gate.current?.dispose(); void room.current?.disconnect(); }; }, [info, connect]);

  const end = async () => { attempt.current++; gate.current?.dispose(); setPhase('ended'); await room.current?.disconnect(); await api(`/api/calls/${callId}`, 'DELETE').catch(() => undefined); };
  const toggleMute = () => setMuted(m => { void room.current?.localParticipant.setMicrophoneEnabled(m); return !m; });
  useEffect(() => { const bye = () => navigator.sendBeacon?.(`/api/calls/${callId}/bye`); window.addEventListener('pagehide', bye); return () => window.removeEventListener('pagehide', bye); }, []);

  const lastTurn = tr?.turns[tr.turns.length - 1];
  const lastSrc = lastTurn?.src?.length ? lastTurn : undefined;  // the latest answer's own trace; none -> nothing shown
  return (
    <div className="call">
      <header className="call-h">
        <Brand size={22} />
        <div className="call-who">
          <h1>{info?.mode === 'callup' ? `Call-up · ${info.member.name}` : info?.member.name ?? '…'}</h1>
          {info && <p className="muted">{roleOf(info.member.role)}{info.member.flight ? ` · ${info.member.flight}` : ''} · {info.mission.code}</p>}
          {info && <p className="muted small">Simulated caller ID: {LINE[info.line]}</p>}
        </div>
      </header>
      {info && <ContextCard info={info} tr={tr} live={!['loading', 'connecting', 'error'].includes(phase) || !!tr?.turns.length} />}
      <main className="call-main">
        <div className={`orb ${phase}`} aria-hidden="true"><span /><span /><span /></div>
        <p className="call-status" role="status" aria-live="polite">{err ?? STATUS[phase]}</p>
        {['listening', 'agent_speaking', 'thinking'].includes(phase) && <p className="muted small">Confirm the line, then say your callsign when asked.</p>}
        {/* No live transcript: Jeen Talk streams the agent's words as text chunks, which read as "typing" on screen.
            The call window shows the voice conversation only (status, context card, Source Trace). */}
        <span hidden aria-live="polite">{lines[lines.length - 1]?.text}</span>
        {lastSrc && <div className="call-trace" key={lastSrc.at}><Trace src={lastSrc.src} dark stagger title="Answer built from" /></div>}
      </main>
      <footer className="call-f">
        {phase === 'error' && info?.voice === 'livekit' && <button className="btn primary" onClick={() => void room.current?.disconnect().then(connect)}>Reconnect</button>}
        {phase !== 'ended' && phase !== 'error' && <button className="btn" aria-pressed={muted} onClick={toggleMute}>{muted ? 'Unmute' : 'Mute'}</button>}
        {phase !== 'ended' ? <button className="btn reject" onClick={() => void end()}>End call</button> : <button className="btn" onClick={() => { if (window.parent !== window) window.parent.postMessage({ m03: 'close', id: callId }, location.origin); else window.close(); }}>Close</button>}
      </footer>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<StrictMode><Call /></StrictMode>);
