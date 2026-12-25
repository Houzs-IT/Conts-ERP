/** "From which month?" on the Contract tab (chew, 11 Dec 2026: a change of terms needs the date it takes effect). A
 *  change to what the statements are worked out on applies from the 1st of a month: the months before keep the old
 *  terms, in the Unit report and on statements (PUT /api/units/:id/contract, effectiveFrom). Months are YYYY-MM. */

const addMonths = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
export const monthBefore = (month: string) => addMonths(month, -1);

/** The fields of the form the statements are worked out on: a change to any of them asks from which month. Dates,
 *  names and the rent-to-rent record are saved as they are. Compared on what the form sends (bodyOf), which leaves
 *  out the fields another type of contract has. */
export const TERM_FIELDS = ['revenueModel', 'contractCode', 'ownerPct', 'managementPct', 'agentPct', 'minimumGuarantee', 'yearlyGuarantee', 'monthlyRent', 'ownerAmount', 'rentCollectedBy', 'tenantPays', 'miscCharges'] as const;
/** The tenant's bills are a list, so each field is compared by what it says. */
const said = (body: object, k: string) => JSON.stringify((body as Record<string, unknown>)[k] ?? null);
export const termsChanged = (a: object, b: object): boolean => TERM_FIELDS.some(k => said(a, k) !== said(b, k));

/** The months a change can apply from: the contract's first month (every month changes), then the two years of months
 *  up to the last one offered: a year after this month, or the contract's end month if sooner. */
export function monthsFrom(startsOn: string, endsOn: string | null, today: string): string[] {
  const first = startsOn.slice(0, 7);
  let last = addMonths(today.slice(0, 7), 12);
  if (endsOn && endsOn.slice(0, 7) < last) last = endsOn.slice(0, 7);
  const out = [first];
  const next = addMonths(first, 1), earliest = addMonths(last, -24);
  for (let m = next > earliest ? next : earliest; m <= last; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** The month offered first: the one after the owner's last final statement, so nothing final changes; the contract's
 *  first month when the owner has none, or when the last one came before the contract. `months`: monthsFrom. */
export function firstOpenMonth(finalMonths: readonly string[], months: readonly string[]): string {
  const last = [...finalMonths].sort().pop();
  if (!last) return months[0];
  const want = addMonths(last, 1);
  return want <= months[0] ? months[0] : months.find(m => m >= want) ?? months[months.length - 1];
}

/** The final months a change from `from` reaches: their statements keep the figures they were made with. */
export const finalFrom = (finalMonths: readonly string[], from: string): string[] => finalMonths.filter(m => m >= from);
