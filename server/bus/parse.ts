import type { BusEvent, BusMessage } from './types.js';
import { asciiDigits } from './digits.js';

const field = (text: string, name: string) => text.match(new RegExp(`^${name}:\\s*(.*)$`, 'mi'))?.[1]?.trim() ?? '';
const bracket = (line: string, name: string) => line.match(new RegExp(`\\[${name}:\\s*([^\\]]*)\\]`, 'i'))?.[1]?.trim() ?? '';
// ⟪REQ-n⟫ is the agreed form (doesn't collide with the flow's ⟦[A-Z]+-\d+⟧ target regex); ⟦REQ-n⟧ / #REQ-n tolerated.
const reqToken = (s: string) => s.match(/(?:⟪\s*|⟦\s*|#)(REQ-\d+)/)?.[1] ?? null;
const keyToken = (s: string) => s.match(/⟦\s*([A-Z]+-\d+)\s*⟧/g)?.map(t => t.slice(1, -1).trim()).find(t => !t.startsWith('REQ-')) ?? null;
const stripTokens = (s: string) => s.replace(/⟦[^⟧]*⟧\s*|⟪[^⟫]*⟫\s*|#REQ-\d+\s*/g, '').trim();
const MACHINE = /^(OPEN QUESTION|REQUEST FOR APPROVAL|COMMANDER DECISION|STANDBY CALL-UP|ARRIVAL CONFIRMATION):/i;

/* ---- Personal-code redaction (server side, every text field, before anything reaches a client) ---- */
export const CODE_MASK = '‹PIN›';
const HEB = 'A-Za-z\\u0590-\\u05FF';
const DIGIT_WORDS = 'zero|oh|one|two|three|four|five|six|seven|eight|nine|אפס|אחת|אחד|שתיים|שתים|שניים|שנים|שתי|שלוש|שלושה|ארבע|ארבעה|חמש|חמישה|שש|שישה|שבע|שבעה|שמונה|תשע|תשעה';
const W = `(?:ו?(?:${DIGIT_WORDS}))`;
const SEP = '(?:[\\s,.\\-–־]+(?:and[\\s,]+)?)';
const RE_WORDS = new RegExp(`(?<![${HEB}])${W}(?:${SEP}${W}){3}(?![${HEB}])`, 'gi');
// Lookarounds keep times (05:10, 12:15:56), dates (2026-11-19) and ids (REQ-121508241, P-241) intact.
const RE_SPLIT = /(?<![\d:./\-])\d(?:[\s,\-–־]{1,3}\d){3}(?![\d:./\-])/g;      // 4 8 2 1 · 4-8-2-1
const RE_PAIRS = /(?<![\d:./\-])\d{2}[\s\-–־]{1,3}\d{2}(?![\d:./\-])/g;          // 48 21 · 48-21
const RE_PLAIN = /(?<!\d[:.])(?<![\d./\-])\d{4}(?![\d./\-])(?!:\d)/g;            // bare 4-digit code, e.g. name::<code>
export const redactCodes = (s: string) =>
  s.replace(RE_WORDS, CODE_MASK).replace(RE_SPLIT, CODE_MASK).replace(RE_PAIRS, CODE_MASK).replace(RE_PLAIN, CODE_MASK);

/** Parses one command-channel message into zero or more events. Never throws on unknown text. */
export function parseMessage(raw: BusMessage): BusEvent[] {
  // v6: Unicode digits → ASCII first (an LLM wrote 'REQ-173535١'; JS \d misses it), then redact codes on the normalized text.
  const m = { ...raw, sender_name: asciiDigits(raw.sender_name), text: redactCodes(asciiDigits(raw.text)) };
  const out: BusEvent[] = [];
  const type = field(m.text, 'Type').toLowerCase();
  const at = m.timestamp;

  if (type === 'briefing log') {
    const lines = (m.text.split(/^Answer:\s*/m)[1] ?? '').split('\n');
    out.push({ kind: 'turn', id: m.id, at, crewKey: m.sender_name, speaker: field(m.text, 'Crew'),
      question: field(m.text, 'Question'), answer: lines.filter(l => !MACHINE.test(l.trim())).join('\n').trim() });
    lines.forEach((rawLine, i) => {
      const l = rawLine.trim();
      if (/^REQUEST FOR APPROVAL:/i.test(l)) {
        out.push({ kind: 'request', id: reqToken(l) ?? `${m.id}#${i}`, busMessageId: m.id, at, crewKey: m.sender_name,
          type: bracket(l, 'Category') || bracket(l, 'Type'), urgency: bracket(l, 'Urgency'), text: bracket(l, 'Content') || bracket(l, 'Report') || stripTokens(l.replace(/^REQUEST FOR APPROVAL:\s*/i, '')) });
      } else if (/^OPEN QUESTION:/i.test(l)) {
        out.push({ kind: 'question', id: reqToken(l) ?? `${m.id}#${i}`, at, crewKey: m.sender_name, text: stripTokens(l.replace(/^OPEN QUESTION:\s*/i, '')) });      } else if (/^ARRIVAL CONFIRMATION:/i.test(l)) {
        const v = l.split('|').map(x => x.trim()); const f = (n: string) => v.find(x => x.toLowerCase().startsWith(`${n.toLowerCase()}:`))?.slice(n.length + 1).trim() ?? '';
        out.push({ kind: 'arrival', id: `${m.id}#${i}`, at, crewKey: m.sender_name, reqId: reqToken(l), eta: f('ETA'), target: f('Target'), status: f('Status') });
      }
    });
    return out;
  }

  const pipes = (line: string) => {
    const parts = line.split('|').map(p => p.trim());
    return (name: string) => parts.find(p => p.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim() ?? '';
  };
  if (type === 'commander decision') {
    // The commander's own turn also contains this line; only the routed record (type החלטת מפקד) counts.
    const line = m.text.split('\n').find(l => /^COMMANDER DECISION:/i.test(l)) ?? '';
    const v = pipes(line);
    out.push({ kind: 'decision', id: m.id, at, crewKey: keyToken(line) ?? m.sender_name, reqId: reqToken(line),
      topic: v('Subject'), status: v('Status'), note: v('Note') });
  } else if (type === 'standby call-up') {
    const line = m.text.split('\n').find(l => /^STANDBY CALL-UP:/i.test(l)) ?? '';
    const v = pipes(line);
    out.push({ kind: 'callup', id: m.id, at, crewKey: keyToken(line) ?? m.sender_name, reqId: reqToken(line),
      replaces: v('Replaces'), aircraft: v('Aircraft'), callsign: v('Callsign'), partner: v('Crew partner'), reportAt: v('Report time'), note: v('Note') });
  }
  return out;
}

/** Langflow returns "2026-11-20 10:15:38.120320 UTC"; browsers can't parse that. Normalize to ISO-8601 (ms). */
export const normTs = (ts: string) => {
  const m = ts.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?\s*(UTC|Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return ts;
  const frac = (m[3] ?? '.000').slice(0, 4).padEnd(4, '0');
  const tz = !m[4] || m[4] === 'UTC' ? 'Z' : m[4];
  return `${m[1]}T${m[2]}${frac}${tz}`;
};
export const parseAll = (msgs: BusMessage[]) =>
  msgs.map(m => ({ ...m, timestamp: normTs(m.timestamp) })).sort((a, b) => a.timestamp.localeCompare(b.timestamp)).flatMap(parseMessage);
