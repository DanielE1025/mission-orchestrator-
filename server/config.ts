// Non-secret config. Copy ids are filled from PHASE1-REPORT.md once Ragnar's copies exist.
export const ORIGINALS = {
  flowId: '8d7e5c01-0be7-40b9-816c-f1adebb5207b',
  agentId: '6cac973a-7567-4cfd-a7a8-09d074672747',
  toolId: '84e5e04a-6dcf-441e-a9bd-ae2d87c74d88',
  busSession: 'mbc-command-bus',
} as const;

import { readFileSync } from 'node:fs';
const FILE = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));

export const COPIES = {
  flowId: process.env.MBC_COPY_FLOW_ID ?? FILE.copies.flowId ?? '',
  agentId: process.env.MBC_COPY_AGENT_ID ?? FILE.copies.agentId ?? '',
  toolId: process.env.MBC_COPY_TOOL_ID ?? FILE.copies.toolId ?? '',
  busSession: FILE.copies.busSession ?? 'mbc-console-bus',
};

/** Ids that must never be written to or used, e.g. the duplicate agent still linked to the original tool. */
export const DO_NOT_USE: string[] = FILE.doNotUse ?? [];

/** Refuse to start if any copy id equals an original (QA SCP-03) or the bus is the original bus. */
export function assertCopiesSafe(c = COPIES) {
  const orig = new Set<string>([...Object.values(ORIGINALS), ...DO_NOT_USE]);
  for (const [k, v] of Object.entries(c)) if (v && orig.has(v)) throw new Error(`config: copies.${k} points at an original`);
  if (c.busSession !== 'mbc-console-bus') throw new Error('config: bus session must be mbc-console-bus');
}

export const LANGFLOW_BASE = 'https://langflow.prod.jeenai.app';
export const JEEN_TALK_BASE = 'https://api.talk.jeenai.app/api/v1';
export const PORT = Number(process.env.PORT ?? 4310);
export const HOST = '127.0.0.1';
export const MODE: 'mock' | 'live' = process.env.MBC_MODE === 'live' ? 'live' : 'mock';

export type CrewKey = string;
export interface CrewMember {
  key: CrewKey; name: string; role: 'pilot' | 'navigator' | 'commander';
  aircraft?: string; callsign?: string; standby: boolean;
  qualifications?: string[]; availableAt?: string;
  /** SIM: minutes to base at demo start; decreases every minute, resets with the demo. */
  etaMin?: number; formationLead?: boolean;
}

// Roster comes from config.json; keys must match the copy flow (no hard-coded crew keys here).
export const CREW_KEY_RE = /^[A-Z]+-\d+$/;
export const ROSTER: CrewMember[] = FILE.roster;
for (const m of ROSTER) if (!CREW_KEY_RE.test(m.key)) throw new Error(`config: crew key ${m.key} does not match ${CREW_KEY_RE}`);
