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

/** The month a scanned utility bill is charged to its owner (chew, 30 Nov 2026: a bill sometimes comes in late). The
 *  owner workbook charged a bill in the month it came in and was paid, so a bill scanned after its own month is charged
 *  in the month it is scanned (a late bill), and one scanned in or before its own month in its own month; then the first
 *  month from there that is not final or locked (firstOpenMonth). A late bill and that month's own bill both go on that
 *  month's statement, each once: a bill is still recorded once per account and bill month. Bills typed in by month
 *  (Utility bills, Add expense) keep their own month (firstOpenMonth). */
export function chargeMonth(billMonth: string, recordedMonth: string, closedMonths: ReadonlySet<string>): string {
  return firstOpenMonth(recordedMonth > billMonth ? recordedMonth : billMonth, closedMonths);
}

/** The month (YYYY-MM) of a moment in Malaysia (UTC+8): the month a bill is recorded in. */
export const mytMonth = (at: number = Date.now()): string => new Date(at + 8 * 3600e3).toISOString().slice(0, 7);
