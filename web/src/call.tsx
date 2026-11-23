/* Call window (UX-SPEC §3.5). URL carries only an opaque call id.
   Security: tool_calls are never read into state, logged or rendered (they carry crew_id + code).
   User speech turns are never shown (strongest reading of NTK-10); agent turns pass through redactCodes. */
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Room, RoomEvent, Track, type RemoteParticipant, type RemoteTrack } from 'livekit-client';
import { redactCodes } from '../../server/bus/parse';
import { lineLabel, roleOf, t } from './en';
import type { Line } from './types-v2';
import { createMicGate, type MicGate } from './micgate';
import { MuteButton } from './mutebutton';
import { JeenLogo } from './brand';
import './fonts.css';
import './styles.css';

type Phase = 'loading' | 'connecting' | 'prebinding' | 'mic_permission' | 'agent_speaking' | 'listening' | 'thinking' | 'on_hold' | 'ended' | 'error';
type Member = { key: string; name: string; role: string; callsign?: string };
type Info = { crewKey: string; mode: 'briefing' | 'callup'; member: Member; voice: 'livekit' | 'mock' };
type TranscriptLine = { id: string; text: string };

const params = new URLSearchParams(location.search);
const callId = params.get('id') ?? '';
const simLine = (params.get('line') as Line | null) ?? 'operational';
const api = (path: string, method = 'GET', body?: unknown) => fetch(path, {
  // Content-Type only with a body: Fastify rejects an empty JSON body with 400 (that broke "end call" via DELETE).
  method, headers: method === 'GET' ? {} : { 'X-MBC-Console': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
  body: body === undefined ? undefined : JSON.stringify(body),
});
/** "סרן נועה אדלר" → "נועה": the name the agent matches in "זיהוי מראש:". */
export const spokenName = (full: string) => full.split(/\s+/)[1] ?? full;
const mic = new BroadcastChannel('mbc-mic');

function Call() {
  const [info, setInfo] = useState<Info | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [muted, setMuted] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [slow, setSlow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const room = useRef<Room | null>(null);
  const prebound = useRef(false);
  const gate = useRef<MicGate | null>(null);
  const [micGate, setMicGate] = useState(true); // §8: closed until the gate opens
  const [micMsg, setMicMsg] = useState('');

  // 1. resolve the opaque id (the console registers it right after window.open; retry briefly)
  useEffect(() => {
    let n = 0; let stop = false;
    const tryLoad = async () => {
      const r = await api(`/api/calls/${callId}`).catch(() => null);
      if (stop) return;
      if (r?.ok) { const d: Info = await r.json(); setInfo(d); document.title = `Call · ${d.member.name}`; setPhase('connecting'); return; }
      if (++n < 15) setTimeout(tryLoad, 300); else { setErr(t('call.not_found')); setPhase('error'); }
    };
    void tryLoad(); return () => { stop = true; };
  }, []);

  // 2. heartbeat + single active mic across call windows
  useEffect(() => {
    if (!info) return;
    const beat = () => void api(`/api/calls/${callId}/heartbeat`, 'POST', { onHold });
    beat(); const h = setInterval(beat, 5000);
    return () => clearInterval(h);
  }, [info, onHold]);
  useEffect(() => {
    if (!info) return;
    mic.postMessage({ take: callId });
    mic.onmessage = e => { if (e.data?.take && e.data.take !== callId) { setOnHold(true); void room.current?.localParticipant.setMicrophoneEnabled(false); } };
  }, [info]);
  const takeBack = () => { mic.postMessage({ take: callId }); setOnHold(false); if (!muted && gate.current?.isOpen()) void room.current?.localParticipant.setMicrophoneEnabled(true); };

  // 3. thinking > 12 s → "slow"
  useEffect(() => { setSlow(false); if (phase !== 'thinking') return; const h = setTimeout(() => setSlow(true), 12000); return () => clearTimeout(h); }, [phase]);

  // 4. LiveKit voice
  const connect = useCallback(async (i: Info) => {
    setErr(null); setLines([]); prebound.current = false; setPhase('connecting'); setMicGate(true); setMicMsg('');
    gate.current?.dispose();
    const openMic = async () => {
      try { if (!onHoldRef.current && !mutedRef.current) await rm.localParticipant.setMicrophoneEnabled(true); } catch { setErr(t('call.mic_denied')); setPhase('error'); return; }
      setMicGate(false); setMicMsg(t('call.mic_open')); // one polite announcement; focus does not move
      setPhase(p => (p === 'mic_permission' || p === 'prebinding' || p === 'connecting' ? 'listening' : p));
    };
    const g = createMicGate(() => { void openMic(); }); gate.current = g;
    const r = await api(`/api/calls/${callId}/token`, 'POST', {}).catch(() => null);
    if (!r?.ok) { setErr(t('call.no_voice')); setPhase('error'); return; }
    const { token, ws_url } = await r.json() as { token: string; ws_url: string };
    const rm = new Room(); room.current = rm;

    rm.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => { if (track.kind === Track.Kind.Audio) document.body.appendChild(track.attach()); });
    rm.on(RoomEvent.Disconnected, () => { setPhase(p => (p === 'ended' ? p : 'error')); setErr(e => e ?? t('call.error')); });
    // Agent turns only. Each stream is one segment; update it as chunks arrive.
    rm.registerTextStreamHandler('lk.transcription', async (reader, who) => {
      if (who.identity === rm.localParticipant.identity) { for await (const _ of reader) { /* drop user speech */ } return; }
      const id = reader.info.attributes?.['lk.segment_id'] ?? reader.info.id; let acc = '';
      for await (const chunk of reader) {
        acc += chunk; const text = redactCodes(acc);
        if (/^[\s.…]*$/.test(text)) continue; // the agent's silent ack of the early identification
        gate.current?.response(); // real agent text (counts only after the early identification was sent)
        setLines(ls => { const k = ls.findIndex(l => l.id === id); if (k < 0) return [...ls, { id, text }].slice(-40); const c = ls.slice(); c[k] = { id, text }; return c; });
      }
    });
    rm.registerTextStreamHandler('tool_calls', async reader => { for await (const _ of reader) { /* never stored, logged or shown */ } });

    // The name is spoken by an EXACT greeting that the server sets on the copy agent before minting the token
    // ("היי נועה, כאן עמדת הפיקוד..."), so no LLM writes the opening and nothing is sent over chat (the old
    // "זיהוי מראש" message raced the greeting: doubled or silent openings). The agent takes the name from its greeting.
    let sawSpeaking = false;
    const prebind = async () => {
      if (prebound.current) return; prebound.current = true; setPhase('prebinding');
      g.identSent();
      // Show the permission hint only if the browser will actually prompt.
      const perm = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).then(p => p.state).catch(() => 'prompt');
      if (perm !== 'granted') setPhase(p => (p === 'prebinding' ? 'mic_permission' : p));
      // the mic itself is opened by the gate (a response after the early-ident, or 5 s)
    };
    const onAgentState = (p: RemoteParticipant) => {
      const s = p.attributes['lk.agent.state'];
      if (s === 'speaking') { sawSpeaking = true; setPhase('agent_speaking'); }
      else if (s === 'thinking') setPhase('thinking');
      else if (s === 'listening' && (sawSpeaking || prebound.current)) setPhase('listening');
    };
    rm.on(RoomEvent.ParticipantAttributesChanged, (_c, p) => { if (p !== rm.localParticipant) onAgentState(p as RemoteParticipant); });
    rm.on(RoomEvent.ParticipantConnected, p => { if (p.isAgent || /agent/i.test(p.identity)) void prebind(); }); // the agent joined after us
    try { await rm.connect(ws_url, token); } catch { setErr(t('call.error')); setPhase('error'); return; }
    g.start(); // at most 5 s from here, even if the early identification is never sent
    if (rm.remoteParticipants.size > 0) void prebind(); // the agent was already in the room
    rm.remoteParticipants.forEach(onAgentState);
  }, []);
  const onHoldRef = useRef(onHold); onHoldRef.current = onHold;
  const mutedRef = useRef(muted); mutedRef.current = muted;
  useEffect(() => { if (info?.voice === 'livekit') void connect(info); return () => { void room.current?.disconnect(); }; }, [info, connect]);

  const end = async () => { setPhase('ended'); await room.current?.disconnect(); await api(`/api/calls/${callId}`, 'DELETE'); };
  // Reconnect = new session (the code is required again), per §3.5.
  const reconnect = () => { if (info) void room.current?.disconnect().then(() => connect(info)); };
  const toggleMute = useCallback(() => { if (!gate.current?.isOpen()) return; // §8: disabled while the gate is closed
    setMuted(m => { const n = !m; void room.current?.localParticipant.setMicrophoneEnabled(!n && !onHoldRef.current); return n; }); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'm' && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement)) toggleMute(); if (e.key === 'Escape') e.preventDefault(); };
    window.addEventListener('keydown', k); const bye = () => navigator.sendBeacon?.(`/api/calls/${callId}/bye`);
    window.addEventListener('pagehide', bye); return () => { window.removeEventListener('keydown', k); window.removeEventListener('pagehide', bye); };
  }, [toggleMute]);

  // Mock: no voice; drive the scripted bus from here.
  const advance = () => void api('/api/mock/advance', 'POST', {});

  const status: Record<Phase, string> = {
    loading: t('call.connecting'), connecting: t('call.connecting'), prebinding: t('call.prebinding', { name: info?.member.name ?? '' }),
    mic_permission: t('call.mic'), agent_speaking: t('call.agent_speaking'), listening: t('call.listening'),
    thinking: slow ? t('call.slow') : t('call.thinking'), on_hold: t('call.on_hold'), ended: t('call.ended'), error: err ?? t('call.error'),
  };
  const gated = info?.voice === 'livekit' && micGate && phase !== 'ended' && phase !== 'error';
  const shown: Phase = onHold && phase !== 'ended' ? 'on_hold' : gated && phase !== 'agent_speaking' ? 'connecting' : phase;
  // Voice indicator (§3.5): colour + always the status text beside it, never colour alone.
  const orb: Record<Phase, string> = { loading: 'c-muted', connecting: 'c-muted', prebinding: 'c-warn', mic_permission: 'c-warn',
    agent_speaking: 'c-info', listening: 'c-ok', thinking: 'c-accent', on_hold: 'c-muted', ended: 'c-muted', error: 'c-danger' };
  const speaking = shown === 'agent_speaking';
  return (
    <div className="call">
      <header>
        <div className="call-head">
          <div>
            <h1>{info?.mode === 'callup' ? t('call.callup_title', { name: info.member.name }) : info?.member.name ?? '…'}</h1>
            {info && <p className="muted">{roleOf(info.member)}{info.member.callsign && ` · ${info.member.callsign}`}</p>}
            <p className="muted">{t('call.line_header', { line: lineLabel(simLine) })}</p>
          </div>
          <JeenLogo size={24} />
        </div>
      </header>
      <main>
      <div className={`voice ${orb[shown]}${speaking ? ' speaking' : ''}`} aria-hidden="true">
        <div className="voice-core" />
        {speaking && <>
          <div className="voice-ring r1" />
          <div className="voice-ring r2" />
          <div className="voice-ring r3" />
        </>}
      </div>
      <p className={`phase ${orb[shown]}`} role="status" aria-live="polite">{status[shown]}</p>
      {shown === 'prebinding' && <p className="muted">{t('call.wait_greeting')}</p>}
      {['listening', 'agent_speaking', 'thinking'].includes(shown) && <p className="muted">{t('call.id_hint')}</p>}
      {info?.voice === 'mock' && phase !== 'ended' && <section className="mock" aria-label="Simulation">
        <p className="muted">{t('call.mock_note')}</p>
        <button type="button" className="btn-secondary" onClick={advance}>{t('call.mock_advance')}</button>
      </section>}
      <p className="sr-only" role="status" aria-live="polite">{micMsg}</p>
      <ol className="transcript" aria-live="off" aria-label="Agent transcript">{lines.map(l => <li key={l.id}>{l.text}</li>)}</ol>
      </main>
      <footer>
        {shown === 'on_hold' && <button className="btn-primary" onClick={takeBack}>{t('call.take_back')}</button>}
        {phase === 'error' && info?.voice === 'livekit' && <button type="button" className="btn-primary" onClick={reconnect}>{t('call.reconnect')}</button>}
        {phase !== 'ended' && info?.voice === 'livekit' && <MuteButton gated={gated} muted={muted} onToggle={toggleMute} />}
        {phase !== 'ended' ? <button className="btn-danger" onClick={() => void end()}>{t('call.end')}</button>
          : <button className="btn-secondary" onClick={() => window.close()}>{t('call.close')}</button>}
      </footer>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<StrictMode><Call /></StrictMode>);
