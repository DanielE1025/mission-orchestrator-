import { genderOf, gw } from './gender';
export { genderOf, gw };
// UI copy from UX-SPEC §7. {x} placeholders are filled by t().
export const he = {
  'app.title': 'לוח בקרה', 'app.subtitle': 'משימה SD-01', 'app.skip': 'דלג לתיבת הפיקוד', 'app.demo': 'מצב הדגמה', 'app.demo_note': 'נתונים מדומים, ללא חיבור לערוץ אמיתי',
  'crew.heading': 'צוות אוויר · משימה SD-01',
  'crew.status.not_called': 'לא נקרא', 'crew.status.in_call': 'בשיחה', 'crew.status.briefed': 'תדריך הושלם', 'crew.status.replaced': 'הוחלף',
  'crew.awaiting_id': 'ממתין לזיהוי', 'crew.on_hold': 'בשיחה · בהמתנה', 'crew.active_call': 'שיחה פעילה',
  'crew.call': 'התחל שיחה', 'crew.call.opening': 'פותח…', 'crew.eta': 'הגעה משוערת {n} ד׳', 'crew.eta.arrived': 'בהגעה לבסיס',
  'crew.topics': 'נושאים', 'crew.questions': '{n} שאלה פתוחה', 'crew.requests': '{n} בקשה: {status}',
  'alert.unbriefed': '{n} אנשי צוות טרם תודרכו: {names}', 'alert.unbriefed.urgent': '{name}: הגעה בעוד {n} ד׳, עדיין בלי תדריך', 'alert.unbriefed.urgent_f': '{name} מגיעה בעוד {n} ד׳ וטרם תודרכה', 'alert.unbriefed.urgent_m': '{name} מגיע בעוד {n} ד׳ וטרם תודרך',
  'alert.call_next': 'התקשר לבא בתור',
  'inbox.heading': 'תיבת פיקוד', 'inbox.pending': 'ממתין', 'inbox.done': 'טופל', 'inbox.request': 'בקשה', 'inbox.question': 'שאלה פתוחה',
  'inbox.urgent': 'דחיפות גבוהה', 'inbox.from': 'מאת: {name} · {callsign}', 'inbox.replacement': 'מחליף מוצע',
  'inbox.no_standby': 'אין כונן זמין לתפקיד זה', 'inbox.approve': 'אשר', 'inbox.reject': 'דחה', 'inbox.forward': 'העבר', 'inbox.reply': 'השב',
  'inbox.sending': 'שולח…', 'inbox.waiting_channel': 'ממתין לאישור מהערוץ…', 'inbox.slow_flow': 'Langflow איטי כרגע. ההחלטה תופיע ברגע שתירשם.', 'inbox.seq_request': 'בקשה #{n}', 'inbox.seq_question': 'שאלה פתוחה #{n}', 'inbox.approved': '✓ אושר · {time} · יימסר ל{name} בתור הבא שלו', 'inbox.rejected': '✕ נדחה · {time}', 'inbox.misrouted': 'ההחלטה נרשמה עם יעד שגוי ({to}). נדרש טיפול ידני',
  'inbox.in_progress': 'בתהליך', 'inbox.callup_pending': 'ממתין לאישור הגעה · יעד', 'inbox.callup_late': 'הגעה מאוחרת: {eta} (יעד {target})',
  'inbox.callup_confirmed_f': 'אישרה הגעה · {eta}', 'inbox.callup_confirmed_m': 'אישר הגעה · {eta}', 'inbox.callup_confirmed_n': '· אישור הגעה · {eta}', 'inbox.call_again': 'התקשר שוב ל{name}', 'inbox.no_answer': 'אין מענה להקפצה', 'inbox.declined': 'המחליף/ה סירב/ה',
  'inbox.accept_eta': 'קבל {eta}', 'inbox.no_eta': 'אין שעה לאישור. אפשר לבקש שעה מלאה בשיחה חוזרת.',
  'call.mic_gate': 'המיקרופון ייפתח מיד', 'call.mic_open': 'המיקרופון פתוח. אפשר לדבר.',
  'inbox.forwarded': '↗ הועבר · {time}', 'inbox.answered': '✓ נענתה · {time}', 'inbox.delivered': 'נמסר',
  'inbox.failed': 'השליחה נכשלה. ההחלטה לא נרשמה.', 'inbox.retry': 'נסה שוב', 'inbox.call_replacement': 'קרא ל{name}',
  'inbox.empty': 'אין פריטים ממתינים. בקשות ושאלות מהצוות יופיעו כאן בזמן אמת.', 'inbox.done_empty': 'עדיין לא טופלו פריטים.',
  'inbox.reject_reason': 'סיבה (יימסר לאיש הצוות)', 'inbox.send_reject': 'שלח דחייה', 'inbox.cancel': 'ביטול',
  'inbox.reply_label': 'תשובה לאיש הצוות', 'inbox.send_reply': 'שלח תשובה', 'inbox.offline': 'אין חיבור',
  'standby.heading': 'כוננות', 'standby.available': 'זמין/ה', 'standby.assigned': 'מיועד/ת להחלפה · מחליף/ה את {name}',
  'standby.in_callup': 'בשיחת קריאה', 'standby.called': 'הוקפצה', 'standby.call': 'קריאה', 'standby.report': 'התייצבות אפשרית {time}',
  'standby.empty': 'אין כוננים מוגדרים',
  'log.heading': 'לוג חי', 'log.pause': 'עצור גלילה', 'log.filter': 'סינון', 'log.all': 'הכול', 'log.requests': 'בקשות', 'log.decisions': 'החלטות',
  'log.questions': 'שאלות', 'log.empty': 'עדיין אין שיחות. לחץ \u201Cהתחל שיחה\u201D ליד איש צוות.', 'log.new': '↓ {n} הודעות חדשות',
  'log.expand': 'הרחב לוג', 'log.collapse': 'כווץ לוג',
  'reset.button': 'איפוס דמו', 'reset.disabled_live': 'האיפוס כבוי במצב חי', 'log.history': 'היסטוריה ({n})', 'reset.title': 'לאפס את הדמו?', 'reset.confirm': 'אפס', 'reset.done': 'הדמו אופס', 'reset.failed': 'האיפוס נכשל',
  'reset.body': 'פעולה זו מוחקת את כל ההודעות בערוץ הפיקוד של הקונסולה (mbc-console-bus) ומחזירה את כל אנשי הצוות ל\u05F3לא נקרא\u05F3. ערוץ ההדגמה המקורי לא מושפע.',
  'conn.live': 'חי', 'conn.reconnecting': 'מתחבר מחדש…', 'conn.down': 'מנותק', 'conn.retry': 'התחבר מחדש',
  'readiness.ok': 'תקינה', 'readiness.risk': 'בסיכון', 'readiness.no_go': 'לא כשירה',
  'readiness.line': 'תודרכו {b}/{t} · בשיחה {c} · פתוחים {p} · מוכנות:',
  'call.connecting': 'מתחבר לשיחה…', 'call.mic': 'נדרשת גישה למיקרופון. אשר בחלון של הדפדפן.', 'call.agent_speaking': 'הסוכן מדבר…',
  'call.listening': 'מקשיב…', 'call.thinking': 'מעבד…', 'call.slow': 'לוקח יותר מהרגיל…', 'call.id_hint': 'אמור את הקוד האישי שלך (4 ספרות) כשתתבקש.',
  'call.id_rejected': 'הקוד לא אומת. השיחה ננעלה.', 'call.end': 'סיים שיחה', 'call.ended': 'השיחה הסתיימה', 'call.close': 'סגור חלון',
  'call.popup_blocked': 'הדפדפן חסם את חלון השיחה. אפשר חלונות קופצים ל־localhost ונסה שוב.',
  'call.on_hold': 'בהמתנה · המיקרופון פעיל בחלון אחר', 'call.take_back': 'החזר את השיחה לכאן', 'call.mute': 'השתק', 'call.unmute': 'בטל השתקה',
  'call.error': 'החיבור נותק.', 'call.reconnect': 'התחבר מחדש', 'call.callup_title': 'קריאה לכוננות · {name}', 'call.callup_tag': 'קריאה',
  'call.mock_note': 'מצב הדגמה: אין קול אמיתי. השתמש בכפתורי הסימולציה.',
} as const;
const ROLE: Record<string, [string, string, string]> = { pilot: ['טייסת', 'טייס', 'טייס/ת'], navigator: ['נווטת', 'נווט', 'נווט/ת'], commander: ['מפקדת', 'מפקד', 'מפקד/ת'] };
export const isFemale = (name: string) => genderOf(name) === 'f';
export const roleOf = (c: { role: string; name: string }) => { const r = ROLE[c.role]; return r ? gw(c.name, ...r) : c.role; };
export type Key = keyof typeof he;
export const t = (k: Key, vars: Record<string, string | number> = {}) =>
  he[k].replace(/\{(\w+)\}/g, (_, v) => String(vars[v] ?? ''));
