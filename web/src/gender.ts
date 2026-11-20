/** Gendered wording. Unisex names (גיל, רון, …) are deliberately not listed (Ragnar): they get neutral wording.
 * Only names known to be female/male get gendered forms; anything else gets NEUTRAL wording,
 *  never masculine by default. Mirrored in server/bus/gender.ts (tests/v6-gender.test.ts keeps them identical). */
export type Gender = 'f' | 'm' | 'n';
const F = /(?<![א-ת])(?:נועה|מאיה)(?![א-ת])/;
const M = /(?<![א-ת])(?:דניאל|איתי|עומר)(?![א-ת])/;
export const genderOf = (name: string): Gender => (F.test(name) ? 'f' : M.test(name) ? 'm' : 'n');
export const gw = (name: string, f: string, m: string, n: string) => ({ f, m, n })[genderOf(name)];
