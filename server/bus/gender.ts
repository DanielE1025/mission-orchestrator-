/** English UI: wording is gender-neutral, so every name gets the neutral form. Kept for API compatibility. */
export type Gender = 'f' | 'm' | 'n';
export const genderOf = (_name: string): Gender => 'n';
export const gw = (_name: string, _f: string, _m: string, n: string) => n;
