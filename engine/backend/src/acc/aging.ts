export type AgingBuckets = 'month' | 'day';
export type AgingBasis = 'invoice' | 'due';

export const AGING_COLUMNS = 5;

const DAY_MS = 86_400_000;
const isoDay = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

export function agingColumn(asOf: string, date: string, buckets: AgingBuckets): number {
  if (buckets === 'month') {
    const months = (Number(asOf.slice(0, 4)) * 12 + Number(asOf.slice(5, 7))) - (Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)));
    return Math.max(0, Math.min(AGING_COLUMNS - 1, months));
  }
  const days = Math.floor((isoDay(asOf) - isoDay(date)) / DAY_MS);
  if (days <= 30) return 0;
  if (days <= 60) return 1;
  if (days <= 90) return 2;
  if (days <= 120) return 3;
  return 4;
}

export type AgingParty = { key: string; code: string | null; name: string };

export type AgingEntry = {
  group: string;
  party: AgingParty;
  docNo: string;
  kind: string;
  date: string;
  dueDate: string | null;
  amountSen: number;
};

export type OpenItem = { group: string; docNo: string; kind: string; date: string; dueDate: string | null; amountSen: number; openSen: number; column: number };
export type UnappliedItem = { docNo: string; kind: string; date: string; amountSen: number };

export type AgingRow = {
  key: string;
  code: string | null;
  name: string;
  balanceSen: number;
  cells: number[];
  unappliedSen: number;
  items: OpenItem[];
  unapplied: UnappliedItem[];
};

const byDateThenDoc = (a: { date: string; docNo: string }, b: { date: string; docNo: string }): number =>
  a.date.localeCompare(b.date) || a.docNo.localeCompare(b.docNo);

export function ageEntries(entries: readonly AgingEntry[], opts: { asOf: string; basis: AgingBasis; buckets: AgingBuckets }): AgingRow[] {
  const groups = new Map<string, AgingEntry[]>();
  for (const e of entries) {
    if (e.amountSen === 0) continue;
    const g = groups.get(e.group);
    if (g) g.push(e); else groups.set(e.group, [e]);
  }

  const rows = new Map<string, AgingRow>();
  const rowOf = (p: AgingParty): AgingRow => {
    let r = rows.get(p.key);
    if (!r) {
      r = { key: p.key, code: p.code, name: p.name, balanceSen: 0, cells: Array<number>(AGING_COLUMNS).fill(0), unappliedSen: 0, items: [], unapplied: [] };
      rows.set(p.key, r);
    }
    return r;
  };

  for (const list of groups.values()) {
    const owed = list.filter((e) => e.amountSen > 0).sort(byDateThenDoc);
    const against = list.filter((e) => e.amountSen < 0).sort(byDateThenDoc);
    let pool = against.reduce((n, e) => n - e.amountSen, 0);
    const poolTotal = pool;
    for (const bill of owed) {
      const take = Math.min(pool, bill.amountSen);
      pool -= take;
      const openSen = bill.amountSen - take;
      const row = rowOf(bill.party);
      row.balanceSen += openSen;
      if (openSen > 0) {
        const on = opts.basis === 'due' ? (bill.dueDate ?? bill.date) : bill.date;
        const column = agingColumn(opts.asOf, on, opts.buckets);
        row.cells[column] += openSen;
        row.items.push({ group: bill.group, docNo: bill.docNo, kind: bill.kind, date: bill.date, dueDate: bill.dueDate, amountSen: bill.amountSen, openSen, column });
      }
    }
    let used = poolTotal - pool;
    for (const m of against) {
      const size = -m.amountSen;
      const spent = Math.min(used, size);
      used -= spent;
      const left = size - spent;
      if (left <= 0) continue;
      const row = rowOf(m.party);
      row.balanceSen -= left;
      row.unappliedSen -= left;
      row.unapplied.push({ docNo: m.docNo, kind: m.kind, date: m.date, amountSen: -left });
    }
  }

  for (const r of rows.values()) {
    r.items.sort(byDateThenDoc);
    r.unapplied.sort(byDateThenDoc);
  }
  return [...rows.values()]
    .filter((r) => r.balanceSen !== 0 || r.items.length > 0 || r.unapplied.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

export type AgingTotals = { balanceSen: number; cells: number[]; unappliedSen: number };

export function agingTotals(rows: readonly AgingRow[]): AgingTotals {
  const t: AgingTotals = { balanceSen: 0, cells: Array<number>(AGING_COLUMNS).fill(0), unappliedSen: 0 };
  for (const r of rows) {
    t.balanceSen += r.balanceSen;
    t.unappliedSen += r.unappliedSen;
    r.cells.forEach((v, i) => { t.cells[i] += v; });
  }
  return t;
}

/** A line split into pieces: the parts named for other groups (each its own
    amount, date and document), and what is left of the line in its own group.
    The parts never exceed the line — a part bigger than what is left is cut to
    it — so the pieces always add back to the line. */
export function splitLine(
  line: Omit<AgingEntry, 'group'> & { group: string },
  parts: ReadonlyArray<{ group: string; amountSen: number; date: string; docNo?: string; kind?: string }>,
): AgingEntry[] {
  const sign = line.amountSen < 0 ? -1 : 1;
  let left = Math.abs(line.amountSen);
  const out: AgingEntry[] = [];
  for (const p of parts) {
    const take = Math.min(left, Math.max(0, Math.round(p.amountSen)));
    if (take <= 0) continue;
    left -= take;
    out.push({ ...line, group: p.group, date: p.date, docNo: p.docNo ?? line.docNo, kind: p.kind ?? line.kind, amountSen: sign * take });
  }
  if (left > 0) out.push({ ...line, amountSen: sign * left });
  return out;
}
