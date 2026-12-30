/** What a month's final statements owe owners, as the books have it (GET /api/statements/owner-ledger), in words for the
 *  Unit report's line about it (src/pages/OwnersInBooksBar.tsx), and which units are paid, for its Paid column and the
 *  Paid button (src/pages/ownerPaidPick.tsx). From November 2026: October's are in AutoCount. */
import { date, dateShort, plural, rm } from './format';

export const OWNERS_OWED_FROM = '2026-11';

/** What the month owes owners, PS and LT, or an entry beside it that owes nobody anything, income in the month: LM, our fee on
 *  the units we only manage, R2R, the rent of the units we rent to let on, and STAY, what guests who stayed in the month paid in
 *  another, less what was paid in it for the nights of others. */
export interface OwedStanding {
  kind: 'PS' | 'LT' | 'LM' | 'R2R' | 'STAY'; ref: string; state: 'none' | 'missing' | 'changed' | 'recorded' | 'refused';
  invoice: { id: string; no: string; totalSen: number; paidSen: number; units: number } | null;
  units: number; totalSen: number; message: string | null;
}
/** The voucher that pays a unit: in the ledger (`posted`), or waiting to be approved. */
export interface PaidBy { no: string; on: string; posted: boolean }
/** A unit on the month's bills to owners. `sen`: what the books owe, null when it is not in them yet. `dueSen`: what its
 *  final statement says now, null when that is a draft or owes nothing any more. */
export interface OwedUnit { kind: 'PS' | 'LT'; statementId: string | null; unitId: string; sen: number | null; dueSen: number | null; paidBy: PaidBy | null }
export interface PayingBank { code: string; name: string; isDefault: boolean }
export interface OwnersInBooks {
  month: string; kinds: OwedStanding[]; billsLeft: number; waiting: number;
  leftOff: { unitId: string; why: 'below_zero' | 'without_rent'; payoutSen: number }[];
  units: OwedUnit[]; banks: PayingBank[]; may: { record: boolean; pay: boolean; approve: boolean };
}

/** The two suppliers owners are in the books; and what an entry is. */
const NAME: Record<OwedStanding['kind'], string> = { PS: 'Profit sharing', LT: 'Long term rental', LM: 'Listing management', R2R: "Tenants' rent", STAY: 'Stays paid in another month' };

/** One kind: "Profit sharing PS NOV26: RM 766.00 for 2 units", then how it stands. Null when nothing is owed. */
export function standingText(s: OwedStanding): { what: string; how: string; ok: boolean } | null {
  if (s.state === 'none') return null;
  const what = `${NAME[s.kind]} ${s.ref}: ${rm(s.kind === 'STAY' ? Math.abs(s.totalSen) : s.totalSen)} for ${plural(s.units, 'unit')}`;
  const entry = s.kind !== 'PS' && s.kind !== 'LT';
  if (s.state === 'recorded') return { what, how: s.kind === 'STAY' ? (s.totalSen < 0 ? "taken out of the month's income, by the nights stayed" : "added to the month's income, by the nights stayed") : entry ? 'counted as income' : s.invoice && s.invoice.paidSen > 0 ? `${rm(s.invoice.paidSen)} paid` : 'not paid yet', ok: true };
  if (s.state === 'refused') return { what, how: s.message ?? 'The books refused it.', ok: false };
  if (entry && s.state === 'changed') return { what, how: 'changed since it was recorded', ok: false };
  if (!s.invoice) return { what, how: 'not in the books yet', ok: false };
  return { what, how: s.invoice.totalSen !== s.totalSen ? `the books have ${rm(s.invoice.totalSen)}` : 'changed since it was recorded', ok: false };
}

/** What is still to go into the books: a kind not recorded as the report has it, or a bill an owner paid for us. */
export const toRecord = (b: OwnersInBooks): boolean => b.billsLeft > 0 || b.kinds.some(k => k.state !== 'none' && k.state !== 'recorded');

/** Under it: what else to know, a sentence each. `codeOf`: a unit's code on the report. */
export function booksNotes(b: OwnersInBooks, codeOf: (unitId: string) => string): string[] {
  const codes = (why: OwnersInBooks['leftOff'][number]['why']) => b.leftOff.filter(l => l.why === why).map(l => codeOf(l.unitId));
  const below = codes('below_zero'), bare = codes('without_rent');
  return [
    b.billsLeft ? `${plural(b.billsLeft, 'bill')} owners paid for us ${b.billsLeft === 1 ? 'is' : 'are'} not in the books yet.` : '',
    b.waiting ? `${plural(b.waiting, 'statement')} ${b.waiting === 1 ? 'is' : 'are'} still a draft, and ${b.waiting === 1 ? 'goes' : 'go'} in once final.` : '',
    below.length ? `Nothing is owed on ${below.join(', ')}: the owner's payout is below zero. Made final again, what is short is deducted next month.` : '',
    bare.length ? `${bare.join(', ')}: made final before the rent or the operator share was on the statement, so not in the books. Unlock the final and the income, then lock it and make it final again.` : '',
  ].filter(Boolean);
}

/* ------------------------------------------------------------------ paid -------------------------------------- */

/** The bills' lines of one row of the report: its unit's, or every listing's of a unit let under two. A line of nothing (a
 *  unit whose O2 leaves none) is no payment. */
export const rowLines = (row: { unitId: string; unitIds?: string[] }, units: readonly OwedUnit[]): OwedUnit[] =>
  units.filter(u => (row.unitIds ?? [row.unitId]).includes(u.unitId) && (u.sen ?? u.dueSen ?? 0) > 0);

/** What is still to be paid of a row. */
export const unpaidLines = (lines: readonly OwedUnit[]): OwedUnit[] => lines.filter(l => !l.paidBy);

/** The vouchers that pay a row, each once. */
export const vouchersOf = (lines: readonly OwedUnit[]): PaidBy[] =>
  [...new Map(lines.flatMap(l => (l.paidBy ? [[l.paidBy.no, l.paidBy] as const] : []))).values()];

/** "Paid 09/12, TC-HPV-2612-001", or that its voucher waits to be approved. */
export const paidByText = (v: PaidBy): string => (v.posted ? `Paid ${dateShort(v.on)}, ${v.no}` : `${v.no} waits to be approved`);

/** The Paid column as text, for the export and the phone's cards. */
export function paidText(lines: readonly OwedUnit[]): string {
  const by = vouchersOf(lines), left = unpaidLines(lines);
  if (!lines.length) return '';
  return [...by.map(paidByText), ...(left.length ? [by.length ? `${rm(left.reduce((n, l) => n + (l.sen ?? l.dueSen ?? 0), 0))} not paid` : 'Not paid'] : [])].join('; ');
}

/** Why a unit's owner is paid neither by the bank file nor by Paid, or null: a unit we only manage and let by the month has a
 *  voucher of its own each month, when its tenant's rent comes in, before the month is final. */
export const ownVoucher = (r: { group: string; contract: string; payout: number }): string | null =>
  (r.group === 'MANAGE' && r.contract === 'LT' && r.payout > 0 ? "Paid by a voucher of its own, when the tenant's rent comes in" : null);

/** Why a row cannot be ticked as paid, or null when it can. `final`: whether its owner's statement is. */
export function payProblem(lines: readonly OwedUnit[], o: { final: boolean; ownVoucher?: string | null }): string | null {
  const left = unpaidLines(lines);
  if (!lines.length) return o.ownVoucher ?? (o.final ? 'Nothing is owed for this month' : 'The statement is not final yet');
  if (!left.length) return vouchersOf(lines).map(paidByText).join('; ');
  if (left.some(l => l.dueSen === null)) return 'The statement is not final yet';
  if (left.some(l => l.sen === null)) return 'Not in the books yet: press Record in the books first';
  return left.some(l => l.sen !== l.dueSen) ? 'Changed since it was recorded: press Record in the books first' : null;
}

/** What Paid makes of the ticked lines: a voucher of each kind, the shares first (they are two suppliers). */
export interface PaidVoucher { kind: OwedUnit['kind']; what: string; units: number; sen: number }
export const vouchersToMake = (lines: readonly OwedUnit[], kinds: readonly OwedStanding[]): PaidVoucher[] => (['PS', 'LT'] as const).flatMap(kind => {
  const mine = lines.filter(l => l.kind === kind);
  const ref = kinds.find(k => k.kind === kind)?.ref;
  return mine.length ? [{ kind, what: [NAME[kind], ref].filter(Boolean).join(' '), units: mine.length, sen: mine.reduce((n, l) => n + (l.sen ?? 0), 0) }] : [];
});

/** What POST /api/statements/owner-payments answers. */
export interface OwnersPaid { month: string; vouchers: { kind: OwedUnit['kind']; ref: string; id: string; pvNumber: string; units: number; totalSen: number; posted: boolean; problem: string | null }[] }

/** What Paid did, for its notice: the vouchers by number, and what is still to do about one the ledger does not have. */
export function paidNotice(r: OwnersPaid, paidOn: string): { ok: boolean; title: string; body: string } {
  const units = r.vouchers.reduce((n, v) => n + v.units, 0);
  const made = r.vouchers.map(v => `${v.pvNumber}: ${v.ref}, ${plural(v.units, 'unit')}, ${rm(v.totalSen)}.`);
  const open = r.vouchers.filter(v => !v.posted || v.problem);
  const todo = open.map(v => (v.problem ? `${v.pvNumber} is ${v.posted ? 'in the ledger, but not finished' : 'not in the ledger yet'}: ${v.problem.replace(/\.?$/, '.')} Open it from the Paid column to finish it.` : `${v.pvNumber} waits to be approved.`));
  return { ok: !open.length, title: open.length ? `${plural(units, 'unit')} recorded, not finished.` : `${plural(units, 'unit')} paid on ${date(paidOn)}.`, body: [...made, ...todo].join(' ') };
}
