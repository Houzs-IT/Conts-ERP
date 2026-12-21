// Conts only (not part of Houzs's code): whether two names are the same person, or the same company.
import { normalizeVendor } from '../acc/bill-extract';

const lettersOf = (v: string) => v.replace(/[^\p{L}]/gu, '').toUpperCase();
/** Two names alike but for case, spaces and punctuation. */
export const sameName = (a: string, b: string): boolean => lettersOf(a) === lettersOf(b);

/* The long names on the bills and their short forms on the supplier list, as one (chew, 16 Nov 2026: TNB's bills went
   to finance "to be checked" because the list names it differently; water is paid to each building's management). */
export const SHORT_FORMS: ReadonlyArray<[RegExp, string]> = [
  [/\bTENAGA NASIONAL\b/g, 'TNB'],
  [/\bINDAH WATER KONSORTIUM\b/g, 'IWK'],
  [/\b(?:PERBADANAN PENGURUSAN|MANAGEMENT CORPORATION)\b/g, 'MC'],
  [/\b(?:BADAN PENGURUSAN BERSAMA|JOINT MANAGEMENT BODY)\b/g, 'JMB'],
];
/** The names one provider goes by, for asking whether two papers are its; the supplier list keeps them apart. */
const BRANDS: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:TM UNIFI|TM TECHNOLOGY SERVICES|TELEKOM MALAYSIA)\b/g, 'UNIFI'],
  [/\bTT DOTCOM\b/g, 'TIME DOTCOM'],
  [/\bE DUTI SETEM\b/g, ' '],
  [/\b(?:LEMBAGA HASIL DALAM NEGERI(?: MALAYSIA)?|LHDN)\b/g, 'LHDNM'],
];
const keyOf = (v: string) => [...SHORT_FORMS, ...BRANDS].reduce((k, [long, short]) => k.replace(long, short), normalizeVendor(v).replace(/\bBERHAD\b/g, ' ')).replace(/\s+/g, ' ').trim();
const BRACKET = /[(（]([^()（）]*)[)）]/g;

/* What a company's name is compared by: the name itself, and what stands in its brackets ("TNB (Tenaga Nasional
   Berhad)", "LALAMOVE(sofa)", "KAYU MAJU (PUCHONG) SDN BHD"). */
function companyKeys(name: string): { name: string; inside: string[] } {
  return { name: keyOf(name.replace(BRACKET, ' ')) || keyOf(name), inside: [...name.matchAll(BRACKET)].map(m => keyOf(m[1]!)).filter(k => k.length >= 3) };
}
type Keys = ReturnType<typeof companyKeys>;
const joined = (k: string) => k.replace(/ /g, '');
function alike(a: Keys, b: Keys): boolean {
  if (!a.name || !b.name) return false;
  const [x, y] = [joined(a.name), joined(b.name)];
  const [short, long] = a.name.length <= b.name.length ? [a.name, b.name] : [b.name, a.name];
  return x === y || a.inside.some(k => joined(k) === y) || b.inside.some(k => joined(k) === x) || (short.length >= 4 && long.startsWith(`${short} `));
}
/** Whether a name is one of these companies': the same name but for "Sdn Bhd", a branch or a remark in brackets; the one
 *  in the other's brackets; or the one beginning with the whole of the other ("CELCOMDIGI", "CELCOMDIGI MOBILE"). */
export function sameCompanyAs(names: string[]): (name: string) => boolean {
  const keys = names.map(companyKeys);
  return name => {
    const its = companyKeys(name);
    return names.some((x, i) => sameName(name, x) || alike(its, keys[i]!));
  };
}
