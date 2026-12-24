const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export const validMonth = (m: string | null | undefined): string | null => (m && MONTH.test(m) ? m : null);

export function monthBounds(month: string): { from: string; to: string } {
  const [, y, mm] = MONTH.exec(month) ?? [];
  const last = new Date(Date.UTC(Number(y), Number(mm), 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export function shiftMonth(month: string, by: number): string {
  const [, y, mm] = MONTH.exec(month) ?? [];
  const d = new Date(Date.UTC(Number(y), Number(mm) - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(month: string): string {
  const [, y, mm] = MONTH.exec(month) ?? [];
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(mm) - 1]} ${y}`;
}

export function withMonth(month: string | null, range: { from?: string; to?: string }): { from?: string; to?: string } {
  if (!month) return range;
  const b = monthBounds(month);
  const from = range.from && range.from > b.from ? range.from : b.from;
  const to = range.to && range.to < b.to ? range.to : b.to;
  return { from, to };
}
