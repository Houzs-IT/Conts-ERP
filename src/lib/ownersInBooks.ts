/** What a month's final statements owe owners, as the books have it (GET /api/statements/owner-ledger), in words for the
 *  Unit report's line about it (src/pages/OwnersInBooksBar.tsx). From November 2026: October's are in AutoCount. */
import { plural, rm } from './format';

export const OWNERS_OWED_FROM = '2026-11';

export interface OwedStanding {
  kind: 'PS' | 'LT'; ref: string; state: 'none' | 'missing' | 'changed' | 'recorded' | 'refused';
  invoice: { id: string; no: string; totalSen: number; paidSen: number; units: number } | null;
  units: number; totalSen: number; message: string | null;
}
export interface OwnersInBooks {
  month: string; kinds: OwedStanding[]; billsLeft: number; waiting: number;
  leftOff: { unitId: string; why: 'below_zero' | 'managed'; payoutSen: number }[];
}

/** Named as the two suppliers they are in the books. */
const NAME: Record<OwedStanding['kind'], string> = { PS: 'Profit sharing', LT: 'Long term rental' };

/** One kind: "Profit sharing PS NOV26: RM 766.00 for 2 units", then how it stands. Null when nothing is owed. */
export function standingText(s: OwedStanding): { what: string; how: string; ok: boolean } | null {
  if (s.state === 'none') return null;
  const what = `${NAME[s.kind]} ${s.ref}: ${rm(s.totalSen)} for ${plural(s.units, 'unit')}`;
  if (s.state === 'recorded') return { what, how: s.invoice && s.invoice.paidSen > 0 ? `${rm(s.invoice.paidSen)} paid` : 'not paid yet', ok: true };
  if (s.state === 'refused') return { what, how: s.message ?? 'The books refused it.', ok: false };
  if (!s.invoice) return { what, how: 'not in the books yet', ok: false };
  return { what, how: s.invoice.totalSen !== s.totalSen ? `the books have ${rm(s.invoice.totalSen)}` : 'changed since it was recorded', ok: false };
}

/** What is still to go into the books: a kind not recorded as the report has it, or a bill an owner paid for us. */
export const toRecord = (b: OwnersInBooks): boolean => b.billsLeft > 0 || b.kinds.some(k => k.state !== 'none' && k.state !== 'recorded');

/** Under it: what else to know, a sentence each. `codeOf`: a unit's code on the report. */
export function booksNotes(b: OwnersInBooks, codeOf: (unitId: string) => string): string[] {
  const codes = (why: OwnersInBooks['leftOff'][number]['why']) => b.leftOff.filter(l => l.why === why).map(l => codeOf(l.unitId));
  const below = codes('below_zero'), managed = codes('managed');
  return [
    b.billsLeft ? `${plural(b.billsLeft, 'bill')} owners paid for us ${b.billsLeft === 1 ? 'is' : 'are'} not in the books yet.` : '',
    b.waiting ? `${plural(b.waiting, 'statement')} ${b.waiting === 1 ? 'is' : 'are'} still a draft, and ${b.waiting === 1 ? 'goes' : 'go'} in once final.` : '',
    below.length ? `Nothing is owed on ${below.join(', ')}: the owner's payout is below zero.` : '',
    managed.length ? `Not recorded here yet: the rent and fee of ${plural(managed.length, 'unit')} we only manage (${managed.join(', ')}).` : '',
  ].filter(Boolean);
}
