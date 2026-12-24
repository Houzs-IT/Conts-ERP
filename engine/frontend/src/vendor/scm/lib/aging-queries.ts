import { useQuery } from '@tanstack/react-query';
import type { Department } from '../../../conts/department';
import { authedFetch } from './authed-fetch';
import { retryUnlessClientError } from '../../../lib/retryPolicy';

export type AgingSide = 'ar' | 'ap';
export type AgingBasis = 'invoice' | 'due';
export type AgingBuckets = 'month' | 'day';
export type AgingControl = string;

export type AgingOpenItem = { group: string; docNo: string; kind: string; date: string; dueDate: string | null; amountSen: number; openSen: number; column: number };
export type AgingUnappliedItem = { docNo: string; kind: string; date: string; amountSen: number };
export type AgingRow = {
  key: string;
  code: string | null;
  name: string;
  balanceSen: number;
  cells: number[];
  unappliedSen: number;
  items: AgingOpenItem[];
  unapplied: AgingUnappliedItem[];
};
export type AgingAccount = { code: string; name: string; other: boolean };
export type AgingReportData = {
  asOf: string;
  basis: AgingBasis;
  buckets: AgingBuckets;
  control: AgingControl;
  department: Department | null;
  accounts: AgingAccount[];
  rows: AgingRow[];
  totals: { balanceSen: number; cells: number[]; unappliedSen: number };
  controls: Array<{ code: string; balanceSen: number }>;
  differenceSen: number;
  /** Open invoices brought over as migrated paperwork: never booked here, not aged. */
  outside: { count: number; sen: number };
  opening: { splitSen: number; unsplitSen: number };
};

export const AGING_COLUMN_LABELS: Record<AgingBuckets, string[]> = {
  month: ['This month', '1 month', '2 months', '3 months', '4 months +'],
  day: ['0–30', '31–60', '61–90', '91–120', 'Over 120 days'],
};

export type AgingParams = { asOf: string; basis: AgingBasis; buckets: AgingBuckets; control: AgingControl; department: Department | '' };

export const agingPath = (side: AgingSide, p: AgingParams): string => {
  const qs = new URLSearchParams({ asOf: p.asOf, basis: p.basis, buckets: p.buckets, control: p.control });
  if (p.department) qs.set('department', p.department);
  return `/accounting/${side}-aging?${qs.toString()}`;
};

export const useAging = (side: AgingSide, p: AgingParams) => useQuery({
  queryKey: [side === 'ar' ? 'ar-aging' : 'ap-aging', p.asOf, p.basis, p.buckets, p.control, p.department],
  queryFn: () => authedFetch<AgingReportData>(agingPath(side, p)),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});
