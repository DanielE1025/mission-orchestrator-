import type { BusEvent, BusMessage } from './types.js';
import { asciiDigits } from './digits.js';

const field = (text: string, name: string) => text.match(new RegExp(`^${name}:\\s*(.*)$`, 'm'))?.[1]?.trim() ?? '';
const bracket = (line: string, name: string) => line.match(new RegExp(`\\[${name}:\\s*([^\\]]*)\\]`))?.[1]?.trim() ?? '';
// ⟪REQ-n⟫ is the agreed form (doesn't collide with the flow's ⟦[A-Z]+-\d+⟧ target regex); ⟦REQ-n⟧ / #REQ-n tolerated.
const reqToken = (s: string) => s.match(/(?:⟪\s*|⟦\s*|#)(REQ-\d+)/)?.[1] ?? null;
const keyToken = (s: string) => s.match(/⟦\s*([A-Z]+-\d+)\s*⟧/g)?.map(t => t.slice(1, -1).trim()).find(t => !t.startsWith('REQ-')) ?? null;
const stripTokens = (s: string) => s.replace(/⟦[^⟧]*⟧\s*|⟪[^⟫]*⟫\s*|#REQ-\d+\s*/g, '').trim();
const MACHINE = /^(שאלה פתוחה|בקשה לאישור|החלטת מפקד|הקפצת כונן|אישור הגעה):/;

/* ---- Personal-code redaction (server side, every text field, before anything reaches a client) ---- */
export const CODE_MASK = '‹קוד זיהוי›';
const HEB = '\\u0590-\\u05FF';
const DIGIT_WORDS = 'אפס|אחת|אחד|שתיים|שתים|שניים|שנים|שתי|שלוש|שלושה|ארבע|ארבעה|חמש|חמישה|שש|שישה|שבע|שבעה|שמונה|תשע|תשעה';
const W = `(?:ו?(?:${DIGIT_WORDS}))`;
const SEP = '[\\s,.\\-–־]+';
const RE_WORDS = new RegExp(`(?<![${HEB}])${W}(?:${SEP}${W}){3}(?![${HEB}])`, 'g');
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
  const type = field(m.text, 'סוג');
  const at = m.timestamp;

  if (type === 'יומן תדריך') {
    const lines = (m.text.split(/^תשובה:\s*/m)[1] ?? '').split('\n');
    out.push({ kind: 'turn', id: m.id, at, crewKey: m.sender_name, speaker: field(m.text, 'איש צוות'),
      question: field(m.text, 'שאלה'), answer: lines.filter(l => !MACHINE.test(l.trim())).join('\n').trim() });
    lines.forEach((rawLine, i) => {
      const l = rawLine.trim();
      if (l.startsWith('בקשה לאישור:')) {
        out.push({ kind: 'request', id: reqToken(l) ?? `${m.id}#${i}`, busMessageId: m.id, at, crewKey: m.sender_name,
          type: bracket(l, 'סוג'), urgency: bracket(l, 'דחיפות'), text: bracket(l, 'תוכן') || bracket(l, 'דיווח') || stripTokens(l.replace(/^בקשה לאישור:\s*/, '')) });
      } else if (l.startsWith('שאלה פתוחה:')) {
        out.push({ kind: 'question', id: reqToken(l) ?? `${m.id}#${i}`, at, crewKey: m.sender_name, text: stripTokens(l.replace(/^שאלה פתוחה:\s*/, '')) });      } else if (l.startsWith('אישור הגעה:')) {
        const v = l.split('|').map(x => x.trim()); const f = (n: string) => v.find(x => x.startsWith(`${n}:`))?.slice(n.length + 1).trim() ?? '';
        out.push({ kind: 'arrival', id: `${m.id}#${i}`, at, crewKey: m.sender_name, reqId: reqToken(l), eta: f('שעה'), target: f('יעד'), status: f('סטטוס') });
      }
    });
    return out;
  }

  const pipes = (line: string) => {
    const parts = line.split('|').map(p => p.trim());
    return (name: string) => parts.find(p => p.startsWith(`${name}:`))?.slice(name.length + 1).trim() ?? '';
  };
  if (type === 'החלטת מפקד') {
    // The commander's own turn also contains this line; only the routed record (type החלטת מפקד) counts.
    const line = m.text.split('\n').find(l => l.startsWith('החלטת מפקד:')) ?? '';
    const v = pipes(line);
    out.push({ kind: 'decision', id: m.id, at, crewKey: keyToken(line) ?? m.sender_name, reqId: reqToken(line),
      topic: v('נושא'), status: v('סטטוס'), note: v('הערה') });
  } else if (type === 'הקפצה מכוננות') {
    const line = m.text.split('\n').find(l => l.startsWith('הקפצת כונן:')) ?? '';
    const v = pipes(line);
    out.push({ kind: 'callup', id: m.id, at, crewKey: keyToken(line) ?? m.sender_name, reqId: reqToken(line),
      replaces: v('מחליף את'), aircraft: v('מטוס'), callsign: v('אות קריאה'), partner: v('שותף לצוות'), reportAt: v('שעת התייצבות'), note: v('הערה') });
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
