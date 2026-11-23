import { asciiDigits } from './digits.js';
/** Arrival-time parsing for the standby's spoken answer (English). Same contract as the v6 Hebrew parser. */
export type Eta = { kind: 'time'; hhmm: string } | { kind: 'ambiguous'; hour: number } | { kind: 'on_time' } | { kind: 'decline' } | { kind: 'unclear' };
const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const MORNING = /\b(?:a\.?m\.?|in the morning)\b/, AFTERNOON = /\b(?:p\.?m\.?|in the afternoon|in the evening|tonight|this evening|this afternoon)\b/;
const DECLINE = /\b(?:no|nope|can't|cannot|can not|won't|will not|unable|not coming|not going to make it|decline)\b/;
const ONTIME = /^(?:yes|yeah|yep|affirmative|on time|yes,? on time|i'll be on time|i will be on time|i'll be there on time|right on time)[.!]?$/;
const pad = (n: number) => String(n).padStart(2, '0');
const hm = (h: number, m: number, q: 'am' | 'pm' | null) => { if (q === 'pm' && h < 12) h += 12; if (q === 'am' && h === 12) h = 0; return `${pad(h)}:${pad(m)}`; };

/** 12h reading (1-12, no qualifier): the half-day nearest the target (target 17:10: "five thirty" -> 17:30). */
function near(h: number, m: number, q: 'am' | 'pm' | null, target?: string) {
  if (q || !target || h < 1 || h > 12) return hm(h, m, q);
  const [th, tm] = target.split(':').map(Number); const t = th * 60 + tm;
  const c = [(h % 12) * 60 + m, (h % 12 + 12) * 60 + m];
  const dist = (x: number) => Math.min(Math.abs(x - t), 1440 - Math.abs(x - t));
  const best = c.reduce((a, b) => (dist(b) < dist(a) || (dist(b) === dist(a) && b === h * 60 + m) ? b : a));
  return `${pad(Math.floor(best / 60))}:${pad(best % 60)}`;
}
/** "twenty five" -> 25, "oh five" -> 5, "five" -> 5; null when not a number phrase. */
function words(s: string): number | null {
  const p = s.trim().split(/[\s-]+/);
  if (p[0] === 'oh' && p[1] && NUM[p[1]] < 10) return NUM[p[1]];
  if (p.length === 2 && NUM[p[0]] >= 20 && NUM[p[1]] < 10) return NUM[p[0]] + NUM[p[1]];
  return p.length === 1 && p[0] in NUM ? NUM[p[0]] : null;
}
const W = `(?:${Object.keys(NUM).join('|')})`;
export function parseEta(text: string, target?: string): Eta {
  const s = asciiDigits(text.normalize('NFKC')).toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
  const q = MORNING.test(s) ? 'am' : AFTERNOON.test(s) ? 'pm' : null;
  let m = s.match(/(?<![0-9])([0-9]{1,2})[:.]([0-9]{2})(?![0-9])/);
  if (m && +m[1] < 24 && +m[2] < 60) {
    const lit = m[1].length === 2 && (m[1][0] === '0' || +m[1] >= 13);
    return { kind: 'time', hhmm: lit ? hm(+m[1], +m[2], q) : near(+m[1], +m[2], q, target) };
  }
  m = s.match(/(?<![0-9])([0-9]{1,2}) ?([0-9]{2})(?![0-9])/); // "17 05", "5 30"
  if (m && +m[1] < 24 && +m[2] < 60 && m[0].includes(' ')) return { kind: 'time', hhmm: +m[1] >= 13 ? hm(+m[1], +m[2], q) : near(+m[1], +m[2], q, target) };
  // quarter / half past, X past / to H
  m = s.match(new RegExp(`\\b(quarter|half|${W}(?:[ -]${W})?|[0-9]{1,2})(?: minutes)? (past|after|to|before) (${W}|[0-9]{1,2})\\b`));
  if (m) {
    const mm = m[1] === 'quarter' ? 15 : m[1] === 'half' ? 30 : /^[0-9]+$/.test(m[1]) ? +m[1] : words(m[1]);
    const h = /^[0-9]+$/.test(m[3]) ? +m[3] : NUM[m[3]];
    if (mm !== null && mm < 60 && h <= 23) {
      const tot = /past|after/.test(m[2]) ? h * 60 + mm : h * 60 - mm;
      const hh = Math.floor(((tot % 1440) + 1440) % 1440 / 60), mi = ((tot % 60) + 60) % 60;
      return { kind: 'time', hhmm: hh >= 13 ? hm(hh, mi, q) : near(hh || 12, mi, q, target) };
    }
  }
  // "seventeen ten", "five thirty", "five oh five", "five o'clock"
  m = s.match(new RegExp(`\\b(${W})(?:[ -](o'clock|oh [a-z]+|${W}(?:[ -]${W})?))?\\b`));
  if (m) {
    const h = NUM[m[1]];
    if (h <= 23) {
      if (!m[2] || m[2] === "o'clock") {
        if (h >= 13) return { kind: 'time', hhmm: `${pad(h)}:00` };
        if (q) return { kind: 'time', hhmm: hm(h, 0, q) };
        if (m[2] === "o'clock" || !DECLINE.test(s)) return { kind: 'ambiguous', hour: h };
      } else {
        const mm = words(m[2]);
        if (mm !== null && mm < 60) return { kind: 'time', hhmm: h >= 13 ? hm(h, mm, q) : near(h, mm, q, target) };
      }
    }
  }
  m = s.match(/(?<![0-9:])([0-9]{1,2})(?![0-9:])/);
  if (m && +m[1] < 24) {
    const h = +m[1];
    if (h >= 13 || h === 0 || (m[1].length === 2 && m[1][0] === '0')) return { kind: 'time', hhmm: `${pad(h)}:00` };
    return q ? { kind: 'time', hhmm: hm(h, 0, q) } : { kind: 'ambiguous', hour: h };
  }
  if (DECLINE.test(s)) return { kind: 'decline' };
  if (ONTIME.test(s)) return { kind: 'on_time' };
  return { kind: 'unclear' };
}
const mins = (x: string) => { const [h, m] = asciiDigits(x).split(':').map(Number); return h * 60 + m; };
export const compareEta = (eta: string, target: string) => { const d = mins(eta) - mins(target); return d < 0 ? 'early' : d === 0 ? 'equal' : 'late'; };
export type EtaDecision = { action: 'callup_confirmed'; arrival: string } | { action: 'late_question'; arrival: string } | { action: 'callup_declined' } | { action: 'clarify'; hour: number } | { action: 'unclear' };
export function etaDecision(text: string, target: string): EtaDecision {
  const p = parseEta(text, target);
  if (p.kind === 'time') return compareEta(p.hhmm, target) === 'late' ? { action: 'late_question', arrival: p.hhmm } : { action: 'callup_confirmed', arrival: p.hhmm };
  if (p.kind === 'on_time') return { action: 'callup_confirmed', arrival: target };
  if (p.kind === 'decline') return { action: 'callup_declined' };
  if (p.kind === 'ambiguous') return { action: 'clarify', hour: p.hour };
  return { action: 'unclear' };
}
