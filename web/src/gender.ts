/** Gendered wording. The English UI is deliberately gender-neutral: every name gets neutral wording
 *  (never masculine by default). Mirrored in server/bus/gender.ts (tests keep them identical). */
export type Gender = 'f' | 'm' | 'n';
export const genderOf = (_name: string): Gender => 'n';
export const gw = (name: string, f: string, m: string, n: string) => ({ f, m, n })[genderOf(name)];
