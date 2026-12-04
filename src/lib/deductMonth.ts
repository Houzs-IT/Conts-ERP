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

/** The month a scanned utility bill is charged to its owner.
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
