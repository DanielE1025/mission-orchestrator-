import { readFileSync, existsSync } from 'node:fs';
/** Secrets live only in this module's closure. Never log, return, or serialize them. */
const PATH = process.env.MBC_ENV ?? '/workspace/mbc/2026-11-02/new-chat-2/.env';
const vals: Record<string, string> = {};
if (existsSync(PATH)) for (const l of readFileSync(PATH, 'utf8').split('\n')) {
  const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/); if (m) vals[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
export const secret = (name: string): string => {
  const v = process.env[name] ?? vals[name];
  if (!v) throw new Error(`missing secret ${name} (set it in ${PATH} or the environment)`); // name only, never the value
  return v;
};
export const hasSecret = (name: string) => !!(process.env[name] ?? vals[name]);
