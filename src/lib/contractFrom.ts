const addMonths = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
export const monthBefore = (month: string) => addMonths(month, -1);

export const TERM_FIELDS = ['revenueModel', 'contractCode', 'ownerPct', 'managementPct', 'agentPct', 'minimumGuarantee', 'yearlyGuarantee', 'monthlyRent', 'ownerAmount', 'rentCollectedBy', 'tenantPays', 'miscCharges'] as const;
const said = (body: object, k: string) => JSON.stringify((body as Record<string, unknown>)[k] ?? null);
export const termsChanged = (a: object, b: object): boolean => TERM_FIELDS.some(k => said(a, k) !== said(b, k));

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

export const finalFrom = (finalMonths: readonly string[], from: string): string[] => finalMonths.filter(m => m >= from);
