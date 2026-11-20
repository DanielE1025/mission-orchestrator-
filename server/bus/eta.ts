import { asciiDigits } from './digits.js';
/** B2 arrival-time parsing (mirror of work/v6logic.py parse_eta / eta_decision; same test vectors). */
export type Eta = { kind: 'time'; hhmm: string } | { kind: 'ambiguous'; hour: number } | { kind: 'on_time' } | { kind: 'decline' } | { kind: 'unclear' };
const HOURW: Record<string, number> = { 'אחת': 1, 'אחד': 1, 'שתיים': 2, 'שתים': 2, 'שלוש': 3, 'ארבע': 4, 'חמש': 5, 'שש': 6, 'שבע': 7, 'שמונה': 8, 'תשע': 9, 'עשר': 10,
  'אחת עשרה': 11, 'אחת-עשרה': 11, 'שתיים עשרה': 12, 'שתים עשרה': 12 };
const MINW: Record<string, number> = { 'חצי': 30, 'רבע': 15, 'עשרה': 10, 'עשר': 10, 'חמישה': 5, 'חמש': 5, 'עשרים': 20, 'עשרים וחמש': 25, 'עשרים וחמישה': 25 };
const MORNING = /בבוקר|לפנות בוקר|בלילה/, AFTERNOON = /אחר הצהריים|אחרי הצהריים|אחה"צ|בערב|בצהריים/;
const DECLINE = /(?<![א-ת])(?:לא (?:יכול|יכולה|אוכל|אגיע|מגיע|מגיעה|אספיק)|אני לא|לא$|^לא(?![א-ת])|מסרב|מסרבת)/;
const ONTIME = /^(?:כן|בזמן|כן,? בזמן|מגיע בזמן|מגיעה בזמן|אגיע בזמן)[.!]?$/;
const alt = (o: Record<string, number>) => Object.keys(o).sort((a, b) => b.length - a.length).map(k => k.replace(/[-]/g, '\\-')).join('|');
const pad = (n: number) => String(n).padStart(2, '0');
const hm = (h: number, m: number, q: 'am' | 'pm' | null) => { if (q === 'pm' && h < 12) h += 12; if (q === 'am' && h === 12) h = 0; return `${pad(h)}:${pad(m)}`; };

/** 12h reading (1-12 with minutes, no qualifier): the half-day nearest the target (target 17:10: "חמש וחצי" -> 17:30). */
function near(h: number, m: number, q: 'am' | 'pm' | null, target?: string) {
  if (q || !target || h < 1 || h > 12) return hm(h, m, q);
  const [th, tm] = target.split(':').map(Number); const t = th * 60 + tm;
  const c = [(h % 12) * 60 + m, (h % 12 + 12) * 60 + m];
  const dist = (x: number) => Math.min(Math.abs(x - t), 1440 - Math.abs(x - t));
  const best = c.reduce((a, b) => (dist(b) < dist(a) || (dist(b) === dist(a) && b === h * 60 + m) ? b : a));
  return `${pad(Math.floor(best / 60))}:${pad(best % 60)}`;
}
export function parseEta(text: string, target?: string): Eta {
  let s = asciiDigits(text.normalize('NFKC')).replace(/־/g, ' ').replace(/[\u0591-\u05C7]/g, '').split(/\s+/).filter(Boolean).join(' ').trim();
  const q = MORNING.test(s) ? 'am' : AFTERNOON.test(s) ? 'pm' : null;
  let m = s.match(/(?<![0-9])([0-9]{1,2})[:.]([0-9]{2})(?![0-9])/);
  if (m && +m[1] < 24 && +m[2] < 60) {
    const lit = m[1].length === 2 && (m[1][0] === '0' || +m[1] >= 13); // "05:30", "17:30": literal 24h
    return { kind: 'time', hhmm: lit ? hm(+m[1], +m[2], q) : near(+m[1], +m[2], q, target) };
  }
  m = s.match(/(?<![0-9:])([0-9]{1,2})(?![0-9:])/);
  if (m && +m[1] < 24) {
    const h = +m[1];
    if (h >= 13 || h === 0 || (m[1].length === 2 && m[1][0] === '0')) return { kind: 'time', hhmm: `${pad(h)}:00` };
    return q ? { kind: 'time', hhmm: hm(h, 0, q) } : { kind: 'ambiguous', hour: h };
  }
  const hw = alt(HOURW), mw = alt(MINW);
  m = s.match(new RegExp(`(?<![א-ת])רבע ל(${hw})(?![א-ת])`));
  if (m) return { kind: 'time', hhmm: near(HOURW[m[1]] - 1 || 12, 45, q, target) };
  m = s.match(new RegExp(`(?<![א-ת])(?:ב|עד |ב-|ב־)?(${hw})(?: ו(${mw})(?: דקות)?)?(?![א-ת])`));
  if (m && m[1]) {
    const h = HOURW[m[1]];
    if (m[2]) return { kind: 'time', hhmm: near(h, MINW[m[2]], q, target) };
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
