export interface BusMessage { id: string; timestamp: string; sender_name: string; session_id: string; text: string }

export interface Turn { kind: 'turn'; id: string; at: string; crewKey: string; speaker: string; question: string; answer: string }
export interface RequestRec { kind: 'request'; id: string; busMessageId: string; at: string; crewKey: string; type: string; urgency: string; text: string }
export interface QuestionRec { kind: 'question'; id: string; at: string; crewKey: string; text: string }
export interface DecisionRec { kind: 'decision'; id: string; at: string; crewKey: string; reqId: string | null; topic: string; status: string; note: string }
export interface CallupRec { kind: 'callup'; id: string; at: string; crewKey: string; reqId: string | null; replaces: string; aircraft: string; callsign: string; partner: string; reportAt: string; note: string }
/** v6: the standby's answer to a call-up, from the 'אישור הגעה:' machine line in her own turn record. */
export interface ArrivalRec { kind: 'arrival'; id: string; at: string; crewKey: string; reqId: string | null; eta: string; target: string; status: string }
export type BusEvent = Turn | RequestRec | QuestionRec | DecisionRec | CallupRec | ArrivalRec;
