import type { AgingRow } from '../../../vendor/scm/lib/aging-queries';

export type OverdueBucket = 'current' | 'd1' | 'd31' | 'd61' | 'd91';
export type BucketTone = 'calm' | 'info' | 'warn' | 'late';

export const OVERDUE_BUCKET: Record<OverdueBucket, { label: string; tone: BucketTone }> = {
  current: { label: 'Current', tone: 'calm' },
  d1: { label: '1-30', tone: 'info' },
  d31: { label: '31-60', tone: 'warn' },
  d61: { label: '61-90', tone: 'late' },
  d91: { label: '90+', tone: 'late' },
};

export const UNAPPLIED_LABEL = 'Unapplied';

export const bucketLabel = (b: OverdueBucket | 'unapplied'): string => (b === 'unapplied' ? UNAPPLIED_LABEL : OVERDUE_BUCKET[b].label);

export const soOfGroup = (group: string): string | null => (group.startsWith('SO:') ? group.slice(3) : null);

const dayNo = (iso: string): number =>
  Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;

export const daysBetween = (from: string, to: string): number => Math.round(dayNo(to) - dayNo(from));

export function overdueBucket(days: number): OverdueBucket {
  if (days <= 0) return 'current';
  if (days <= 30) return 'd1';
  if (days <= 60) return 'd31';
  if (days <= 90) return 'd61';
  return 'd91';
}

export type AgingInvoiceLine = {
  key: string;
  partyKey: string;
  partyCode: string | null;
  partyName: string;
  docNo: string;
  kind: string;
  date: string;
  dueDate: string | null;
  so: string | null;
  amountSen: number;
  outstandingSen: number;
  column: number | null;
  daysOverdue: number | null;
  bucket: OverdueBucket | 'unapplied';
};

const byOverdue = (a: AgingInvoiceLine, b: AgingInvoiceLine): number =>
  (b.daysOverdue ?? Number.NEGATIVE_INFINITY) - (a.daysOverdue ?? Number.NEGATIVE_INFINITY)
  || a.date.localeCompare(b.date)
  || a.docNo.localeCompare(b.docNo);

export function agingInvoiceLines(rows: readonly AgingRow[], asOf: string): AgingInvoiceLine[] {
  const out: AgingInvoiceLine[] = [];
  for (const r of rows) {
    const party = { partyKey: r.key, partyCode: r.code, partyName: r.name };
    r.items.forEach((i, n) => {
      const days = daysBetween(i.dueDate ?? i.date, asOf);
      out.push({
        key: `${r.key}|b${n}|${i.docNo}`, ...party,
        docNo: i.docNo, kind: i.kind, date: i.date, dueDate: i.dueDate,
        so: soOfGroup(i.group),
        amountSen: i.amountSen, outstandingSen: i.openSen, column: i.column,
        daysOverdue: days, bucket: overdueBucket(days),
      });
    });
    r.unapplied.forEach((u, n) => {
      out.push({
        key: `${r.key}|u${n}|${u.docNo}`, ...party,
        docNo: u.docNo, kind: u.kind, date: u.date, dueDate: null, so: null,
        amountSen: u.amountSen, outstandingSen: u.amountSen, column: null,
        daysOverdue: null, bucket: 'unapplied',
      });
    });
  }
  return out.sort(byOverdue);
}

export type AgingPartyCounts = { cells: number[]; unapplied: number; all: number };

export function agingPartyCounts(rows: readonly AgingRow[], columns: number): AgingPartyCounts {
  const cells = Array<number>(columns).fill(0);
  let unapplied = 0;
  for (const r of rows) {
    r.cells.forEach((v, i) => { if (v !== 0 && i < columns) cells[i] += 1; });
    if (r.unappliedSen !== 0) unapplied += 1;
  }
  return { cells, unapplied, all: rows.length };
}

export type AgingPick = number | 'unapplied' | null;

export const partiesIn = (rows: readonly AgingRow[], pick: AgingPick): AgingRow[] =>
  pick === null ? [...rows]
    : pick === 'unapplied' ? rows.filter((r) => r.unappliedSen !== 0)
      : rows.filter((r) => r.cells[pick] !== 0);

export const linesIn = (lines: readonly AgingInvoiceLine[], pick: AgingPick): AgingInvoiceLine[] =>
  pick === null ? [...lines]
    : pick === 'unapplied' ? lines.filter((l) => l.bucket === 'unapplied')
      : lines.filter((l) => l.column === pick);
