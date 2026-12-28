/** Which owner statement takes a utility bill (spec docs/superpowers/specs/2026-10-27-utility-bills-design.md §3.2):
 *  its own month, or, when that month's statement is already final, the first month after it that is not.
 *  `finalMonths` are the YYYY-MM months final for the bill's owner. */
export function firstOpenMonth(billMonth: string, finalMonths: ReadonlySet<string>): string {
  let m = billMonth;
  while (finalMonths.has(m)) {
    const [y, mo] = m.split('-').map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  return m;
}

/** A contract's first and last day (YYYY-MM-DD; no last day: it runs on). */
export interface ContractDays { startsOn: string; endsOn: string | null }

/** The month a utility bill for `billMonth` is deducted from: its own, or, when none of the unit's contracts has a day in
 *  that month and one starts later, the month that contract starts (chew agreed on 28 Dec 2026, on new units whose first
 *  bills are for the months before their contract). An owner's first statement is the one for the month the contract
 *  starts, so the share of a bill put in a month before it was on none of them, and the bill put the unit on the Unit
 *  report of a month before it was ours. A unit with no contract on file, or none that starts later, keeps the bill's
 *  month. The months final or locked come after this one: firstOpenMonth and chargeMonth start from it. */
export function fromContract(billMonth: string, contracts: readonly ContractDays[]): string {
  const first = (c: ContractDays) => c.startsOn.slice(0, 7);
  if (contracts.some(c => first(c) <= billMonth && (!c.endsOn || c.endsOn.slice(0, 7) >= billMonth))) return billMonth;
  return contracts.map(first).filter(m => m > billMonth).sort()[0] ?? billMonth;
}
/** A bill deducted in the month its unit's contract starts because it is from before it (fromContract). It is not a late
 *  bill: no month it belonged to was closed. */
export const waitsForContract = (billMonth: string, deductMonth: string, contracts: readonly ContractDays[]): boolean =>
  deductMonth > billMonth && deductMonth === fromContract(billMonth, contracts);

/** The month a scanned utility bill is charged to its owner (`billMonth`: from fromContract).
 *  - Its own month while that month is not closed for the unit, that is, not final and its Utilities not locked on the
 *    Unit report, even when it is scanned later (chew, 4 Dec 2026: while the report is not closed, it goes in its month).
 *  - A bill whose own month is closed is a late bill: charged in the month it is scanned, as the owner workbook charged
 *    a bill in the month it came in and was paid (chew, 30 Nov 2026), then the first month from there that is not
 *    closed (firstOpenMonth). A late bill and that month's own bill both go on that month's statement, each once: a bill
 *    is still recorded once per account and bill month.
 *  - A month before `lateFrom` (settings report.lateFrom: October 2026 and earlier were paid from the owner workbook)
 *    counts as closed, final or not.
 *  Bills typed in by month (Utility bills, Add expense) keep their own month (firstOpenMonth). */
export function chargeMonth(billMonth: string, recordedMonth: string, closedMonths: ReadonlySet<string>, lateFrom: string | null = null): string {
  const closed = closedMonths.has(billMonth) || (lateFrom != null && billMonth < lateFrom);
  if (!closed) return billMonth;
  return firstOpenMonth(recordedMonth > billMonth ? recordedMonth : billMonth, closedMonths);
}

/** The month (YYYY-MM) of a moment in Malaysia (UTC+8): the month a bill is recorded in. */
export const mytMonth = (at: number = Date.now()): string => new Date(at + 8 * 3600e3).toISOString().slice(0, 7);
