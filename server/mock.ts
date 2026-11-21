import type { BusMessage } from './bus/types.js';

// Mock command channel in the REQ-n format agreed with Ragnar. Exact copy-flow wording may differ; parser is tolerant.
const turn = (key: string, speaker: string, q: string, a: string) =>
  `סוג: יומן תדריך\nזמן: SIM\nאיש צוות: ${speaker}\nשאלה: ${q}\nתשובה: ${a}`;
const D = 'כסוף 1 | סרן דניאל | pilot', I = 'כסוף 2 | סרן איתי גל | pilot';

export const SCRIPT: Omit<BusMessage, 'id' | 'timestamp' | 'session_id'>[] = [
  { sender_name: 'P-241', text: turn('P-241', D, 'התחל תדריך', 'שלום סרן דניאל. התדריך שלך מוכן.') },
  { sender_name: 'P-241', text: turn('P-241', D, 'מה מזג האוויר והסיכונים?', 'אובך מ-19:15, ראות 4 ק"מ; איום "תמר".') },
  { sender_name: 'P-241', text: turn('P-241', D, 'מאיה לא מרגישה טוב, תודיע למפקד שאני ממליץ על מחליף', 'הכנתי התראת מוכנות לעמדת הפיקוד.\n\nבקשה לאישור: ⟪REQ-1⟫ [סוג: כוח אדם] [דחיפות: גבוהה] [תוכן: סרן מאיה ברק, נווטת כסוף 1, לא מרגישה טוב. סרן דניאל ממליץ על מחליף.]') },
  { sender_name: 'P-255', text: turn('P-255', I, 'יש עדכון לגבי תדלוק אוויר?', 'אין לי את המידע הזה בחבילת המשימה.\n\nשאלה פתוחה: ⟪REQ-2⟫ תדלוק אוויר בדרך – לא בחבילה') },
];

export class MockBus {
  private msgs: BusMessage[] = []; private n = 0;
  list() { return [...this.msgs]; }
  push(m: Omit<BusMessage, 'id' | 'timestamp' | 'session_id'>) {
    this.msgs.push({ ...m, id: `mock-${++this.n}`, timestamp: new Date(Date.now() + this.n).toISOString(), session_id: 'mbc-console-bus' });
  }
  advance() { const next = SCRIPT[this.msgs.filter(m => m.id.startsWith('mock-') && !/^סוג: (החלטת מפקד|הקפצה מכוננות)/.test(m.text) && !/\nאישור הגעה: /.test(m.text)).length]; if (next) this.push(next); return !!next; }
  decide(crewKey: string, reqId: string, status: string, note: string) {
    this.push({ sender_name: crewKey, text: `סוג: החלטת מפקד\nזמן: SIM\nהחליט: מגדלור 0 | סא״ל רון לוי | commander\nהחלטת מפקד: ⟦${crewKey}⟧ ⟪${reqId}⟫ | נושא: ${reqId} | סטטוס: ${status} | הערה: ${note}` });
  }
  /** Mirrors the flow's routed call-up record (v3 prompt rule 17). */
  callup(standbyKey: string, reqId: string, replaces: string, aircraft: string, callsign: string, partner: string, reportAt: string, note = 'SIM') {
    this.push({ sender_name: standbyKey, text: `סוג: הקפצה מכוננות\nזמן: SIM\nהקפצת כונן: ⟦${standbyKey}⟧ ⟪${reqId}⟫ | מחליף את: ${replaces} | מטוס: ${aircraft} | אות קריאה: ${callsign} | שותף לצוות: ${partner} | שעת התייצבות: ${reportAt} | הערה: ${note}` });
  }
  reset() {
    this.msgs = [];
    // E2E needs deterministic fixtures so a pending replacement request always exists.
    if (process.env.MBC_E2E_FIXTURE === '1') for (const m of SCRIPT) this.push(m);
  }
}
