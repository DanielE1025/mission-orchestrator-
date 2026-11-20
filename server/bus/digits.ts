/** Every Unicode decimal digit (\p{Nd}: Arabic-Indic ٠-٩, Extended ۰-۹, fullwidth ０-９, …) → ASCII 0-9.
 *  For REQ ids, times and keys in the console parser only. NEVER used on personal codes for identification. */
const ND = /\p{Nd}/u;
export function digitValue(ch: string): number {
  // Nd characters come in contiguous runs of ten starting at the zero; count how far back the run goes.
  let cp = ch.codePointAt(0)!, n = 0;
  while (n < 40 && ND.test(String.fromCodePoint(cp - 1))) { cp--; n++; }
  return n % 10;
}
export const asciiDigits = (s: string) => s.replace(/\p{Nd}/gu, c => (c >= '0' && c <= '9' ? c : String(digitValue(c))));
