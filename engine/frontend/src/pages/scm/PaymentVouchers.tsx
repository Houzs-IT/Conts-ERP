// ----------------------------------------------------------------------------
// PaymentVouchers — list of standalone Payment Vouchers (PV), cloned from the
// Purchase Invoices list UX (DataGrid, status chips, double-click → detail,
// right-click context menu).
//
// A Payment Voucher is a "very plain" cash-out document: pay a vendor that is
// NOT a goods invoice (freight forwarder, one-off service). Created at
// /scm/payment-vouchers/new, posted to the GL from the detail page.
//
// HOUZS VENDOR — port of 2990's apps/backend/src/pages/PaymentVouchers.tsx.
// Import boundary only: react-router → react-router-dom; flow-queries PV hooks →
// vendored payment-voucher-queries; components/lib → ../../vendor/scm/*; nav
// repointed to the parallel /scm/* routes.
// ----------------------------------------------------------------------------

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { Button } from '@2990s/design-system';
import { usePaymentVouchersPaged, usePaymentVouchersDueOn, fetchPaymentVouchersForExport, useCancelPaymentVoucher, useSubmitPaymentVoucher, useCheckPaymentVoucher, useApprovePaymentVoucher, fetchPvPrintDetail, fetchPvPrintBundle, type PayeeBank, type PaymentVoucherRow } from '../../vendor/scm/lib/payment-voucher-queries';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { deliverPdfBlob, type PdfAction } from '../../vendor/scm/lib/pdf-common';
import { DataGridCompat, type GridColumn } from '../../components/DataGridCompat';
import { cancelledDocNoClass, cancelledRowClass } from '../../lib/scm';
import { StatusPill } from '../../vendor/scm/components/StatusPill';
import { humaniseStatusKey, statusLabel } from '../../vendor/scm/lib/status-pill';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { setupPageOf, type SetupPage } from '../../conts/setupPages';
import { useAuth as useHouzsAuth } from '../../auth/AuthContext';
import { fmtDateOrDash, fmtMoneySen } from '@2990s/shared';
import styles from './Suppliers.module.css';
import { PageHeader } from '../../components/Layout';
import { FilterPills } from '../../components/FilterPills';
import { TabStrip } from '../../components/TabStrip';
import { ListPager } from '../../components/ListPager';
import { SearchScopeHint } from '../../components/SearchScopeHint';
import { SearchProgress } from '../../components/SearchProgress';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useDebouncedSearchTerm, useSearchResultTransition } from '../../hooks/useServerSearch';
import { useServerColumnFunnels, funnelValues } from '../../hooks/useServerColumnFunnels';
import { conditionDateRange } from '../../components/dataTableConditionFilters';
import { monthLabel, shiftMonth, validMonth, withMonth } from './pvMonth';
import { todayMyt } from '../../vendor/scm/lib/dates';
import { userErrorText } from '../../lib/error-sentences';

const ICON = { size: 16, strokeWidth: 1.75 } as const;

/* The owner's four layers as chips (2026-09-02). The enum underneath stays
   DRAFT/POSTED/CANCELLED — Prepared and Checked are DRAFTs wearing marks, so
   the chip filter reads the marks, not just the status. */
const STATUS_CHIPS = ['all', 'DRAFT', 'PREPARED', 'CHECKED', 'POSTED', 'ADVANCE', 'CANCELLED'] as const;

/* An advance not yet knocked off (owner 2026-09-06: 如果这个 prepay 还没有
   knock off 单,在 listing 要特别显示 — AutoCount paints such rows blue). The
   row goes blue AND wears a pill with the open amount: colour alone says
   neither how much nor, to a colour-blind clerk, anything at all. */
const advanceOpenSen = (r: PaymentVoucherRow): number => Number(r.advance_remaining_sen ?? 0);
const ADVANCE_BLUE = 'var(--c-blue, #1d4ed8)';

const CHIP_LABELS: Record<string, string> = {
  all: 'All', DRAFT: 'Draft', PREPARED: 'Prepared', CHECKED: 'Checked',
  POSTED: 'Approved', ADVANCE: 'Advance open', CANCELLED: 'Cancelled',
};

const fmtMoney = (centi: number, currency = 'MYR'): string => fmtMoneySen(centi, currency);

const PV_LIST_STORAGE_KEY = 'pv-list.layout.v1';

const payeeBanks = (r: PaymentVoucherRow): PayeeBank[] => (r.payee_bank ? [r.payee_bank, ...(r.payee_bank.others ?? [])] : []);

const buildPvColumns = (): GridColumn<PaymentVoucherRow>[] => [
  {
    key: 'pv_number', serverSortable: true, label: 'Voucher No.', width: 150, sortable: true,
    accessor: (r) => <span className={cancelledDocNoClass(r.status)} style={{ fontWeight: 700, color: '#16695f', fontVariantNumeric: 'tabular-nums' }}>{r.pv_number}</span>,
    searchValue: (r) => r.pv_number,
    exportValue: (r) => r.pv_number,
    sortFn: (a, b) => a.pv_number.localeCompare(b.pv_number),
  },
  {
    key: 'payee_name', serverSortable: true, label: 'Payee', width: 240, sortable: true, groupable: true,
    accessor: (r) => r.payee_name || r.supplier?.name || '—',
    searchValue: (r) => `${r.payee_name ?? ''} ${r.supplier?.name ?? ''}`.trim(),
    groupValue: (r) => r.payee_name || r.supplier?.name || '(none)',
    sortFn: (a, b) => (a.payee_name ?? '').localeCompare(b.payee_name ?? ''),
  },
  {
    /* Who asked for the payment (chew, 7 Dec 2026): the payment request's requester, the claim's submitter, the float's keeper. */
    key: 'requesters', serverSortable: true, label: 'Requester', width: 150, sortable: true, groupable: true,
    accessor: (r) => (r.requesters?.length ? r.requesters.join(', ') : <span style={{ color: 'var(--fg-muted)' }}>—</span>),
    searchValue: (r) => (r.requesters ?? []).join(' '),
    exportValue: (r) => (r.requesters ?? []).join(', '),
    groupValue: (r) => (r.requesters?.length ? r.requesters.join(', ') : '(none)'),
    sortFn: (a, b) => (a.requesters ?? []).join(', ').localeCompare((b.requesters ?? []).join(', ')),
  },
  {
    /* The requester's email (finance, 11 Dec 2026), from Finance > Staff emails, else the one they sign in with. */
    key: 'requester_emails', label: 'Requester email', width: 220, sortable: false,
    accessor: (r) => (r.requester_emails?.length
      ? r.requester_emails.map((e) => <a key={e} href={`mailto:${e}`} onClick={(ev) => ev.stopPropagation()} style={{ display: 'block', textDecoration: 'underline' }}>{e}</a>)
      : <span style={{ color: 'var(--fg-muted)' }}>—</span>),
    searchValue: (r) => (r.requester_emails ?? []).join(' '),
    exportValue: (r) => (r.requester_emails ?? []).join(', '),
  },
  {
    key: 'payee_bank', serverSortable: true, label: 'Bank Account', width: 200, sortable: true,
    /* One voucher may pay claims to several accounts (chew, 16 Dec 2026): each is listed, so none is taken for the whole. */
    accessor: (r) => (r.payee_bank
      ? <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{payeeBanks(r).map((b) => (
        <span key={b.accountNo} style={{ display: 'block' }} title={[b.bankName, b.accountName].filter(Boolean).join(' · ')}>{b.bankName} {b.accountNo}</span>
      ))}</span>
      : <span style={{ color: 'var(--c-error, #b3261e)', fontSize: 12 }}>No bank details</span>),
    searchValue: (r) => payeeBanks(r).map((b) => b.accountNo).join(' '),
    exportValue: (r) => payeeBanks(r).map((b) => `${b.bankName} ${b.accountNo}`).join(', '),
    sortFn: (a, b) => (a.payee_bank?.accountNo ?? '').localeCompare(b.payee_bank?.accountNo ?? ''),
  },
  {
    /* The unit or project each voucher is for (chew, 4 Dec 2026), as Payment requests shows it. */
    key: 'targets', serverSortable: true, label: 'Unit / Project', width: 200, sortable: true, groupable: true,
    accessor: (r) => (r.targets?.length ? r.targets.join(', ') : <span style={{ color: 'var(--fg-muted)' }}>—</span>),
    searchValue: (r) => (r.targets ?? []).join(' '),
    exportValue: (r) => (r.targets ?? []).join(', '),
    groupValue: (r) => (r.targets?.length ? r.targets.join(', ') : '(none)'),
    sortFn: (a, b) => (a.targets ?? []).join(', ').localeCompare((b.targets ?? []).join(', ')),
  },
  {
    key: 'credit_account_code', serverSortable: true, label: 'Paid From', width: 120, sortable: true, groupable: true,
    accessor: (r) => r.credit_account_code ?? '—',
    searchValue: (r) => r.credit_account_code ?? '',
    groupValue: (r) => r.credit_account_code ?? '(none)',
  },
  {
    key: 'voucher_date', serverSortable: true, label: 'Date', width: 120, sortable: true,
    accessor: (r) => fmtDateOrDash(r.voucher_date),
    searchValue: (r) => r.voucher_date ?? '',
    sortFn: (a, b) => String(a.voucher_date ?? '').localeCompare(String(b.voucher_date ?? '')),
    filterType: 'date', dateValue: (r) => r.voucher_date,
  },
  {
    /* The payment request's Wanted by (chew, 4 Dec 2026): the soonest of the requests the voucher pays. */
    key: 'wanted_on', serverSortable: true, label: 'Wanted by', width: 120, sortable: true,
    accessor: (r) => fmtDateOrDash(r.wanted_on ?? null),
    searchValue: (r) => r.wanted_on ?? '',
    exportValue: (r) => r.wanted_on ?? '',
    sortFn: (a, b) => String(a.wanted_on ?? '9999').localeCompare(String(b.wanted_on ?? '9999')),
    filterType: 'date', dateValue: (r) => r.wanted_on ?? null,
  },
  {
    key: 'total_sen', serverSortable: true, label: 'Total', width: 130, sortable: true, align: 'right', groupable: false,
    accessor: (r) => (
      <span style={{ fontFamily: 'var(--font-mark)', color: '#16695f', fontWeight: 800 }}>
        {fmtMoney(Number(r.total_sen ?? 0), r.currency)}
      </span>
    ),
    searchValue: (r) => fmtMoney(Number(r.total_sen ?? 0), r.currency),
    exportValue: (r) => Number(r.total_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => Number(a.total_sen ?? 0) - Number(b.total_sen ?? 0),
  },
  {
    key: 'status', serverSortable: true, label: 'Status', width: 160, sortable: true, groupable: true,
    /* The four layers' marks ride BESIDE the pill, never inside the status
       enum (the 0324 lesson). A checked DRAFT reads differently from a
       prepared one, and the list is where each layer finds what is waiting
       for them. */
    accessor: (r) => (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <StatusPill docType="pv" status={r.status} />
        {r.status === 'DRAFT' && r.checked_at != null && (
          <span style={{ fontSize: 'var(--fs-12, 12px)', color: 'var(--c-green, #2c7a3f)' }}>checked — awaiting approval</span>
        )}
        {r.status === 'DRAFT' && r.submitted_at != null && r.checked_at == null && (
          <span style={{ fontSize: 'var(--fs-12, 12px)', color: 'var(--c-orange, #b06000)' }}>prepared — awaiting check</span>
        )}
        {advanceOpenSen(r) > 0 && (
          <span style={{ fontSize: 'var(--fs-12, 12px)', color: ADVANCE_BLUE, fontWeight: 600, whiteSpace: 'nowrap' }}>
            Advance not yet offset {fmtMoney(advanceOpenSen(r), r.currency)}
          </span>
        )}
      </span>
    ),
    searchValue: (r) => queueLabel(r),
    groupValue: (r) => queueLabel(r),
    exportValue: (r) => queueLabel(r),
    sortFn: (a, b) => a.status.localeCompare(b.status),
  },
];

/* The searchable/groupable text mirrors what the cell SHOWS — a grouped list
   splits the layers the same way the eye does. */
function queueLabel(r: { status: string; submitted_at?: string | null; checked_at?: string | null; approved_at?: string | null }): string {
  if (r.status !== 'DRAFT') return statusLabel('pv', r.status);
  if (r.checked_at != null) return `${statusLabel('pv', r.status)} · checked`;
  if (r.submitted_at != null) return `${statusLabel('pv', r.status)} · prepared`;
  return statusLabel('pv', r.status);
}

/* Batch eligibility — the same questions the detail page's buttons ask, so
   the tick can never offer what the door would refuse. Approvable includes
   the approved-but-still-DRAFT row: that is a post that died halfway, and
   re-approve resumes it (§0b). */
const isPreparable = (r: PaymentVoucherRow): boolean =>
  r.status === 'DRAFT' && r.submitted_at == null;
const isCheckable = (r: PaymentVoucherRow): boolean =>
  r.status === 'DRAFT' && r.submitted_at != null && r.checked_at == null;
const isApprovable = (r: PaymentVoucherRow): boolean =>
  r.status === 'DRAFT' && r.checked_at != null;

/* MYR-equivalent for the approve dialog — the same conversion Daily Bank and
   posting use: round(total_sen × exchange_rate). */
const myrSen = (r: PaymentVoucherRow): number => {
  const raw = Number(r.exchange_rate ?? 1);
  const rate = Number.isFinite(raw) && raw > 0 ? raw : 1;
  return Math.round(Number(r.total_sen ?? 0) * rate);
};

/** The ticked vouchers' count and total, as plain text at the right of the pager row, under the list (finance, 9 Dec
    2026: no box, the page's own text size, just "1 item ticked   RM 412.85"). */
export function TickedTotalBar({ rows }: { rows: readonly PaymentVoucherRow[] }) {
  const totalSen = rows.reduce((s, r) => s + myrSen(r), 0);
  const foreign = rows.some((r) => (r.currency ?? 'MYR') !== 'MYR');
  return (
    <div role="status" aria-label="Ticked vouchers" data-testid="pv-ticked-total"
      style={{ display: 'flex', alignItems: 'baseline', gap: 40, fontSize: 'var(--fs-13, 13px)', fontVariantNumeric: 'tabular-nums' }}>
      <span>{rows.length} {rows.length === 1 ? 'item' : 'items'} ticked</span>
      <strong title={foreign ? 'MYR equivalent' : undefined}>{fmtMoney(totalSen, 'MYR')}{foreign && ' (MYR equiv.)'}</strong>
    </div>
  );
}

/** The count of vouchers still to pay that fall due today, in the space right of the search (finance, 11 Dec 2026).
    A click lists them; another click (or Show all vouchers) goes back. */
type DueKind = 'today' | 'overdue' | 'soon';
/* The card being viewed is filled with its own colour (finance, 14 Dec 2026: "add a background color on the 3 due cards, when
   viewed so that i am aware"): overdue red, due today amber, due soon the main colour. Its glass finish is dropped while it is
   viewed, since the glass painted over the old selected fill in the Conts app. */
const DUE_ON: Record<DueKind, string> = {
  overdue: 'border-err bg-err-bg',
  today: 'border-warning-text bg-warning-bg',
  soon: 'border-primary bg-primary-soft',
};
const DUE_CARD: Record<DueKind, { testId: string; hint: string }> = {
  overdue: { testId: 'pv-overdue', hint: 'List the vouchers still to pay whose Wanted by has passed' },
  today: { testId: 'pv-due-today', hint: 'List the vouchers still to pay that are due today' },
  soon: { testId: 'pv-due-soon', hint: 'List the vouchers still to pay that are due in the next few days' },
};

export function DueTodayCard({ on, count, loading, active, onClick, kind = 'today', soonDays = 3 }: { on: string; count: number | undefined; loading: boolean; active: boolean; onClick: () => void; kind?: DueKind; soonDays?: number }) {
  const overdue = kind === 'overdue';
  /* Overdue (finance, 11 Dec 2026): still to pay, Wanted by already past; its number in red when there are any. */
  const late = overdue && (count ?? 0) > 0;
  return (
    <button type="button" onClick={onClick} aria-pressed={active} data-testid={DUE_CARD[kind].testId}
      title={active ? 'Show every voucher again' : DUE_CARD[kind].hint}
      className={`min-w-[180px] rounded-lg text-left transition-colors hover:border-primary ${active ? `border-2 px-[19px] py-[15px] ${DUE_ON[kind]}` : 'dc-glass border border-border bg-surface px-5 py-4'}`}>
      <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted">{kind === 'overdue' ? 'Overdue' : kind === 'soon' ? `Due in next ${soonDays} days` : `Due today · ${fmtDateOrDash(on)}`}</div>
      <div className={`mt-1 text-[28px] font-semibold leading-tight tabular-nums ${late ? 'text-err' : 'text-ink'}`}>{loading ? '…' : count ?? '—'}</div>
      <div className="text-[12px] text-ink-muted">
        {active ? 'Showing them: click to show all' : count === 1 ? 'payment still to pay' : 'payments still to pay'}
      </div>
    </button>
  );
}

export const PaymentVouchers = () => {
  const navigate = useNavigate();
  const askConfirm = useConfirm();
  const notify = useNotify();
  const { can } = useHouzsAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const statusChip = searchParams.get('status') ?? 'all';
  const search = searchParams.get('q') ?? '';
  const month = validMonth(searchParams.get('month'));
  /* Payments and Utility bills on tabs of their own, as on Payment requests (finance, 11 Dec 2026). */
  const group: 'payments' | 'utilities' = searchParams.get('tab') === 'utilities' ? 'utilities' : 'payments';
  /* "Due today": the vouchers still to pay whose Wanted by is today, payments and utilities alike. */
  const today = todayMyt();
  const dueQ = usePaymentVouchersDueOn(today);
  /* ?due=today or ?due=overdue (still to pay, Wanted by already past). */
  const dueParam = searchParams.get('due');
  const dueView: DueKind | null = dueParam === 'today' || dueParam === 'overdue' || dueParam === 'soon' ? dueParam : null;
  const soonDays = dueQ.data?.soonDays ?? 3;

  const setGroup = (g: 'payments' | 'utilities') => {
    const next = new URLSearchParams(searchParams);
    if (g === 'payments') next.delete('tab'); else next.set('tab', g);
    next.delete('page');
    setSearchParams(next, { replace: true });
  };
  const setDue = (view: DueKind | null) => {
    const next = new URLSearchParams(searchParams);
    if (view) next.set('due', view); else next.delete('due');
    next.delete('page');
    setSearchParams(next, { replace: true });
  };
  const page = Math.max(0, parseInt(searchParams.get('page') ?? '0', 10) || 0);
  const [pageSize, setPageSize] = useLocalStorage<number>('scm:perpage:payment-vouchers', 50);
  const [sort, setSort] = useState<string | undefined>(undefined);
  const setPageParam = (nextPage: number) => {
    const next = new URLSearchParams(searchParams);
    if (nextPage <= 0) next.delete('page'); else next.set('page', String(nextPage));
    setSearchParams(next, { replace: true });
  };
  const setStatusChip = (s: string) => {
    const next = new URLSearchParams(searchParams);
    if (s === 'all') next.delete('status'); else next.set('status', s);
    next.delete('page');
    setSearchParams(next, { replace: true });
  };
  const setMonth = (m: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (!m) next.delete('month'); else next.set('month', m);
    next.delete('page');
    setSearchParams(next, { replace: true });
  };
  const monthInputRef = useRef<HTMLInputElement>(null);
  /* One click opens the month picker every time. Where the browser has no showPicker, focusing the field and clicking it does. */
  const openMonthPicker = () => {
    const el = monthInputRef.current;
    if (!el) return;
    try { el.showPicker(); } catch { el.focus(); el.click(); }
  };
  const setSearch = (term: string) => {
    const next = new URLSearchParams(searchParams);
    if (!term.trim()) next.delete('q'); else next.set('q', term);
    next.delete('page');
    setSearchParams(next, { replace: true });
  };
  const sortSyncedRef = useRef(false);
  const handleSortChange = (next: { key: string; dir: 'asc' | 'desc' } | null) => {
    setSort(next ? `${next.key}:${next.dir}` : undefined);
    if (!sortSyncedRef.current) {
      sortSyncedRef.current = true;
      return;
    }
    setPageParam(0);
  };
  const { serverFunnels, onColFiltersChange } = useServerColumnFunnels(
    (columnFilters) => ({ ...conditionDateRange(columnFilters['voucher_date']), paidFrom: funnelValues(columnFilters, 'credit_account_code') }),
    () => setPageParam(0),
  );
  const { requestTerm: debouncedSearch } = useDebouncedSearchTerm(search);
  const listFilters = dueView
    ? (dueView === 'today' ? { due: today, sort } : dueView === 'overdue' ? { overdue: today, sort } : { soon: today, sort })
    : { chip: statusChip, q: debouncedSearch, sort, group, ...serverFunnels, ...withMonth(month, { from: serverFunnels.from, to: serverFunnels.to }) };

  const { data, isLoading, isFetching, isPlaceholderData, error } = usePaymentVouchersPaged({ ...listFilters, page, pageSize });
  const searchTransition = useSearchResultTransition({
    inputTerm: search,
    requestTerm: debouncedSearch,
    isFetching,
    isPlaceholderData,
    hasData: data !== undefined,
    hasError: Boolean(error),
  });
  const total = data?.total ?? 0;
  const cancelPv = useCancelPaymentVoucher();
  const preparePv = useSubmitPaymentVoucher();
  const checkPv = useCheckPaymentVoucher();
  const approvePv = useApprovePaymentVoucher();

  const canCreate = can('scm.payment_voucher.create');
  const canCancel = can('scm.payment_voucher.cancel');
  const canWrite = can('scm.payment_voucher.write');
  const canCheck = can('scm.payment_voucher.check');
  const canApprove = can('scm.payment_voucher.approve');

  const allRows = useMemo<PaymentVoucherRow[]>(() => (data?.paymentVouchers ?? []) as PaymentVoucherRow[], [data]);
  const rows = allRows;
  const columns = useMemo(() => buildPvColumns(), []);

  /* ── 批量tick yes (the owner, 2026-09-02) — tick the rows whose yes is
     yours to give, one button stamps them one by one. Each voucher still
     walks through its OWN door (permission, gate, audit, and for approve
     the whole post) — a failure names itself and the rest carry on. */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchRunning, setBatchRunning] = useState(false);
  useEffect(() => {
    setSelected(new Set());
  }, [statusChip, page, debouncedSearch, sort, serverFunnels, month, group, dueView]);
  const byId = useMemo(() => new Map(allRows.map((r) => [r.id, r])), [allRows]);
  const tickedRows = useMemo(
    () => [...selected].map((k) => byId.get(k)).filter((r): r is PaymentVoucherRow => Boolean(r)),
    [selected, byId],
  );
  const prepareTargets = canWrite ? tickedRows.filter(isPreparable) : [];
  const checkTargets = canCheck ? tickedRows.filter(isCheckable) : [];
  const approveTargets = canApprove ? tickedRows.filter(isApprovable) : [];

  const runBatch = async (kind: 'prepare' | 'check' | 'approve') => {
    /* Voucher-date order, then the Draft/creation order (docs/bugs/0653): the
       formal number is minted the moment a voucher is checked, so a batch that
       ran in TICK order once gave the 28/04 vouchers 001/002 and the 21/04 ones
       003–006. Tick order is the operator's mouse; the date is the paper's. */
    const targets = [...(kind === 'prepare' ? prepareTargets : kind === 'check' ? checkTargets : approveTargets)]
      .sort((a, b) => String(a.voucher_date ?? '').localeCompare(String(b.voucher_date ?? '')) || String(a.pv_number).localeCompare(String(b.pv_number)));
    if (targets.length === 0) return;
    /* Prepare is freely reversible (withdraw, and the voucher stays editable)
       so it runs without a dialog — same as the detail page's button. The two
       yeses move money standing, so they keep theirs. */
    if (kind !== 'prepare') {
      const verb = kind === 'check' ? 'Check' : 'Approve & post';
      const totalMyr = targets.reduce((s, r) => s + myrSen(r), 0);
      const ok = await askConfirm({
        title: `${verb} ${targets.length} voucher(s)?`,
        body: kind === 'check'
          ? `The first yes on each: they lock, and ≈ ${fmtMoney(totalMyr)} reserves against Daily Bank's available money.`
          : `The second yes on each posts its journal entry to the GL — ≈ ${fmtMoney(totalMyr)} leaves the books now.`,
        confirmLabel: verb,
      });
      if (!ok) return;
    }
    setBatchRunning(true);
    const failures: string[] = [];
    let fix: SetupPage | null = null;
    let done = 0;
    const mut = kind === 'prepare' ? preparePv : kind === 'check' ? checkPv : approvePv;
    for (const r of targets) {
      try {
        await mut.mutateAsync(r.id);
        done += 1;
      } catch (e) {
        failures.push(`${r.pv_number}: ${userErrorText(e, 'Refresh to check, then try again.')}`);
        fix = fix ?? setupPageOf(e);
      }
    }
    setBatchRunning(false);
    setSelected(new Set());
    void notify({
      title: `${done} of ${targets.length} ${kind === 'prepare' ? 'prepared' : kind === 'check' ? 'checked' : 'approved & posted'}`,
      body: failures.length > 0 ? failures.join('\n') : 'Nothing refused.',
      tone: failures.length > 0 ? 'error' : 'info',
      ...(fix ? { link: { label: 'Set it now', to: fix.to } } : {}),
    });
  };

  /* ── Batch print (owner 2026-09-03: 可选多张 pv + document, 就 pv+document,
     pv+document…) — ONE merged PDF in LIST order. Each ticked voucher loads
     fresh and renders as its OWN jsPDF (its own page numbering); the Worker
     appends each one's stored files where they live (print-bundle) and hands
     the finished PDF back. One voucher failing to load fails the WHOLE print
     with its number — a batch quietly missing a voucher is the dishonest
     branch. */
  const [printing, setPrinting] = useState(false);
  /* Files or not is the OPERATOR's call per batch too (owner 2026-09-04:
     批量那边也要有这个选) — default ON. Without files nothing needs the
     Worker: the vouchers render into ONE shared jsPDF client-side, the
     combined-PI pattern. */
  const [batchWithFiles, setBatchWithFiles] = useState(true);
  const printSelected = async (action: PdfAction) => {
    const targets = rows.filter((r) => selected.has(r.id));
    if (targets.length === 0 || printing) return;
    setPrinting(true);
    try {
      const [{ jsPDF }, { default: autoTable }, { renderPaymentVoucherInto, pdfBytesToBase64, withLineTargets }, accountsRes] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
        import('../../vendor/scm/lib/payment-voucher-pdf'),
        authedFetch<{ accounts: Array<{ account_code: string; account_name: string }> }>('/accounting/accounts'),
      ]);
      const names = new Map(accountsRes.accounts.map((a) => [a.account_code, a.account_name]));
      const nameOf = (code: string) => names.get(code) ?? null;

      if (!batchWithFiles) {
        /* Vouchers only — one shared doc, each starting on a fresh page. */
        const doc = new jsPDF({ unit: 'mm', format: 'a4' });
        for (let i = 0; i < targets.length; i += 1) {
          if (i > 0) doc.addPage();
          const detail = await fetchPvPrintDetail(targets[i]!.id);
          type A = Parameters<typeof renderPaymentVoucherInto>;
          await renderPaymentVoucherInto(
            doc, autoTable,
            detail.paymentVoucher as unknown as A[2],
            withLineTargets(detail.lines, detail.lineTargets) as unknown as A[3],
            detail.allocations as unknown as A[4],
            nameOf,
          );
        }
        deliverPdfBlob(doc.output('blob'), 'payment-vouchers.pdf', action);
        return;
      }

      const parts: Array<{ pvId: string; voucherBase64: string }> = [];
      for (const r of targets) {
        const detail = await fetchPvPrintDetail(r.id);
        const doc = new jsPDF({ unit: 'mm', format: 'a4' });
        type A = Parameters<typeof renderPaymentVoucherInto>;
        await renderPaymentVoucherInto(
          doc, autoTable,
          detail.paymentVoucher as unknown as A[2],
          withLineTargets(detail.lines, detail.lineTargets) as unknown as A[3],
          detail.allocations as unknown as A[4],
          nameOf,
        );
        parts.push({ pvId: r.id, voucherBase64: pdfBytesToBase64(doc.output('arraybuffer') as ArrayBuffer) });
      }
      const blob = await fetchPvPrintBundle(parts);
      deliverPdfBlob(blob, 'payment-vouchers.pdf', action);
    } catch (e) {
      void notify({ title: 'Batch print failed, nothing was printed', body: userErrorText(e, 'Try again.'), tone: 'error' });
    } finally {
      setPrinting(false);
    }
  };

  const doCancelPv = async (r: PaymentVoucherRow) => {
    if (!(await askConfirm({ title: `Cancel voucher ${r.pv_number}?`, body: 'This sets status to CANCELLED and reverses the GL entry if it was posted.', confirmLabel: 'Cancel voucher', danger: true }))) return;
    cancelPv.mutate(r.id, {
      onError: (error) => notify({ title: 'Cancel failed', body: `${userErrorText(error, 'Refresh to check, then try again.')}`, tone: 'error' }),
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Finance"
        title="Payment vouchers"
        actions={
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            {canCreate && (
              <>
                {/* Two documents, AutoCount-style (owner 2026-08-30): the AP
                    Payment settles a supplier's invoices with an automatic AP
                    debit; the Payment Voucher pays expenses, lines by hand. */}
                <Button variant="primary" size="sm" onClick={() => navigate('/scm/payment-vouchers/new?type=ap')}>
                  <Plus {...ICON} />
                  <span>New AP Payment</span>
                </Button>
                <Button variant="secondary" size="sm" onClick={() => navigate('/scm/payment-vouchers/new')}>
                  <Plus {...ICON} />
                  <span>New Payment Voucher</span>
                </Button>
                {/* The third kind (§14): money back to a customer, named by
                    the order or the cancelled invoice it refunds. */}
                <Button variant="secondary" size="sm" onClick={() => navigate('/scm/payment-vouchers/new?type=refund')}>
                  <Plus {...ICON} />
                  <span>New Customer Refund</span>
                </Button>
                {/* The bill pile: drop many bills, they come back read and
                    grouped by supplier (owner's three cases, 2026-09-02). */}
                <Button variant="ghost" size="sm" onClick={() => navigate('/scm/payment-vouchers/scan')}>
                  <span>📷 Scan bills</span>
                </Button>
              </>
            )}
          </div>
        }
      />

      <p className={styles.eyebrow}>
        {isLoading ? 'Loading vouchers…' : `${total.toLocaleString()} payment vouchers`}
      </p>

      <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-1 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search voucher, payee, claim, request, requester, unit…"
          aria-label="Search payment vouchers"
          className="h-11 w-full min-w-0 rounded-md border border-border bg-surface px-3.5 text-[13px] text-ink outline-none transition-colors placeholder:text-ink-muted focus:border-primary focus:ring-2 focus:ring-primary/20 sm:h-9 sm:max-w-[320px]"
        />
        <SearchProgress active={searchTransition.isSearching} label={searchTransition.statusText} />
        <SearchScopeHint
          scope="server"
          searching={searchTransition.isSearching}
          countPending={isLoading || isPlaceholderData || Boolean(error) || searchTransition.resultsAreStale}
          resultCount={total}
          term={search}
        />
      </div>

      {/* One month of voucher dates, empty is every month (owner, 7 Dec 2026). Compact (8 Dec 2026: "make it smaller"), on its own line under the search: ‹ Nov 2026 ›. The label opens the month picker. */}
      <div className="dc-glass flex h-11 w-fit items-center rounded-md border border-border bg-surface px-0.5 text-[13px] text-ink sm:h-9" role="group" aria-label="Voucher month">
        <button type="button" aria-label="Previous month" title="Previous month"
          onClick={() => setMonth(shiftMonth(month ?? todayMyt().slice(0, 7), month ? -1 : 0))}
          className="grid h-full w-10 place-items-center rounded-md text-ink-muted hover:bg-primary-soft hover:text-ink sm:w-7">
          <ChevronLeft size={16} />
        </button>
        {/* The label is a button that opens the picker; the month input sits hidden under it, only to anchor the picker
            and take the choice. Clicking the see-through input itself opened the picker only now and then (finance,
            8 Dec 2026): its own click landed on a part of the field, and the browser's toggle fought showPicker. */}
        <span className="relative inline-flex h-full">
          <button type="button" onClick={openMonthPicker} aria-label={month ? `Month: ${monthLabel(month)}. Pick another` : 'Pick a month'}
            title={month ? `Vouchers dated in ${monthLabel(month)}: click to pick another month` : 'Every month: click to pick one'}
            className="inline-flex h-full items-center rounded-md px-1.5 font-semibold tabular-nums hover:bg-primary-soft">
            <span className={month ? '' : 'font-normal text-ink-muted'}>{month ? monthLabel(month) : 'All months'}</span>
          </button>
          <input
            ref={monthInputRef}
            type="month"
            value={month ?? ''}
            onChange={(e) => setMonth(validMonth(e.target.value))}
            tabIndex={-1}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
          />
        </span>
        <button type="button" aria-label="Next month" title="Next month"
          onClick={() => setMonth(shiftMonth(month ?? todayMyt().slice(0, 7), month ? 1 : 0))}
          className="grid h-full w-10 place-items-center rounded-md text-ink-muted hover:bg-primary-soft hover:text-ink sm:w-7">
          <ChevronRight size={16} />
        </button>
        {/* Always there (owner, 8 Dec 2026: "add a X button to clear filter"); it does nothing while every month shows. */}
        <button type="button" onClick={() => setMonth(null)} disabled={!month} aria-label="Clear the month" title={month ? 'Clear the month: show every month' : 'No month picked'}
          className="grid h-full w-10 place-items-center rounded-md text-ink-muted hover:bg-primary-soft hover:text-ink sm:w-7 disabled:pointer-events-none disabled:opacity-40">
          <X size={14} />
        </button>
      </div>
      </div>
      <div className="flex flex-wrap gap-3">
        {/* Due soon, Due today, Overdue (finance, 11 Dec 2026). */}
        {(['soon', 'today', 'overdue'] as const).map((k) => (
          <DueTodayCard key={k} kind={k} on={today} soonDays={soonDays} loading={dueQ.isLoading} active={dueView === k}
            count={k === 'today' ? dueQ.data?.count : k === 'overdue' ? dueQ.data?.overdue : dueQ.data?.soon}
            onClick={() => setDue(dueView === k ? null : k)} />
        ))}
      </div>
      </div>

      {error && !isLoading && (
        <div className={styles.bannerWarn}>
          <strong>Failed to load payment vouchers.</strong>{' '}
          {userErrorText(error, 'This did not load. Try again.')}
        </div>
      )}

      {dueView ? (
        <div role="status" data-testid="pv-due-banner" className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface px-3.5 py-2 text-[13px]">
          <span>
            {isLoading ? 'Finding the payments…' : dueView === 'today'
              ? `${total} ${total === 1 ? 'payment' : 'payments'} still to pay, due today (${fmtDateOrDash(today)}).`
              : dueView === 'overdue'
                ? `${total} ${total === 1 ? 'payment' : 'payments'} still to pay, overdue (Wanted by before ${fmtDateOrDash(today)}).`
                : `${total} ${total === 1 ? 'payment' : 'payments'} still to pay, due in the next ${soonDays} days (after today).`}
          </span>
          <Button variant="secondary" size="sm" onClick={() => setDue(null)}>Show all vouchers</Button>
        </div>
      ) : (
        <>
          <TabStrip<'payments' | 'utilities'>
            value={group}
            onChange={setGroup}
            options={[
              { value: 'payments', label: 'Payments', count: data?.groupCounts?.payments },
              { value: 'utilities', label: 'Utility bills', count: data?.groupCounts?.utilities },
            ]}
          />
          {/* The SO strip's own FilterPills slab (owner 2026-07-26). */}
          <FilterPills
            options={STATUS_CHIPS.map((s) => ({ value: s as string, label: CHIP_LABELS[s] ?? humaniseStatusKey(s) }))}
            value={statusChip}
            onChange={(v) => setStatusChip(v)}
          />
        </>
      )}

      {/* The batch bar — appears once something eligible is ticked. Each
          button says how many of the ticked rows ITS yes applies to. */}
      {selected.size > 0 && (
        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', padding: '6px 10px', border: '1px solid var(--c-secondary-a, #2F5D4F)', borderRadius: 8, background: 'rgba(47,93,79,0.08)', fontSize: 'var(--fs-13)' }}>
          <span>{selected.size} ticked</span>
          {prepareTargets.length > 0 && (
            <Button variant="secondary" size="sm" onClick={() => void runBatch('prepare')} disabled={batchRunning}>
              Prepare {prepareTargets.length}
            </Button>
          )}
          {checkTargets.length > 0 && (
            <Button variant="secondary" size="sm" onClick={() => void runBatch('check')} disabled={batchRunning}>
              Check {checkTargets.length}
            </Button>
          )}
          {approveTargets.length > 0 && (
            <Button variant="primary" size="sm" onClick={() => void runBatch('approve')} disabled={batchRunning}>
              Approve & post {approveTargets.length}
            </Button>
          )}
          {/* Print rides the SAME ticks (owner 2026-09-03): the ticked
              vouchers, list order, one PDF — with each voucher's files
              interleaved, or vouchers only (owner 2026-09-04: 批量那边也要
              有这个选). */}
          <Button variant="secondary" size="sm" onClick={() => void printSelected('print')} disabled={printing || batchRunning}>
            {printing ? 'Preparing…' : `Print ${selected.size}${batchWithFiles ? ' + files' : ''}`}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void printSelected('save')} disabled={printing || batchRunning}>
            Save PDF
          </Button>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
            <input type="checkbox" checked={batchWithFiles}
              aria-label="Include each voucher's attached files"
              onChange={(e) => setBatchWithFiles(e.target.checked)}
              style={{ width: 14, height: 14, accentColor: 'var(--c-orange)' }} />
            with files
          </label>
          {batchRunning && <span style={{ color: 'var(--fg-muted)' }}>stamping…</span>}
          <span style={{ flex: 1 }} />
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} disabled={batchRunning}>
            Clear
          </Button>
        </div>
      )}

      <DataGridCompat<PaymentVoucherRow>
        rows={searchTransition.resultsAreStale ? [] : rows}
        columns={columns}
        mobileCard={{ primary: 'payee_name', sub: 'pv_number', state: 'status', cells: ['total_sen', 'voucher_date', 'notes', 'pay_bank'] }}
        storageKey={PV_LIST_STORAGE_KEY}
        exportName="Payment Vouchers"
        rowKey={(r) => r.id}
        selectable={{
          selectedKeys: selected,
          onToggle: (k) => setSelected((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; }),
          onToggleAll: (keys, allSel) => setSelected((p) => {
            const n = new Set(p);
            if (allSel) { for (const k of keys) n.delete(k); } else { for (const k of keys) n.add(k); }
            return n;
          }),
          /* EVERY row ticks now — a tick means "include in the batch", and
             printing (owner 2026-09-03) applies to any voucher. The approval
             buttons still count only the rows THEIR yes applies to
             (prepareTargets/checkTargets/approveTargets filter per door), so
             the old isDisabled gate protected nothing the buttons don't. */
          /* And the tick lives in the CHECKBOX alone (owner: 我一点就直接
             tick 了…做成一定要点那个tick 的格子) — a row click highlights,
             a double-click opens, right-click menus; nothing else ticks. */
          checkboxOnly: true,
        }}
        hideSearch
        serverSort
        onSortChange={handleSortChange}
        onColFiltersChange={onColFiltersChange}
        exportLines={{
          fetchRows: () => fetchPaymentVouchersForExport(listFilters),
          linesOf: () => [],
          sheetName: 'Payment Vouchers',
          onError: (error) => void notify({ title: 'Export failed', body: userErrorText(error, 'Try again.'), tone: 'error' }),
        }}
        groupBanner={false}
        onRowDoubleClick={(r) => navigate(`/scm/payment-vouchers/${r.id}`)}
        getRowClassName={(r) => cancelledRowClass(r.status)}
        rowStyle={(r) => r.status === 'CANCELLED'
          ? { opacity: 0.6, filter: 'grayscale(0.4)' }
          : advanceOpenSen(r) > 0 ? { color: ADVANCE_BLUE } : undefined}
        contextMenu={(r) => {
          // DRAFT is editable; a POSTED / CANCELLED voucher is read-only. Cancel
          // is hidden once cancelled. View always available.
          const menu: Array<{ label?: string; onClick?: () => void; danger?: boolean; divider?: true }> = [
            { label: 'View', onClick: () => navigate(`/scm/payment-vouchers/${r.id}`) },
          ];
          /* A voucher Paid made on the Unit report is cancelled and paid again, never edited or copied. */
          if (r.status === 'DRAFT' && !r.owner_month) {
            menu.push({ label: 'Edit', onClick: () => navigate(`/scm/payment-vouchers/${r.id}?edit=1`) });
          }
          /* Copy as new (the owner, 2026-09-03: 我 right click 就能直接 copy) —
             any status, cancelled included: the CONTENT is the template, the
             identity is fresh. An AP Payment copies to an AP Payment. */
          if (!r.owner_month) menu.push({
            label: 'Copy as new',
            onClick: () => navigate(`/scm/payment-vouchers/new?copyFrom=${r.id}${(r as Record<string, unknown>).purpose === 'SUPPLIER_PAYMENT' ? '&type=ap' : (r as Record<string, unknown>).purpose === 'CUSTOMER_REFUND' ? '&type=refund' : ''}`),
          });
          /* Print (owner 2026-09-03: print pv include ocr 的文件一起) — the
             established list→print route: land on the detail with ?print=1
             and its preview opens itself; the PDF carries the voucher page
             plus every stored file after it. */
          menu.push({ label: 'Print', onClick: () => navigate(`/scm/payment-vouchers/${r.id}?print=1`) });
          if (r.status !== 'CANCELLED' && canCancel) {
            menu.push({ divider: true as const });
            menu.push({ label: 'Cancel', danger: true, onClick: () => doCancelPv(r) });
          }
          return menu;
        }}
        isLoading={isLoading || searchTransition.isSearching}
        emptyMessage="No payment vouchers yet — create one with “New Payment Voucher”."
      />
      {/* The pager on the left; what is ticked, and its total, on the right of the same row. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3, 12px)', flexWrap: 'wrap' }}>
      {!searchTransition.resultsAreStale && (
        <ListPager
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPageParam}
          onPageSizeChange={(size) => { setPageSize(size); setPageParam(0); }}
          /* Every voucher on one page (finance, 8 Dec 2026), up to the route's 1000. */
          allSize={1000}
        />
      )}
      <span style={{ flex: 1 }} />
      {/* A foreign-currency voucher counts at its MYR equivalent (myrSen). The pager carries a 16px top margin: match it. */}
      {tickedRows.length > 0 && <div style={{ marginTop: 16 }}><TickedTotalBar rows={tickedRows} /></div>}
      </div>
    </div>
  );
};
