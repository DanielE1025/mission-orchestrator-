import type { BusMessage } from './bus/types.js';

// Mock command channel in the same English record format as the copy flow (flow/en-nodes.json).
const turn = (key: string, speaker: string, q: string, a: string) =>
  `Type: Briefing log\nTime: SIM\nCrew: ${speaker}\nQuestion: ${q}\nAnswer: ${a}`;
const D = 'Silver 1 | Capt. Daniel Carter | pilot | operational', E = 'Silver 2 | Capt. Ethan Cole | pilot | operational';

export const SCRIPT: Omit<BusMessage, 'id' | 'timestamp' | 'session_id'>[] = [
  { sender_name: 'P-241', text: turn('P-241', D, 'Start briefing', 'Thanks, Daniel. You\'re verified. Your briefing is ready.') },
  { sender_name: 'P-241', text: turn('P-241', D, 'What\'s the weather and the threats?', 'Haze from 19:15, visibility 4 kilometers; simulated SAM site "Tamar" near the target.') },
  { sender_name: 'P-241', text: turn('P-241', D, 'Maya isn\'t feeling well, tell the commander I recommend a replacement', 'I\'ve sent a readiness alert to Mission Command. I\'ll update you as soon as it\'s handled.\n\nREQUEST FOR APPROVAL: ⟪REQ-1⟫ [Category: personnel] [Urgency: high] [Content: Capt. Maya Brooks, navigator Silver 1, isn\'t feeling well. Capt. Carter recommends a replacement.]') },
  { sender_name: 'P-255', text: turn('P-255', E, 'Any update on air-to-air refueling?', 'I don\'t have that in the mission package. I\'ve logged it as an open question for the commander.\n\nOPEN QUESTION: ⟪REQ-2⟫ Air-to-air refueling on the route is not in the package') },
];

export class MockBus {
  private msgs: BusMessage[] = []; private n = 0;
  list() { return [...this.msgs]; }
  push(m: Omit<BusMessage, 'id' | 'timestamp' | 'session_id'>) {
    this.msgs.push({ ...m, id: `mock-${++this.n}`, timestamp: new Date(Date.now() + this.n).toISOString(), session_id: 'mbc-console-bus' });
  }
  advance() { const next = SCRIPT[this.msgs.filter(m => m.id.startsWith('mock-') && !/^Type: (Commander decision|Standby call-up)/.test(m.text) && !/\nARRIVAL CONFIRMATION: /.test(m.text)).length]; if (next) this.push(next); return !!next; }
  decide(crewKey: string, reqId: string, status: string, note: string) {
    this.push({ sender_name: crewKey, text: `Type: Commander decision\nTime: SIM\nDecided by: Lighthouse 0 | Lt Col Ron Mitchell | commander\nCOMMANDER DECISION: ⟦${crewKey}⟧ ⟪${reqId}⟫ | Subject: ${reqId} | Status: ${status} | Note: ${note}` });
  }
  /** Mirrors the flow's routed call-up record (prompt rule 17). */
  callup(standbyKey: string, reqId: string, replaces: string, aircraft: string, callsign: string, partner: string, reportAt: string, note = 'SIM') {
    this.push({ sender_name: standbyKey, text: `Type: Standby call-up\nTime: SIM\nSTANDBY CALL-UP: ⟦${standbyKey}⟧ ⟪${reqId}⟫ | Replaces: ${replaces} | Aircraft: ${aircraft} | Callsign: ${callsign} | Crew partner: ${partner} | Report time: ${reportAt} | Note: ${note}` });
  }
  reset() {
    this.msgs = [];
    if (process.env.MBC_E2E_FIXTURE === '1') for (const m of SCRIPT) this.push(m);
  }
}
