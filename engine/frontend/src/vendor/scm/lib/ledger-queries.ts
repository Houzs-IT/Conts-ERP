import { useQuery } from '@tanstack/react-query';
import type { Department } from '../../../conts/department';
import { authedFetch } from './authed-fetch';
import { fmtDate } from '../../shared/format';
import { triggerDownload } from './fabric-csv';

export type LedgerJournal = 'SALES' | 'PURCHASE' | 'BANK' | 'CASH' | 'GENERAL';

export type LedgerLine = {
  lineId: string;
  date: string;
  jeNo: string;
  journal: LedgerJournal;
  counter: { code: string; name: string; more: number } | null;
  doc: string | null;
  doc2: string | null;
  description: string | null;
  who: string | null;
  unit?: string | null;
  project?: string | null;
  debitSen: number;
  creditSen: number;
  balanceSen: number;
  reversal: 'reversed' | 'contra' | '';
};

export type LedgerBlock = {
  code: string;
  name: string;
  type: string;
  openingSen: number;
  lines: LedgerLine[];
  debitSen: number;
  creditSen: number;
  closingSen: number;
};

export type LedgerReport = {
  from: string;
  to: string;
  showReversed: boolean;
  scope: { codes: string[]; fromCode: string | null; toCode: string | null; all: boolean };
  blocks: LedgerBlock[];
  totals: { debitSen: number; creditSen: number };
};

export type LedgerParams = {
  from: string;
  to: string;
  accounts?: string[];
  fromAccount?: string;
  toAccount?: string;
  showReversed?: boolean;
  department?: Department | '';
  unit?: string;
  project?: number | null;
};

export const ledgerQuery = (p: LedgerParams): string => {
  const q = new URLSearchParams();
  q.set('from', p.from);
  q.set('to', p.to);
  if (p.accounts && p.accounts.length > 0) q.set('accounts', p.accounts.join(','));
  else {
    if (p.fromAccount) q.set('fromAccount', p.fromAccount);
    if (p.toAccount) q.set('toAccount', p.toAccount);
  }
  if (p.showReversed) q.set('showReversed', '1');
  if (p.department) q.set('department', p.department);
  if (p.unit) q.set('unit', p.unit);
  if (p.project != null) q.set('project', String(p.project));
  return q.toString();
};

export const fetchLedger = (p: LedgerParams) => authedFetch<LedgerReport>(`/accounting/gl/ledger?${ledgerQuery(p)}`);

export const useLedger = (p: LedgerParams, enabled = true) => useQuery({
  queryKey: ['gl-ledger', ledgerQuery(p)],
  queryFn: () => fetchLedger(p),
  enabled: enabled && Boolean(p.from && p.to),
  staleTime: 30_000,
});

export const fmtLedger = (sen: number): string => {
  const abs = Math.abs(sen) / 100;
  const s = abs.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return sen < 0 ? `(${s})` : s;
};

export const fmtSide = (sen: number): string => (sen > 0 ? fmtLedger(sen) : '');

export const counterLabel = (c: LedgerLine['counter']): string =>
  c ? `${c.code} ${c.name}${c.more > 0 ? ` +${c.more}` : ''}` : '';

export const journalLabel = (j: LedgerJournal): string =>
  ({ SALES: 'Sales', PURCHASE: 'Purchase', BANK: 'Bank', CASH: 'Cash', GENERAL: 'General' })[j];

export const LEDGER_COLUMNS = ['Date', 'Entry', 'Journal', 'Other side', 'Ref. 1', 'Ref. 2', 'Description', 'Unit', 'Project', 'Debit', 'Credit', 'Balance'] as const;

const csvCell = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function ledgerCsv(r: LedgerReport): string {
  const head = ['Account', ...LEDGER_COLUMNS, 'Reversal'];
  const rows: string[][] = [head];
  for (const b of r.blocks) {
    rows.push([`${b.code} ${b.name}`, '', '', '', '', '', '', 'BALANCE B/F', '', '', '', '', fmtLedger(b.openingSen), '']);
    for (const l of b.lines) {
      rows.push([b.code, fmtDate(l.date), l.jeNo, journalLabel(l.journal), counterLabel(l.counter), l.doc ?? '', l.doc2 ?? '', l.description ?? '',
        l.unit ?? '', l.project ?? '', fmtSide(l.debitSen), fmtSide(l.creditSen), fmtLedger(l.balanceSen), l.reversal]);
    }
    rows.push([b.code, '', '', '', '', '', '', 'TOTAL', '', '', fmtLedger(b.debitSen), fmtLedger(b.creditSen), fmtLedger(b.closingSen), '']);
  }
  rows.push(['', '', '', '', '', '', '', 'GRAND TOTAL', '', '', fmtLedger(r.totals.debitSen), fmtLedger(r.totals.creditSen), '', '']);
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

export function downloadLedgerCsv(r: LedgerReport): void {
  triggerDownload(`general-ledger-${r.from}-to-${r.to}.csv`, '\ufeff' + ledgerCsv(r));
}
