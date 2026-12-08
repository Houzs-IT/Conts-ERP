/** The bank's bulk payment file from the Monthly unit report (chew, 8 Dec 2026): one P line per ticked unit paying its
 *  owner payout, in the layout of the bank's Bulk Invoice template (Data sheet, 16 columns A–P).
 *  - Payment mode FT for Hong Leong Bank accounts (own bank), DUITNW for every other bank.
 *  - Bank code from the template's "Bank Code (DuitNow)" sheet; our codes are converted (MBBE→MBBB, CIBB→CIMB, UOVB→UOBB).
 *  - Account: digits only; a DuitNow account is "D" + digits (current/savings account), FT has no D.
 *  - Recipient reference "{UNIT} PS NOV26" for profit sharing (the report month); "{UNIT} LT DEC26" for long term,
 *    rent to rent, listing management and own use (the month after: rent paid ahead). Letters, digits and spaces only;
 *    at most 20 characters for FT and 40 for DuitNow, the building part shortened first so the unit stays readable.
 *  No imports, so node --test can run it. */

export type PayGroup = 'PS' | 'LT' | 'RTR' | 'MANAGE' | 'OWN' | 'NONE';

export const BULK_EMAIL = 't.conts725@gmail.com';

/** One file pays RM 50,000 at most, all its lines together (chew, 8 Dec 2026); more is split over several files. */
export const FILE_LIMIT_SEN = 5_000_000;

/** DuitNow bank codes from the template's "Bank Code (DuitNow)" sheet, with names to match a bank kept by name. */
export const DUITNOW_BANKS: Record<string, string> = {
  ACDB: 'AEON Bank', PABB: 'Affin Bank', AGRO: 'Agrobank', ARB: 'Al Rajhi', ALBB: 'Alliance Bank', AMBB: 'AmBank',
  BIMB: 'Bank Islam', BKRM: 'Bank Rakyat', BMMB: 'Bank Muamalat', BOFA: 'Bank of America', BOCM: 'Bank of China',
  BSNB: 'BSN', BNPM: 'BNP Paribas', BOBE: 'Boost Bank', CCBM: 'China Construction Bank', CIMB: 'CIMB', CITI: 'Citibank',
  DEUM: 'Deutsche Bank', GXSP: 'GX Bank', HSBC: 'HSBC', ICBC: 'ICBC', JPMC: 'JP Morgan', KAF: 'KAF', KFHB: 'Kuwait Finance House',
  MBBB: 'Maybank', AFB: 'MBSB', MHCB: 'Mizuho', BTMU: 'MUFG', OCBC: 'OCBC', PBBB: 'Public Bank', RHBB: 'RHB',
  RYTB: 'Ryt Bank', SCBB: 'Standard Chartered', SMBC: 'Sumitomo Mitsui', UOBB: 'UOB', HLBB: 'Hong Leong Bank',
};

/** Our bank codes (Owners > Banks) that differ from DuitNow's. */
const OUR_CODE: Record<string, string> = { MBBE: 'MBBB', CIBB: 'CIMB', UOVB: 'UOBB', HLBC: 'HLBB', MAYBANK: 'MBBB', PBB: 'PBBB', RHB: 'RHBB' };

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const BY_NAME: Record<string, string> = Object.fromEntries(Object.entries(DUITNOW_BANKS).map(([c, n]) => [squash(n), c]));
const NAME_WORDS: [RegExp, string][] = [
  [/MAYBANK|MALAYAN ?BANKING/, 'MBBB'], [/PUBLIC ?BANK/, 'PBBB'], [/CIMB/, 'CIMB'], [/RHB/, 'RHBB'], [/HONG ?LEONG/, 'HLBB'],
  [/AM ?BANK/, 'AMBB'], [/BANK ?ISLAM/, 'BIMB'], [/UOB|UNITED ?OVERSEAS/, 'UOBB'], [/OCBC/, 'OCBC'], [/HSBC/, 'HSBC'],
  [/AFFIN/, 'PABB'], [/ALLIANCE/, 'ALBB'], [/RAKYAT/, 'BKRM'], [/MUAMALAT/, 'BMMB'], [/BSN|SIMPANAN ?NASIONAL/, 'BSNB'],
  [/STANDARD ?CHARTERED/, 'SCBB'], [/AGRO/, 'AGRO'], [/AL ?RAJHI/, 'ARB'], [/MBSB/, 'AFB'], [/CITI/, 'CITI'], [/AEON/, 'ACDB'],
];

/** The DuitNow code for a bank as we keep it (a code such as MBBE, or a name such as "Maybank Berhad"), or null. */
export function duitNowCode(bank: string | null | undefined): string | null {
  const raw = (bank ?? '').trim();
  if (!raw) return null;
  const code = squash(raw);
  if (OUR_CODE[code]) return OUR_CODE[code];
  if (DUITNOW_BANKS[code]) return code;
  if (BY_NAME[code]) return BY_NAME[code];
  const upper = raw.toUpperCase();
  for (const [re, c] of NAME_WORDS) if (re.test(upper)) return c;
  return null;
}

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** "2026-11" → "NOV26"; ahead = 1 gives the month after ("DEC26"; "2026-12" → "JAN27"). */
export function monthTag(month: string, ahead = 0): string {
  const [y, m] = month.split('-').map(Number);
  const n = (m - 1) + ahead;
  const year = y + Math.floor(n / 12);
  return `${MON[((n % 12) + 12) % 12]}${String(year).slice(-2)}`;
}

/** PS pays the report month; every other contract pays the month after (rent ahead). */
export const refKind = (group: PayGroup): 'PS' | 'LT' => (group === 'PS' ? 'PS' : 'LT');

/** A unit code as the reference prints it: "ASTRUM-S2005" → "ASTRUM S2005", "SV2 TOWER C&D-D33A11" → "SV2 TOWER CD D33A11". */
export function unitText(code: string): string {
  const dash = code.lastIndexOf('-');
  const building = dash < 0 ? '' : code.slice(0, dash);
  const unit = dash < 0 ? code : code.slice(dash + 1);
  const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  return [clean(building), clean(unit)].filter(Boolean).join(' ');
}

/** Fit a unit's text in `room` characters: keep the unit number whole and shorten the building (drop spaces and
 *  vowels after each word's first letter, then cut), so "SV2 TOWER CD D33A11" still reads as SV2 Tower's D33A11. */
export function fitUnit(code: string, room: number): string {
  const full = unitText(code);
  if (full.length <= room) return full;
  const dash = code.lastIndexOf('-');
  const unit = unitText(dash < 0 ? code : code.slice(dash + 1));
  const building = dash < 0 ? '' : unitText(code.slice(0, dash));
  const left = room - unit.length - 1;
  if (!building || left < 2) return unit.slice(0, room);
  // 0. A leading THE says nothing: "THE ATRIUM" → "ATRIUM".
  const all = building.split(' ');
  const words = all.length > 1 && all[0] === 'THE' ? all.slice(1) : all;
  // 1. Drop the spaces between building words: "THE ATRIUM" → "THEATRIUM".
  let b = words.join('');
  // 2. Drop vowels after each word's first letter: "DKIMPIAN" stays readable as "DKMPN".
  // A one-word building reads best cut short ("REGALIA" → "REGA"); several words lose their vowels first.
  if (b.length > left && words.length > 1) b = words.map(w => w[0] + w.slice(1).replace(/[AEIOU]/g, '')).join('');
  if (b.length > left) b = b.slice(0, left);
  return `${b} ${unit}`;
}

export const refLimit = (mode: 'FT' | 'DUITNW') => (mode === 'FT' ? 20 : 40);

/** The recipient reference: "{UNIT} PS NOV26" or "{UNIT} LT DEC26", within the payment mode's limit. */
export function recipientRef(code: string, group: PayGroup, month: string, mode: 'FT' | 'DUITNW'): string {
  const kind = refKind(group);
  const tail = ` ${kind} ${monthTag(month, kind === 'PS' ? 0 : 1)}`;
  return fitUnit(code, refLimit(mode) - tail.length) + tail;
}

export interface BulkInput {
  unitId: string; code: string; group: PayGroup; payoutSen: number;
  bank: string | null; accountNumber: string | null; holder: string | null;
}
export interface BulkLine {
  unitId: string; code: string; mode: 'FT' | 'DUITNW'; bankCode: string; account: string; name: string;
  amount: number; reference: string; problems: string[];
}

/** One unit's line and why it cannot go in the file (no bank, a bank DuitNow has no code for, no payout...). */
export function bulkLine(u: BulkInput, month: string): BulkLine {
  const problems: string[] = [];
  const bankCode = duitNowCode(u.bank);
  if (!u.bank) problems.push('No bank on the owner profile');
  else if (!bankCode) problems.push(`Bank "${u.bank}" has no DuitNow code`);
  const mode: 'FT' | 'DUITNW' = bankCode === 'HLBB' ? 'FT' : 'DUITNW';
  const digits = (u.accountNumber ?? '').replace(/\D/g, '');
  if (!digits) problems.push('No account number');
  else if (mode === 'FT' && digits.length !== 11) problems.push(`Hong Leong account should be 11 digits (has ${digits.length})`);
  else if (mode === 'DUITNW' && digits.length > 33) problems.push('Account number is too long');
  const name = (u.holder ?? '').replace(/\s+/g, ' ').trim().slice(0, mode === 'FT' ? 70 : 140);
  if (!name) problems.push('No account holder');
  if (u.group === 'NONE') problems.push('No contract, so no owner payout');
  else if (!(u.payoutSen > 0)) problems.push('Owner payout is not above zero');
  else if (u.payoutSen > FILE_LIMIT_SEN) problems.push('Owner payout is over the RM 50,000 file limit');
  return {
    unitId: u.unitId, code: u.code, mode, bankCode: bankCode ?? '', account: digits ? (mode === 'DUITNW' ? `D${digits}` : digits) : '',
    name, amount: Math.round(u.payoutSen) / 100, reference: recipientRef(u.code, u.group, month, mode), problems,
  };
}

/** The 16 cells of a P line, columns A–P of the template's Data sheet. */
export const bulkRow = (l: BulkLine): (string | number)[] =>
  ['P', l.mode, l.bankCode, l.account, l.name, 'MYR', l.amount, l.reference, '', 'N', '', '', '', '', '', BULK_EMAIL];

/** The file name: "BULK PAYMENT NOV26.xls", or "BULK PAYMENT NOV26 (2 of 3).xls" when the units are split. */
export const bulkFileName = (month: string, n = 1, of = 1) => `BULK PAYMENT ${monthTag(month)}${of > 1 ? ` (${n} of ${of})` : ''}.xls`;

const sen = (l: BulkLine) => Math.round(l.amount * 100);

/** The lines split into files of at most `limit` each (chew, 8 Dec 2026: over RM 50,000, separate the units into new
 *  files). Each line goes in the first file with room for it, so the files stay few and keep the report's order
 *  inside each; a line over the limit on its own is left out (bulkLine already flags it). */
export function splitFiles(lines: BulkLine[], limit = FILE_LIMIT_SEN): BulkLine[][] {
  const files: { lines: BulkLine[]; total: number }[] = [];
  for (const l of lines) {
    const a = sen(l);
    if (a > limit) continue;
    const f = files.find(x => x.total + a <= limit);
    if (f) { f.lines.push(l); f.total += a; } else files.push({ lines: [l], total: a });
  }
  return files.map(f => f.lines);
}
export const fileTotal = (lines: BulkLine[]) => lines.reduce((s, l) => s + sen(l), 0);
