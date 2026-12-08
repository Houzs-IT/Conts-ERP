/* The Payment vouchers month filter (owner, 7 Dec 2026): one month of voucher dates, kept in the address as
   ?month=YYYY-MM. The server already filters by `from`/`to` on the voucher date, so the month is that range. */

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** A YYYY-MM the address may hold, else null. */
export const validMonth = (m: string | null | undefined): string | null => (m && MONTH.test(m) ? m : null);

/** The month's first and last day. */
export function monthBounds(month: string): { from: string; to: string } {
  const [, y, mm] = MONTH.exec(month) ?? [];
  const last = new Date(Date.UTC(Number(y), Number(mm), 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/** The month before or after. */
export function shiftMonth(month: string, by: number): string {
  const [, y, mm] = MONTH.exec(month) ?? [];
  const d = new Date(Date.UTC(Number(y), Number(mm) - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** "Dec 2026". */
export function monthLabel(month: string): string {
  const [, y, mm] = MONTH.exec(month) ?? [];
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(mm) - 1]} ${y}`;
}

/** The date range the list asks for: the month, narrowed further by the Date column's own filter when that is set.
 *  A Date filter outside the month leaves an empty range (from after to), which the server answers with nothing. */
export function withMonth(month: string | null, range: { from?: string; to?: string }): { from?: string; to?: string } {
  if (!month) return range;
  const b = monthBounds(month);
  const from = range.from && range.from > b.from ? range.from : b.from;
  const to = range.to && range.to < b.to ? range.to : b.to;
  return { from, to };
}
