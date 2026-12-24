import { useEffect, useMemo, useState } from 'react';
import { canViewScmCosting } from "../../auth/salesAccess";
import { brandingLabel } from '../../vendor/shared/so-branding-label';
import { getBrandingCompanyCode } from '../../lib/branding';
import type { JSX } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, X, Search } from 'lucide-react';
import { Button } from '@2990s/design-system';
import { DataGridCompat, type GridColumn } from '../../components/DataGridCompat';
import { ListingPickerDialog, type ListingChoice } from '../../vendor/scm/components/ListingPickerDialog';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { formatPhone } from '@2990s/shared/phone';
import { buildVariantSummary, fmtDateOrDash, fmtQty, fmtSen } from '@2990s/shared';
import {
  useConsignmentOrdersPaged, useUpdateConsignmentOrderStatus,
  useConsignmentOrderDetail,
} from '../../vendor/scm/lib/consignment-order-queries';
import { SearchProgress } from '../../components/SearchProgress';
import {
  StockRemarkPill, stockRemarkSortFn, stockRemarkSearchValue, stockRemarkExportValue,
} from '../../components/StockRemarkPill';
import { ListPager } from '../../components/ListPager';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useDebouncedSearchTerm, useSearchResultTransition } from '../../hooks/useServerSearch';
import { useStaff } from '../../vendor/scm/lib/admin-queries';
import { generateSalesOrderPdf } from '../../vendor/scm/lib/sales-order-pdf';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { BrandingPill, badgeFor } from '../../vendor/scm/lib/category-badges';
import { soStatusDisplay, type DeliveryState, type SoLifecycle } from '../../vendor/scm/lib/so-status';
import { useAuth } from '../../auth/AuthContext';
import styles from './MfgSalesOrdersList.module.css';
import { PageHeader } from '../../components/Layout';
import { StatCard } from '../../components/StatCard';
import soDetailStyles from './SalesOrderDetail.module.css';
import { retryUnlessClientError } from '../../lib/retryPolicy';
import { transferToColumnLabel } from "../../lib/convertScope";
import { cancelledDocNoClass, cancelledRowClass } from '../../lib/scm';
import { customerRefOf } from '../../lib/customer-ref';

type SoPaymentRow = {
  id: string;
  so_doc_no: string;
  paid_at: string | null;
  method: string | null;
  approval_code: string | null;
  amount_sen: number | null;
};
const useSoPaymentsForDrilldown = (docNo: string | null) => useQuery({
  queryKey: ['mfg-sales-order-payments', docNo],
  queryFn: () => authedFetch<{ payments: SoPaymentRow[] }>(`/consignment-orders/${docNo}/payments`),
  enabled: Boolean(docNo),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

type SoRow = {
  doc_no: string;
  so_date: string;
  branding: string | null;
  debtor_code: string | null;
  debtor_name: string;
  agent: string | null;
  sales_location: string | null;
  ref: string | null;
  salesperson_id: string | null;
  customer_so_no: string | null;
  po_doc_no: string | null;
  phone: string | null;
  email: string | null;
  customer_type: string | null;
  building_type: string | null;
  venue: string | null;
  address1: string | null;
  address2: string | null;
  customer_state: string | null;
  customer_country: string | null;
  city: string | null;
  postcode: string | null;
  customer_delivery_date: string | null;
  processing_date: string | null;
  target_date: string | null;
  payment_method: string | null;
  installment_months: number | null;
  merchant_provider: string | null;
  payment_methods_summary?: string;
  note: string | null;
  local_total_sen: number;
  balance_sen: number;
  balance_sen_live?: number | null;
  paid_total_sen?: number | null;
  paid_sen: number;
  /* FINANCE-gated (in CO_FINANCE_KEYS server-side, mirroring the SO list where
     #574 ruled Deposit a finance column) — OMITTED for a non-finance caller,
     hence optional. Only the canFinance-gated Deposit column reads it. */
  deposit_sen?: number | null;
  status: string;
  currency: string;
  /* Task #114 — Per-category REVENUE + COST + overall cost/margin from the
     SO header. All four cost columns added in migration 0079; pre-existing
     rows backfill on next item mutation (recomputeTotals). Optional on the
     row type so the list still renders if the API hasn't been redeployed —
     AND because the server now strips them for a non-finance caller
     (CO_FINANCE_KEYS / canViewScmFinance). */
  mattress_sofa_sen?: number;
  bedframe_sen?: number;
  accessories_sen?: number;
  others_sen?: number;
  mattress_sofa_cost_sen?: number;
  bedframe_cost_sen?: number;
  accessories_cost_sen?: number;
  others_cost_sen?: number;
  total_cost_sen?: number;
  total_margin_sen?: number;
  margin_pct_basis?: number;
  ready_categories?: string[];
  is_fully_ready?: boolean;
  stock_remark?: string;
  is_main_ready?: boolean;
  item_categories?: string[];
  first_item_category?: string;
  first_item_branding?: string | null;
  has_children?: boolean;
  has_undelivered?: boolean;
  delivery_state?: DeliveryState;
  lifecycle_state?: SoLifecycle;
  current_doc_no?: string | null;
};

const liveBalance = (r: SoRow): number => {
  if (typeof r.balance_sen_live === 'number') return r.balance_sen_live;
  if (typeof r.balance_sen === 'number') return r.balance_sen;
  return r.local_total_sen - (r.paid_sen ?? 0);
};

const deriveBranding = (r: SoRow): string =>
  brandingLabel(r.first_item_category, r.first_item_branding, getBrandingCompanyCode());

const STATUS_CLASS: Record<string, string> = {
  CONFIRMED:      soDetailStyles.statusConfirmed ?? '',
  IN_PRODUCTION:  soDetailStyles.statusInProd ?? '',
  READY_TO_SHIP:  soDetailStyles.statusReady ?? '',
  SHIPPED:        soDetailStyles.statusShipped ?? '',
  DELIVERED:      soDetailStyles.statusDelivered ?? '',
  INVOICED:       soDetailStyles.statusInvoiced ?? '',
  CLOSED:         soDetailStyles.statusClosed ?? '',
  CANCELLED:      soDetailStyles.statusCancelled ?? '',
  RETURNED:       soDetailStyles.statusReturned ?? '',
};

const STATUS_LABEL: Record<string, string> = {
  CONFIRMED:     'Confirmed',
  IN_PRODUCTION: 'Proceed',
  READY_TO_SHIP: 'Stock Ready',
  SHIPPED:       'Arranged',
  DELIVERED:     'Delivered',
  INVOICED:      'Invoiced',
  CLOSED:        'Closed',
  ON_HOLD:       'On Hold',
  CANCELLED:     'Cancelled',
};

const StatusPill = ({ status, deliveryState, lifecycleState }: { status: string; deliveryState?: DeliveryState; lifecycleState?: SoLifecycle }) => {
  const eff = soStatusDisplay(status, deliveryState, lifecycleState);
  return (
    <span className={`${soDetailStyles.statusPill} ${STATUS_CLASS[eff.classKey] ?? ''}`}>
      {eff.label ?? STATUS_LABEL[status] ?? status.replace(/_/g, ' ')}
    </span>
  );
};

type SoItem = {
  id: string;
  item_code: string | null;
  item_group: string | null;
  description: string | null;
  variants: Record<string, unknown> | null;
  uom: string | null;
  qty: number | null;
  unit_price_sen: number | null;
  unit_cost_sen: number | null;
  line_cost_sen: number | null;
  line_margin_sen: number | null;
  total_sen: number | null;
  stock_status: string | null;
  cancelled: boolean | null;
  deliveries?: { doNumber: string; qty: number; status: string }[];
  delivered_qty?: number;
  remaining_qty?: number;
  coverage_po?: string | null;
  coverage_eta?: string | null;
  stock_state?: 'stock' | 'po' | 'shortage' | null;
};

const CategoryPill = ({ group }: { group: string | null | undefined }) => {
  const spec = badgeFor(group);
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center',
      padding: '1px 8px', borderRadius: 999,
      background: spec.bg, color: spec.fg,
      fontFamily: 'var(--font-button)', fontSize: 'var(--fs-10)',
      fontWeight: 700, letterSpacing: '0.06em',
      textTransform: 'uppercase', lineHeight: 1.4, whiteSpace: 'nowrap',
    }}>
      {spec.label}
    </span>
  );
};

const lineCostOf = (it: SoItem): number =>
  it.line_cost_sen != null
    ? Number(it.line_cost_sen)
    : Number(it.qty ?? 0) * Number(it.unit_cost_sen ?? 0);
const lineMarginOf = (it: SoItem): number =>
  it.line_margin_sen != null
    ? Number(it.line_margin_sen)
    : Number(it.total_sen ?? 0) - lineCostOf(it);
const stockLabelOf = (it: SoItem): string => {
  const delivered = Number(it.delivered_qty ?? 0);
  const remaining = Number(it.remaining_qty ?? it.qty ?? 0);
  if (delivered > 0 && remaining <= 0) return 'DELIVERED';
  const state = it.stock_state ?? (it.stock_status === 'READY' ? 'stock' : 'shortage');
  return state === 'stock' ? 'STOCK' : 'PENDING';
};

/* Drill-down columns — display-only DataGridColumn specs so the SO drill-down
   gets the SAME add/remove · drag-reorder · resize · right-click as the main
   list grids (it used to be a hand-built fixed <table> that couldn't). Shared
   layout key (`so-drilldown-grid.v1`) so the operator's column prefs persist
   across every SO they expand, not per-document. `paymentRefs` is order-level
   (identical on every row), threaded in from the component.

   The delivery column is labelled "Status" — Wei Siang 2026-05-31: "delivered
   就是 status 的意思", so the header reads "Status" while the cell shows which
   DO took how much + the live balance (which IS the delivery status).

   canFinance — the finance-viewer gate (auth/me = isFinanceViewer, the same
   signal the SO/DO/SI/DR surfaces use, #574/#589). The cost/margin columns are
   only DECLARED for a finance-viewer: off, not hidden — no column, no "—", no
   RM 0.00. The backend also omits the keys from the payload
   (canViewScmFinance), so rendering them for a non-finance user could only ever
   print zeros. */
const buildDrilldownColumns = (paymentRefs: string, canFinance: boolean): GridColumn<SoItem>[] => [
  {
    key: 'group', label: 'Group', width: 90, groupable: true,
    accessor: (it) => <CategoryPill group={it.item_group} />,
    searchValue: (it) => it.item_group ?? '',
    groupValue: (it) => it.item_group ?? '(none)',
    sortFn: (a, b) => (a.item_group ?? '').localeCompare(b.item_group ?? ''),
  },
  {
    key: 'item_code', label: 'Item Code', width: 130,
    accessor: (it) => <span style={{ fontWeight: 700, color: '#16695f' }}>{it.item_code ?? '—'}</span>,
    searchValue: (it) => it.item_code ?? '',
    sortFn: (a, b) => (a.item_code ?? '').localeCompare(b.item_code ?? ''),
  },
  {
    key: 'description', label: 'Description', width: 240, minWidth: 180,
    accessor: (it) => {
      const manual = (it.description ?? '').trim();
      if (manual) return <div>{manual}</div>;
      const summary = buildVariantSummary(it.item_group, it.variants);
      return summary ? <div>{summary}</div> : '—';
    },
    searchValue: (it) => `${it.description ?? ''} ${buildVariantSummary(it.item_group, it.variants)}`.trim(),
  },
  {
    key: 'description2', label: 'Description 2', width: 220, minWidth: 160,
    accessor: (it) => {
      const summary = buildVariantSummary(it.item_group, it.variants);
      return summary ? <div>{summary}</div> : <span style={{ color: 'var(--fg-muted)' }}>—</span>;
    },
    searchValue: (it) => buildVariantSummary(it.item_group, it.variants),
  },
  {
    key: 'uom', label: 'UOM', width: 70,
    accessor: (it) => it.uom || 'UNIT',
    searchValue: (it) => it.uom || 'UNIT',
  },
  {
    key: 'qty', label: 'Qty', width: 60, align: 'right',
    accessor: (it) => fmtQty(it.qty ?? 0),
    exportValue: (it) => Number(it.qty ?? 0),
    searchValue: (it) => String(it.qty ?? 0),
    sortFn: (a, b) => Number(a.qty ?? 0) - Number(b.qty ?? 0),
  },
  {
    key: 'delivered', label: transferToColumnLabel('do'), width: 130,
    accessor: (it) => {
      const hasDeliveries = it.deliveries && it.deliveries.length > 0;
      if (!hasDeliveries) return <span style={{ color: 'var(--fg-muted)' }}>—</span>;
      return (
        <div>
          {it.deliveries!.map((d, di) => (
            <div key={di} style={{ fontWeight: 600, color: '#16695f', whiteSpace: 'nowrap' }}>
              {d.doNumber} <span style={{ color: 'var(--fg-muted)', fontWeight: 400 }}>×{fmtQty(d.qty)}</span>
            </div>
          ))}
          {typeof it.remaining_qty === 'number' && (
            <div style={{
              fontSize: 'var(--fs-10)', marginTop: 1,
              color: it.remaining_qty > 0 ? 'var(--c-festive-b, #B8331F)' : 'var(--c-secondary-a, #2F5D4F)',
            }}>
              {it.remaining_qty > 0 ? `Balance ${fmtQty(it.remaining_qty)}` : 'Fully delivered'}
            </div>
          )}
        </div>
      );
    },
    searchValue: (it) => (it.deliveries ?? []).map((d) => d.doNumber).join(' '),
  },
  {
    key: 'unit_price', label: 'Unit Price', width: 100, align: 'right',
    accessor: (it) => fmtSen(Number(it.unit_price_sen ?? 0)),
    exportValue: (it) => Number(it.unit_price_sen ?? 0) / 100,
    exportFormat: 'rate',
    searchValue: (it) => String(it.unit_price_sen ?? 0),
    sortFn: (a, b) => Number(a.unit_price_sen ?? 0) - Number(b.unit_price_sen ?? 0),
  },
  {
    key: 'total', label: 'Total', width: 100, align: 'right',
    accessor: (it) => <span style={{ fontWeight: 700, color: '#16695f' }}>{fmtSen(Number(it.total_sen ?? 0))}</span>,
    exportValue: (it) => Number(it.total_sen ?? 0) / 100,
    exportFormat: 'money',
    searchValue: (it) => String(it.total_sen ?? 0),
    sortFn: (a, b) => Number(a.total_sen ?? 0) - Number(b.total_sen ?? 0),
  },
  ...(canFinance
    ? ([
        {
          key: 'unit_cost', label: 'Unit Cost', width: 100, align: 'right',
          accessor: (it) => fmtSen(Number(it.unit_cost_sen ?? 0)),
          exportValue: (it) => Number(it.unit_cost_sen ?? 0) / 100,
          exportFormat: 'rate',
          searchValue: (it) => String(it.unit_cost_sen ?? 0),
          sortFn: (a, b) => Number(a.unit_cost_sen ?? 0) - Number(b.unit_cost_sen ?? 0),
        },
        {
          key: 'line_cost', label: 'Line Cost', width: 100, align: 'right',
          accessor: (it) => fmtSen(lineCostOf(it)),
          exportValue: (it) => lineCostOf(it) / 100,
          exportFormat: 'money',
          searchValue: (it) => String(lineCostOf(it)),
          sortFn: (a, b) => lineCostOf(a) - lineCostOf(b),
        },
        {
          key: 'margin', label: 'Margin', width: 100, align: 'right',
          accessor: (it) => {
            const m = lineMarginOf(it);
            const c = m > 0 ? 'var(--c-secondary-a, #2F5D4F)' : m < 0 ? 'var(--c-festive-b, #B8331F)' : 'var(--fg-muted)';
            return <span style={{ color: c, fontWeight: 600 }}>{fmtSen(m)}</span>;
          },
          exportValue: (it) => lineMarginOf(it) / 100,
          exportFormat: 'money',
          searchValue: (it) => String(lineMarginOf(it)),
          sortFn: (a, b) => lineMarginOf(a) - lineMarginOf(b),
        },
      ] as GridColumn<SoItem>[])
    : []),
  {
    key: 'stock', label: 'Stock', width: 100, groupable: true,
    accessor: (it) => {
      const label = stockLabelOf(it);
      const green = label === 'STOCK' || label === 'DELIVERED';
      return (
        <span style={{
          fontFamily: 'var(--font-button)', fontSize: 'var(--fs-10)',
          fontWeight: 700, letterSpacing: 0.5, padding: '2px 8px', borderRadius: 999,
          color: green ? 'var(--c-secondary-a, #2F5D4F)' : 'var(--fg-muted)',
          background: green ? 'rgba(47,93,79,0.12)' : 'rgba(34,31,32,0.06)',
        }}>{label}</span>
      );
    },
    searchValue: (it) => stockLabelOf(it),
    groupValue: (it) => stockLabelOf(it),
  },
  {
    key: 'coverage', label: 'Incoming PO', width: 150,
    accessor: (it) => {
      if (!it.coverage_po) return <span style={{ color: 'var(--fg-muted)' }}>—</span>;
      return (
        <span style={{ fontSize: 'var(--fs-10)', fontWeight: 600, color: '#16695f', whiteSpace: 'nowrap' }}>
          {it.coverage_po}{it.coverage_eta ? ` · ETA ${fmtDateOrDash(it.coverage_eta)}` : ''}
        </span>
      );
    },
    searchValue: (it) => `${it.coverage_po ?? ''} ${it.coverage_eta ?? ''}`.trim(),
  },
  {
    key: 'payment', label: 'Payment', width: 160,
    accessor: () => <span style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-10)' }}>{paymentRefs || '—'}</span>,
    searchValue: () => paymentRefs,
  },
];

const ExpandedSoLines = ({ docNo, canFinance }: { docNo: string; canFinance: boolean }) => {
  const q = useConsignmentOrderDetail(docNo);
  const pq = useSoPaymentsForDrilldown(docNo);
  if (q.isLoading) {
    return (
      <div style={{ padding: '8px 12px', fontSize: 'var(--fs-11)', color: 'var(--fg-muted)' }}>
        Loading lines for {docNo}…
      </div>
    );
  }
  if (q.error) {
    return (
      <div style={{ padding: '8px 12px', fontSize: 'var(--fs-11)', color: 'var(--c-festive-b, #B8331F)' }}>
        Failed to load lines: {q.error instanceof Error ? q.error.message : String(q.error)}
      </div>
    );
  }
  const allItems = (q.data?.items ?? []) as SoItem[];
  const items = allItems.filter((it) => !it.cancelled);
  const soHeader = (q.data?.salesOrder ?? null) as { customer_so_no?: string | null; ref?: string | null } | null;
  const customerSoRef = customerRefOf(soHeader);
  const payments = (pq.data?.payments ?? []) as SoPaymentRow[];
  const paymentRefs = payments
    .map((p) => {
      const left = (p.approval_code ?? '').trim();
      if (!left && !customerSoRef) return '';
      return customerSoRef ? `(${left || '—'}/${customerSoRef})` : `(${left || '—'})`;
    })
    .filter(Boolean)
    .join('');

  if (items.length === 0) {
    return (
      <div style={{ padding: '8px 12px', fontSize: 'var(--fs-11)', color: 'var(--fg-muted)' }}>
        No line items.
      </div>
    );
  }

  let totalSen = 0;
  let costSen  = 0;
  for (const it of items) {
    totalSen += Number(it.total_sen ?? 0);
    costSen  += Number(it.line_cost_sen ?? 0);
  }
  const marginSen = totalSen - costSen;
  const marginColor = marginSen > 0
    ? 'var(--c-secondary-a, #2F5D4F)'
    : marginSen < 0 ? 'var(--c-festive-b, #B8331F)' : 'var(--fg-muted)';

  const columns = buildDrilldownColumns(paymentRefs, canFinance);

  return (
    <div style={{
      padding: 'var(--space-2) var(--space-3) var(--space-2) 40px',
      background: 'var(--c-cream)',
    }}>
      <DataGridCompat<SoItem>
        rows={items}
        columns={columns}
        storageKey="so-drilldown-grid.v1"
        rowKey={(it) => it.id}
        embedded
        groupBanner={false}
      />
      <div style={{
        display: 'flex', gap: 'var(--space-4)', justifyContent: 'flex-end',
        alignItems: 'baseline', padding: '8px 8px 2px',
        fontSize: 'var(--fs-11)', fontVariantNumeric: 'tabular-nums',
        color: 'var(--fg-muted)',
      }}>
        <span style={{
          fontFamily: 'var(--font-button)', fontSize: 'var(--fs-10)',
          letterSpacing: '0.06em', textTransform: 'uppercase',
        }}>Subtotal</span>
        <span>Total <strong style={{ color: '#16695f' }}>{fmtSen(totalSen)}</strong></span>
        {canFinance && <span>Line Cost <strong style={{ color: 'var(--c-ink)' }}>{fmtSen(costSen)}</strong></span>}
        {canFinance && <span>Margin <strong style={{ color: marginColor }}>{fmtSen(marginSen)}</strong></span>}
      </div>
    </div>
  );
};

export const ConsignmentOrders = () => {
  const navigate = useNavigate();
  const askConfirm = useConfirm();
  const notify = useNotify();
  /* Finance-viewer gate — same signal the SO/DO/SI/DR surfaces use
     (auth/me = isFinanceViewer, #574 / #589). Consignment never got this gate. */
  const { user } = useAuth();
  const canFinance = canViewScmCosting(user);
  const [searchParams, setSearchParams] = useSearchParams();
  const outstandingOnly = searchParams.get('outstanding') === '1';

  const [pageSize, setPageSize] = useLocalStorage<number>('scm:perpage:consignment-orders', 50);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const { requestTerm: debouncedSearch } = useDebouncedSearchTerm(search);

  useEffect(() => { setPage(0); }, [outstandingOnly, debouncedSearch]);

  const { data, isLoading, isFetching, isPlaceholderData, error } = useConsignmentOrdersPaged({
    page,
    pageSize: pageSize,
    q: debouncedSearch.trim() || undefined,
    outstanding: outstandingOnly || undefined,
  });
  const searchTransition = useSearchResultTransition({
    inputTerm: search,
    requestTerm: debouncedSearch,
    isFetching,
    isPlaceholderData,
    hasData: data !== undefined,
    hasError: Boolean(error),
  });
  const listLoading = isLoading || searchTransition.isSearching;

  const baseRows = useMemo<SoRow[]>(() => (data?.salesOrders ?? []) as SoRow[], [data]);
  const total = data?.total ?? 0;
  const [sel, setSel] = useState<Set<string>>(new Set());
  useEffect(() => { setSel(new Set()); }, [page, outstandingOnly, debouncedSearch]);

  const clearOutstanding = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('outstanding');
    setSearchParams(next, { replace: true });
  };

  const kpis = useMemo(() => {
    const agg = data?.aggregates;
    if (agg) return { revenue: agg.revenueSen, outstanding: agg.outstandingSen, paid: agg.paidSen };
    let revenue = 0, outstanding = 0, paid = 0;
    for (const r of baseRows) {
      revenue += r.local_total_sen ?? 0;
      paid    += r.paid_total_sen ?? r.paid_sen ?? 0;
      const bal = liveBalance(r);
      if (bal > 0) outstanding += bal;
    }
    return { revenue, outstanding, paid };
  }, [data?.aggregates, baseRows]);

  const [pickerOpen, setPickerOpen] = useState(false);
  const onPickListing = (choice: ListingChoice) => {
    const next = new URLSearchParams(searchParams);
    if (choice === 'listing') {
      next.delete('outstanding');
      setSearchParams(next, { replace: true });
    } else if (choice === 'outstanding-listing') {
      next.set('outstanding', '1');
      setSearchParams(next, { replace: true });
    } else if (choice === 'detail-listing') {
      navigate('/scm/reports/sales-order-detail-listing');
    } else if (choice === 'outstanding-detail-listing') {
      navigate('/scm/reports/sales-order-detail-listing?outstanding=1');
    }
  };

  const staffQ = useStaff();
  const staffById = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of (staffQ.data ?? [])) {
      if (s.id) m.set(s.id, s.name ?? s.staffCode ?? s.id);
    }
    return m;
  }, [staffQ.data]);
  const COLUMNS = useMemo(() => buildColumns(staffById, canFinance), [staffById, canFinance]);

  const updateStatus = useUpdateConsignmentOrderStatus();

  const onNew = () => navigate('/scm/consignment-orders/new');
  const openDetail = (row: SoRow, edit = false) =>
    navigate(`/scm/consignment-orders/${row.doc_no}${edit ? '?edit=1' : ''}`);

  const renderPdf = async (row: SoRow, action: 'save' | 'print' | 'preview') => {
    let json: { salesOrder: unknown; items: unknown[]; pwpCodes?: unknown[] };
    try {
      json = await authedFetch<{ salesOrder: unknown; items: unknown[]; pwpCodes?: unknown[] }>(
        `/consignment-orders/${row.doc_no}`,
      );
    } catch {
      notify({ title: `Failed to load SO ${row.doc_no}`, tone: 'error' }); return;
    }
    /* Payments used to be "best-effort" — a failed read left the array empty so
       the PDF "still renders". But this document LEAVES THE BUILDING: it is what
       the customer is handed. Printing it with an empty Payments table does not
       degrade gracefully, it states a FALSE FACT — that the customer has paid
       nothing and owes the full total. "The read failed" became "nothing was
       paid". Same class as the SO list PDF fixed on 2026-07-19.

       A failed payments read now stops the print and says so. Not printing is
       recoverable; handing a customer a wrong statement of what they owe is not. */
    let payments: unknown[] = [];
    try {
      const pj = await authedFetch<{ payments?: unknown[] }>(`/consignment-orders/${row.doc_no}/payments`);
      payments = pj.payments ?? [];
    } catch {
      notify({
        title: `Cannot print CO ${row.doc_no} — payments could not be loaded`,
        body: "We couldn't read the payments for this order. Printing now would show the customer an empty Payments table. Please refresh and try again.",
        tone: 'error',
      });
      return;
    }
    await generateSalesOrderPdf(
      json.salesOrder as never, json.items as never, payments as never, action,
      (json.pwpCodes ?? []) as never,
      { docTitle: 'CONSIGNMENT ORDER', docNoLabel: 'CO No', docNoun: 'consignment order' },
    );
  };

  const doDelete = async (row: SoRow) => {
    if (!(await askConfirm({
      title: `Cancel SO ${row.doc_no}?`,
      body: 'This sets status = CANCELLED (soft delete).',
      confirmLabel: 'Cancel order',
      danger: true,
    }))) return;
    updateStatus.mutate(
      { docNo: row.doc_no, status: 'CANCELLED' },
      {
        onError: (e) => notify({ title: 'Failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' }),
      },
    );
  };

  const convertToDo = (row: SoRow) => {
    if (!row.has_undelivered || ['CANCELLED', 'CLOSED', 'ON_HOLD'].includes(row.status)) {
      notify({
        title: 'Nothing to be converted',
        body: 'Every line on this Consignment Order is already on a note (or the order is closed / cancelled / on hold).',
      });
      return;
    }
    navigate(`/scm/consignment-notes/new?fromConsignmentOrder=${encodeURIComponent(row.doc_no)}`);
  };

  const copyToNewSo = (row: SoRow) => {
    navigate(`/scm/consignment-orders/new?copyFrom=${encodeURIComponent(row.doc_no)}`);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Supply Chain"
        title={`Consignment Orders${outstandingOnly ? ' · Outstanding only' : ''}`}
        actions={
          <div style={{ display: 'inline-flex', gap: 'var(--space-2)' }}>
            <Button variant="primary" size="sm" onClick={onNew}>
              <Plus size={14} strokeWidth={1.75} />
              <span>New Consignment Order</span>
            </Button>
          </div>
        }
      />

      {outstandingOnly && (
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)',
          padding: 'var(--space-1) var(--space-3)',
          background: 'var(--badge-filter-outstanding-bg, rgba(22, 105, 95, 0.10))',
          border: '1px solid var(--badge-filter-outstanding-line, var(--c-orange))',
          borderRadius: 'var(--radius-pill)',
          color: 'var(--badge-filter-outstanding-fg, #16695f)',
          fontFamily: 'var(--font-button)',
          fontSize: 'var(--fs-12)',
          fontWeight: 600,
          width: 'fit-content',
        }}>
          <span>Outstanding only · balance &gt; 0</span>
          <button type="button" onClick={clearOutstanding} aria-label="Clear outstanding filter"
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 18, height: 18, padding: 0, background: 'transparent', border: 'none',
              color: 'inherit', cursor: 'pointer', borderRadius: '50%' }}>
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>
      )}

      {error && !isLoading && (
        <div className={styles.bannerWarn}>
          <strong>Failed to load.</strong>{' '}
          {error instanceof Error ? error.message : 'Something went wrong.'}
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          pending={isLoading}
          label="Total Orders"
          value={fmtQty(total)}
          subtitle="All matching orders"
          rail="bg-primary"
          active
        />
        <StatCard
          pending={isLoading}
          label="Revenue"
          value={fmtSen(kpis.revenue)}
          subtitle="All matching orders"
          rail="bg-accent"
        />
        <StatCard
          pending={isLoading}
          label="Outstanding"
          value={fmtSen(kpis.outstanding)}
          subtitle="Balance due"
          tone={kpis.outstanding > 0 ? 'error' : 'default'}
          rail={kpis.outstanding > 0 ? 'bg-err' : 'bg-border-strong'}
        />
        <StatCard
          pending={isLoading}
          label="Paid"
          value={fmtSen(kpis.paid)}
          subtitle="Receipts to date"
          tone={kpis.paid > 0 ? 'success' : 'default'}
          rail="bg-synced"
        />
      </div>

      <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', width: 'fit-content' }}>
        <Search size={14} strokeWidth={1.75} style={{ position: 'absolute', left: 10, color: 'var(--fg-muted)' }} />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search CO no / customer…"
          style={{
            height: 32, padding: '0 12px 0 30px', width: 288,
            borderRadius: 6, border: '1px solid rgb(var(--eng-border))',
            background: 'var(--input-bg)', color: 'var(--c-ink)', fontSize: 12,
          }}
        />
        <SearchProgress active={searchTransition.isSearching} className="ml-2" />
      </div>

      <ListingPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onChoose={onPickListing}
        detailListingAvailable={true}
        initial={outstandingOnly ? 'outstanding-listing' : 'listing'}
      />

      <DataGridCompat<SoRow>
        rows={searchTransition.resultsAreStale ? [] : baseRows}
        columns={COLUMNS}
        storageKey={STORAGE_KEY}
        exportName="Consignment Orders"
        searchPlaceholder="Search doc no, customer, PO no, reference…"
        rowKey={(r) => r.doc_no}
        getRowClassName={(r) => cancelledRowClass(r.status)}
        selectable={{
          selectedKeys: sel,
          onToggle: (k) => setSel((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; }),
          onToggleAll: (keys, allSel) => setSel((p) => {
            const n = new Set(p);
            if (allSel) { for (const k of keys) n.delete(k); } else { for (const k of keys) n.add(k); }
            return n;
          }),
        }}
        hideSearch
        groupBanner={false}
        onRowDoubleClick={(r) => openDetail(r)}
        rowStyle={(r) => r.status === 'CANCELLED'
          ? { opacity: 0.55, filter: 'grayscale(0.6)' }
          : undefined}
        isLoading={listLoading}
        emptyMessage='No consignment orders yet — click "+ New Consignment Order" to start.'
        expandable={{
          renderExpansion: (row) => <ExpandedSoLines docNo={row.doc_no} canFinance={canFinance} />,
          rowExpansionKey: (row) => row.doc_no,
        }}
        contextMenu={(row) => {
          const status = row.status;
          const hasChildren = Boolean(row.has_children);
          const items: Array<{ label?: string; onClick?: () => void; danger?: boolean; divider?: true }> = [];
          if (!hasChildren) {
            items.push({ label: 'Edit', onClick: () => openDetail(row, true) });
          }
          items.push({ label: 'View',    onClick: () => openDetail(row) });
          items.push({ label: 'Preview', onClick: () => void renderPdf(row, 'preview') });
          items.push({ label: 'Print',   onClick: () => void renderPdf(row, 'print') });
          items.push({ divider: true as const });
          items.push({ label: 'Create Consignment Note', onClick: () => convertToDo(row) });
          items.push({ label: 'Copy to new Consignment Order', onClick: () => copyToNewSo(row) });
          items.push({ divider: true as const });
          if (!['CANCELLED', 'CLOSED'].includes(status) && !hasChildren) {
            items.push({ label: 'Cancel Order', danger: true, onClick: () => doDelete(row) });
          }
          if (status === 'CANCELLED') {
            items.push({
              label: 'Reopen SO',
              onClick: async () => {
                if (!(await askConfirm({
                  title: `Reopen ${row.doc_no} back to CONFIRMED so it can proceed again?`,
                  confirmLabel: 'Reopen',
                }))) return;
                updateStatus.mutate({ docNo: row.doc_no, status: 'CONFIRMED' });
              },
            });
          }
          if (status === 'CANCELLED') {
            items.push({
              label: 'Delete permanently',
              danger: true,
              onClick: async () => {
                if (!(await askConfirm({
                  title: `Permanently delete ${row.doc_no}?`,
                  body: 'This cannot be undone.',
                  confirmLabel: 'Delete',
                  danger: true,
                }))) return;
                notify({ title: 'Hard delete is not implemented yet', body: 'The SO will stay CANCELLED.', tone: 'error' });
              },
            });
          }
          return items;
        }}
      />

      {!searchTransition.resultsAreStale && <ListPager
        page={page}
        pageSize={pageSize}
        total={total}
        noun="consignment orders"
        onPageChange={setPage}
        onPageSizeChange={(n) => { setPageSize(n); setPage(0); }}
      />}
    </div>
  );
};

const STORAGE_KEY = 'pr-g.so-list.layout.v1';

const CO_FINANCE_COL_KEYS = new Set<string>([
  'mattress_sofa_sen', 'bedframe_sen', 'accessories_sen', 'others_sen',
  'mattress_sofa_cost_sen', 'bedframe_cost_sen', 'accessories_cost_sen', 'others_cost_sen',
  'total_cost_sen', 'total_margin_sen', 'margin_pct_basis', 'deposit_sen',
]);

const buildAllColumns = (
  staffById: Map<string, string>,
): GridColumn<SoRow>[] => [
  {
    key: 'doc_no', label: 'Doc. No.', width: 160, sortable: true, groupable: false,
    accessor: (r) => (
      <span style={{
        fontWeight: 700, color: '#16695f',
        fontVariantNumeric: 'tabular-nums',
      }} className={cancelledDocNoClass(r.status)}>{r.doc_no}</span>
    ),
    searchValue: (r) => `${r.doc_no} ${r.status ?? ''}`,
    filterValue: (r) => r.doc_no,
    filterType: 'numbering',
  },
  {
    key: 'current_doc_no', label: 'Current', width: 150, sortable: true, groupable: true,
    accessor: (r) => (
      <span style={{ fontWeight: 600, color: '#16695f', whiteSpace: 'nowrap' }}>
        {r.current_doc_no ?? r.doc_no}
      </span>
    ),
    searchValue: (r) => r.current_doc_no ?? r.doc_no ?? '',
    filterValue: (r) => r.current_doc_no ?? r.doc_no ?? '—',
  },
  {
    key: 'so_date', label: 'Date', width: 110, sortable: true,
    accessor: (r) => fmtDateOrDash(r.so_date),
    searchValue: (r) => `${r.so_date ?? ''} ${fmtDateOrDash(r.so_date)}`,
    filterValue: (r) => fmtDateOrDash(r.so_date),
    sortFn: (a, b) => (a.so_date ?? '').localeCompare(b.so_date ?? ''),
    filterType: 'date', dateValue: (r) => r.so_date,
  },
  {
    key: 'debtor_name', label: 'Customer', width: 220, sortable: true, groupable: true,
    accessor: (r) => r.debtor_name,
    searchValue: (r) => r.debtor_name,
  },
  {
    key: 'salesperson_id', label: 'Salesperson', width: 140, sortable: true, groupable: true,
    accessor: (r) => (r.salesperson_id ? staffById.get(r.salesperson_id) ?? '—' : '—'),
    searchValue: (r) => (r.salesperson_id ? staffById.get(r.salesperson_id) ?? '' : ''),
    groupValue: (r) => (r.salesperson_id ? staffById.get(r.salesperson_id) ?? '(none)' : '(none)'),
  },
  {
    key: 'sales_location', label: 'Location', width: 80, sortable: true, groupable: true,
    accessor: (r) => r.sales_location ?? '—',
    searchValue: (r) => r.sales_location ?? '',
    groupValue: (r) => r.sales_location ?? '(none)',
  },
  {
    key: 'customer_so_no', label: 'Ref No.', width: 130, sortable: true,
    accessor: (r) => r.customer_so_no ?? r.po_doc_no ?? r.ref ?? '—',
    searchValue: (r) => `${r.customer_so_no ?? ''} ${r.po_doc_no ?? ''} ${r.ref ?? ''}`,
    filterValue: (r) => r.customer_so_no ?? r.po_doc_no ?? r.ref ?? '—',
    sortFn: (a, b) =>
      (a.customer_so_no ?? a.po_doc_no ?? a.ref ?? '')
        .localeCompare(b.customer_so_no ?? b.po_doc_no ?? b.ref ?? ''),
  },
  {
    key: 'branding', label: 'Branding', width: 130, sortable: true, groupable: true,
    accessor: (r) => {
      const b = deriveBranding(r);
      return b ? <BrandingPill branding={b} /> : <span style={{ color: 'var(--fg-muted)' }}>—</span>;
    },
    searchValue: (r) => deriveBranding(r),
    exportValue: (r) => deriveBranding(r),
    groupValue: (r) => deriveBranding(r) || '(none)',
    sortFn: (a, b) => deriveBranding(a).localeCompare(deriveBranding(b)),
  },
  {
    key: 'venue', label: 'Venue', width: 180, sortable: true, groupable: true,
    accessor: (r) => r.venue ?? '—',
    searchValue: (r) => r.venue ?? '',
    groupValue: (r) => r.venue ?? '(none)',
  },
  {
    key: 'local_total_sen', label: 'Local Total', width: 120, sortable: true, align: 'right', groupable: false,
    accessor: (r) => (
      <span style={{
        fontWeight: 700, color: 'var(--c-ink)',
        fontVariantNumeric: 'tabular-nums',
      }}>{fmtSen(r.local_total_sen)}</span>
    ),
    searchValue: (r) => fmtSen(r.local_total_sen),
    exportValue: (r) => (r.local_total_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => a.local_total_sen - b.local_total_sen,
    filterType: 'number', numberValue: (r) => r.local_total_sen,
  },
  {
    key: 'stock_status', label: 'Stock Status', width: 220, sortable: true, groupable: false,
    accessor: (r) => <StockRemarkPill remark={r.stock_remark} />,
    searchValue: (r) => stockRemarkSearchValue(r.stock_remark),
    exportValue: (r) => stockRemarkExportValue(r.stock_remark),
    sortFn: (a, b) => stockRemarkSortFn(a.stock_remark, b.stock_remark),
  },
  {
    key: 'mattress_sofa_sen', label: 'Mattress/Sofa', width: 130, sortable: true, align: 'right', groupable: false,
    accessor: (r) => {
      const v = r.mattress_sofa_sen ?? 0;
      if (v === 0) return <span style={{ color: 'var(--fg-muted)' }}>—</span>;
      return <span style={{
        fontWeight: 600, color: badgeFor('sofa').fg,
        fontVariantNumeric: 'tabular-nums',
      }}>{fmtSen(v)}</span>;
    },
    searchValue: (r) => fmtSen(r.mattress_sofa_sen ?? 0),
    exportValue: (r) => (r.mattress_sofa_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.mattress_sofa_sen ?? 0) - (b.mattress_sofa_sen ?? 0),
  },
  {
    key: 'bedframe_sen', label: 'Bedframe', width: 120, sortable: true, align: 'right', groupable: false,
    accessor: (r) => {
      const v = r.bedframe_sen ?? 0;
      if (v === 0) return <span style={{ color: 'var(--fg-muted)' }}>—</span>;
      return <span style={{
        fontWeight: 600, color: badgeFor('bedframe').fg,
        fontVariantNumeric: 'tabular-nums',
      }}>{fmtSen(v)}</span>;
    },
    searchValue: (r) => fmtSen(r.bedframe_sen ?? 0),
    exportValue: (r) => (r.bedframe_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.bedframe_sen ?? 0) - (b.bedframe_sen ?? 0),
  },
  {
    key: 'accessories_sen', label: 'Accessories', width: 120, sortable: true, align: 'right', groupable: false,
    accessor: (r) => {
      const v = r.accessories_sen ?? 0;
      if (v === 0) return <span style={{ color: 'var(--fg-muted)' }}>—</span>;
      return <span style={{
        fontWeight: 600, color: badgeFor('accessory').fg,
        fontVariantNumeric: 'tabular-nums',
      }}>{fmtSen(v)}</span>;
    },
    searchValue: (r) => fmtSen(r.accessories_sen ?? 0),
    exportValue: (r) => (r.accessories_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.accessories_sen ?? 0) - (b.accessories_sen ?? 0),
  },
  {
    key: 'mattress_sofa_cost_sen', label: 'Mattress/Sofa Cost', width: 140, sortable: true, align: 'right', groupable: false,
    accessor: (r) => <span className={styles.money}>{fmtSen(r.mattress_sofa_cost_sen ?? 0)}</span>,
    searchValue: (r) => fmtSen(r.mattress_sofa_cost_sen ?? 0),
    exportValue: (r) => (r.mattress_sofa_cost_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.mattress_sofa_cost_sen ?? 0) - (b.mattress_sofa_cost_sen ?? 0),
  },
  {
    key: 'bedframe_cost_sen', label: 'Bedframe Cost', width: 130, sortable: true, align: 'right', groupable: false,
    accessor: (r) => <span className={styles.money}>{fmtSen(r.bedframe_cost_sen ?? 0)}</span>,
    searchValue: (r) => fmtSen(r.bedframe_cost_sen ?? 0),
    exportValue: (r) => (r.bedframe_cost_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.bedframe_cost_sen ?? 0) - (b.bedframe_cost_sen ?? 0),
  },
  {
    key: 'accessories_cost_sen', label: 'Accessories Cost', width: 140, sortable: true, align: 'right', groupable: false,
    accessor: (r) => <span className={styles.money}>{fmtSen(r.accessories_cost_sen ?? 0)}</span>,
    searchValue: (r) => fmtSen(r.accessories_cost_sen ?? 0),
    exportValue: (r) => (r.accessories_cost_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.accessories_cost_sen ?? 0) - (b.accessories_cost_sen ?? 0),
  },
  {
    key: 'phone', label: 'Phone', width: 130, sortable: true,
    accessor: (r) => formatPhone(r.phone) || '',
    searchValue: (r) => `${r.phone ?? ''} ${formatPhone(r.phone) ?? ''}`,
    filterValue: (r) => formatPhone(r.phone) || '—',
  },
  {
    key: 'address1', label: 'Address 1', width: 180, sortable: true,
    accessor: (r) => r.address1 ?? '',
    searchValue: (r) => r.address1 ?? '',
  },
  {
    key: 'po_doc_no', label: 'PO Doc No.', width: 130, sortable: true,
    accessor: (r) => r.po_doc_no ?? '',
    searchValue: (r) => r.po_doc_no ?? '',
  },
  {
    key: 'debtor_code', label: 'Customer Code', width: 120, sortable: true,
    defaultHidden: true,
    accessor: (r) => r.debtor_code ?? '',
    searchValue: (r) => r.debtor_code ?? '',
  },
  {
    key: 'email', label: 'Email', width: 180, sortable: true,
    defaultHidden: true,
    accessor: (r) => r.email ?? '',
    searchValue: (r) => r.email ?? '',
  },
  {
    key: 'customer_type', label: 'Customer Type', width: 120, sortable: true, groupable: true,
    defaultHidden: true,
    accessor: (r) => r.customer_type ?? '',
    searchValue: (r) => r.customer_type ?? '',
  },
  {
    key: 'building_type', label: 'Building Type', width: 120, sortable: true, groupable: true,
    defaultHidden: true,
    accessor: (r) => r.building_type ?? '',
    searchValue: (r) => r.building_type ?? '',
  },
  {
    key: 'address2', label: 'Address 2', width: 180, sortable: true,
    defaultHidden: true,
    accessor: (r) => r.address2 ?? '',
    searchValue: (r) => r.address2 ?? '',
  },
  {
    key: 'customer_state', label: 'State', width: 130, sortable: true, groupable: true,
    defaultHidden: true,
    accessor: (r) => r.customer_state ?? '',
    searchValue: (r) => r.customer_state ?? '',
  },
  {
    key: 'customer_country', label: 'Country', width: 110, sortable: true, groupable: true,
    defaultHidden: true,
    accessor: (r) => r.customer_country ?? '',
    searchValue: (r) => r.customer_country ?? '',
    groupValue: (r) => r.customer_country ?? '(none)',
  },
  {
    key: 'city', label: 'City', width: 130, sortable: true, groupable: true,
    defaultHidden: true,
    accessor: (r) => r.city ?? '',
    searchValue: (r) => r.city ?? '',
  },
  {
    key: 'postcode', label: 'Postcode', width: 100, sortable: true,
    defaultHidden: true,
    accessor: (r) => r.postcode ?? '',
    searchValue: (r) => r.postcode ?? '',
  },
  {
    key: 'processing_date', label: 'Processing Date', width: 130, sortable: true,
    defaultHidden: true,
    accessor: (r) => fmtDateOrDash(r.processing_date),
    searchValue: (r) => `${r.processing_date ?? ''} ${fmtDateOrDash(r.processing_date)}`,
    filterType: 'date', dateValue: (r) => r.processing_date,
  },
  {
    key: 'customer_delivery_date', label: 'Delivery Date', width: 130, sortable: true,
    defaultHidden: true,
    accessor: (r) => fmtDateOrDash(r.customer_delivery_date),
    searchValue: (r) => `${r.customer_delivery_date ?? ''} ${fmtDateOrDash(r.customer_delivery_date)}`,
    filterType: 'date', dateValue: (r) => r.customer_delivery_date,
  },
  {
    key: 'payment_method', label: 'Payment Method', width: 150, sortable: true, groupable: true,
    accessor: (r) => {
      if (r.payment_methods_summary) return r.payment_methods_summary;
      if (!r.payment_method) return '';
      const base = r.payment_method.toUpperCase();
      if (r.payment_method === 'merchant') {
        const parts = [r.merchant_provider, r.installment_months ? `${r.installment_months}m` : null]
          .filter(Boolean).join(' · ');
        return parts ? `${base} · ${parts}` : base;
      }
      return base;
    },
    searchValue: (r) => `${r.payment_methods_summary ?? ''} ${r.payment_method ?? ''} ${r.merchant_provider ?? ''}`,
    groupValue: (r) => r.payment_methods_summary || r.payment_method || '(none)',
  },
  {
    key: 'note', label: 'Note', width: 200, sortable: true,
    defaultHidden: true,
    accessor: (r) => r.note ?? '',
    searchValue: (r) => r.note ?? '',
  },
  {
    key: 'others_sen', label: 'Others', width: 110, sortable: true, align: 'right', groupable: false,
    defaultHidden: true,
    accessor: (r) => <span className={styles.money}>{fmtSen(r.others_sen ?? 0)}</span>,
    searchValue: (r) => fmtSen(r.others_sen ?? 0),
    exportValue: (r) => (r.others_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.others_sen ?? 0) - (b.others_sen ?? 0),
  },
  {
    key: 'others_cost_sen', label: 'Others Cost', width: 120, sortable: true, align: 'right', groupable: false,
    defaultHidden: true,
    accessor: (r) => <span className={styles.money}>{fmtSen(r.others_cost_sen ?? 0)}</span>,
    searchValue: (r) => fmtSen(r.others_cost_sen ?? 0),
    exportValue: (r) => (r.others_cost_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.others_cost_sen ?? 0) - (b.others_cost_sen ?? 0),
  },
  {
    key: 'total_cost_sen', label: 'Cost Total', width: 120, sortable: true, align: 'right', groupable: false,
    defaultHidden: true,
    accessor: (r) => <span className={styles.money}>{fmtSen(r.total_cost_sen ?? 0)}</span>,
    searchValue: (r) => fmtSen(r.total_cost_sen ?? 0),
    exportValue: (r) => (r.total_cost_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.total_cost_sen ?? 0) - (b.total_cost_sen ?? 0),
  },
  {
    key: 'total_margin_sen', label: 'Margin', width: 120, sortable: true, align: 'right', groupable: false,
    defaultHidden: true,
    accessor: (r) => {
      const m = r.total_margin_sen ?? 0;
      if ((r.local_total_sen ?? 0) <= 0) return <span style={{ color: 'var(--fg-muted)' }}>—</span>;
      const color = m > 0 ? 'var(--c-secondary-a, #2F5D4F)' : m < 0 ? 'var(--c-festive-b, #B8331F)' : 'var(--fg-muted)';
      return <span className={styles.money} style={{ color, fontWeight: 600 }}>{fmtSen(m)}</span>;
    },
    searchValue: (r) => fmtSen(r.total_margin_sen ?? 0),
    exportValue: (r) => (r.total_margin_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.total_margin_sen ?? 0) - (b.total_margin_sen ?? 0),
  },
  {
    key: 'margin_pct_basis', label: 'Margin %', width: 100, sortable: true, align: 'right', groupable: false,
    defaultHidden: true,
    accessor: (r) => {
      if ((r.local_total_sen ?? 0) <= 0) return <span style={{ color: 'var(--fg-muted)' }}>—</span>;
      const pct = (r.margin_pct_basis ?? 0) / 100;
      const color = pct >= 50 ? 'var(--c-secondary-a, #2F5D4F)'
        : pct >= 30 ? 'var(--c-festive-a, #C77F3E)'
        : pct > 0   ? '#16695f'
        : 'var(--c-festive-b, #B8331F)';
      return <span style={{
        color, fontWeight: 700, fontVariantNumeric: 'tabular-nums',
      }}>{pct.toFixed(1)}%</span>;
    },
    searchValue: (r) => `${((r.margin_pct_basis ?? 0) / 100).toFixed(1)}%`,
    exportValue: (r) => Number(((r.margin_pct_basis ?? 0) / 100).toFixed(1)),
    sortFn: (a, b) => (a.margin_pct_basis ?? 0) - (b.margin_pct_basis ?? 0),
  },
  {
    key: 'deposit_sen', label: 'Deposit', width: 110, sortable: true, align: 'right', groupable: false,
    defaultHidden: true,
    accessor: (r) => <span className={styles.money}>{fmtSen(r.deposit_sen ?? 0)}</span>,
    searchValue: (r) => fmtSen(r.deposit_sen ?? 0),
    exportValue: (r) => (r.deposit_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.deposit_sen ?? 0) - (b.deposit_sen ?? 0),
  },
  {
    key: 'paid_total_sen', label: 'Paid', width: 110, sortable: true, align: 'right', groupable: false,
    defaultHidden: true,
    accessor: (r) => <span className={styles.money}>{fmtSen(r.paid_total_sen ?? r.paid_sen ?? 0)}</span>,
    searchValue: (r) => fmtSen(r.paid_total_sen ?? r.paid_sen ?? 0),
    exportValue: (r) => (r.paid_total_sen ?? r.paid_sen ?? 0) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => (a.paid_total_sen ?? a.paid_sen ?? 0) - (b.paid_total_sen ?? b.paid_sen ?? 0),
  },
  {
    key: 'balance_sen', label: 'Balance', width: 110, sortable: true, align: 'right', groupable: false,
    defaultHidden: true,
    accessor: (r) => <span className={styles.money}>{fmtSen(liveBalance(r))}</span>,
    searchValue: (r) => fmtSen(liveBalance(r)),
    exportValue: (r) => liveBalance(r) / 100,
    exportFormat: 'money',
    sortFn: (a, b) => liveBalance(a) - liveBalance(b),
  },
  {
    key: 'status', label: 'Status', width: 130, sortable: true, groupable: true,
    defaultHidden: true,
    accessor: (r) => <StatusPill status={r.status} deliveryState={r.delivery_state} lifecycleState={r.lifecycle_state} />,
    searchValue: (r) => r.status,
    exportValue: (r) => {
      const eff = soStatusDisplay(r.status, r.delivery_state, r.lifecycle_state);
      return eff.label ?? STATUS_LABEL[r.status] ?? r.status.replace(/_/g, ' ');
    },
    groupValue: (r) => r.status,
    sortFn: (a, b) => (a.status ?? '').localeCompare(b.status ?? ''),
  },
];

const buildColumns = (
  staffById: Map<string, string>,
  canFinance: boolean,
): GridColumn<SoRow>[] =>
  buildAllColumns(staffById).filter((col) => canFinance || !CO_FINANCE_COL_KEYS.has(col.key));
