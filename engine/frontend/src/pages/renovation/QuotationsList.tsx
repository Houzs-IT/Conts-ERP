// Renovation quotations: every quotation (newest first) with its current
// revision, customer, building / unit, total and status; filter by status or
// search; "New Quotation" opens the New Sales Order page saving as a quotation.
// ?newFor=<projectId> opens it for that project (the project page's "Create quotation").

import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Edit3, ExternalLink, FileText, LayoutGrid, Plus, Table as TableIcon, Wrench, X } from 'lucide-react';
import { PageHeader } from '../../components/Layout';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { brandingToneForLabel } from '../../lib/brandingTone';
import { DataTable } from '../../components/DataTable';
import type { Column } from '../../components/dataTableTypes';
import { FilterPills } from '../../components/FilterPills';
import { StatCard } from '../../components/StatCard';
import { ResizableDetailDrawer } from '../../components/ResizableDetailDrawer';
import { useAuth } from '../../auth/AuthContext';
import { refusalOf, renoSend, useQuotation, useQuotations, useRenoMutation, type QuotationListRow } from '../../lib/renovation/api';
import { useToast } from '../../hooks/useToast';
import { usePrompt } from '../../vendor/scm/components/PromptDialog';
import { serviceConfirm } from '../../vendor/scm/lib/dialog-service';
import { quotationRowMenu } from '../scm/row-menus';
import { fmtDate, rm, StatusPill } from './shared';
import { quotationLines } from '../scm/renovationQuotationForm';
import { lineDiscountNote, quotationTotals } from './DocParts';
import { cancelledNotice, cancelPrompt, isCancellable, isRejectable, isRestorable, rejectedNotice, rejectPrompt, restoreConfirm } from './renovationQuotationCancel';
import { cn } from '../../lib/utils';

const FILTERS = [
  { value: '', label: 'All' }, { value: 'DRAFT', label: 'Draft' }, { value: 'SENT', label: 'Sent' },
  { value: 'ACCEPTED', label: 'Accepted' }, { value: 'REJECTED', label: 'Rejected' }, { value: 'EXPIRED', label: 'Expired' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

/* The same columns, names and order as the Sales Orders list (owner, 5 Nov 2026: "它就是 sales order 来的"). */
/* Table or Cards, as on the sales order list (owner, 6 Nov 2026); remembered per browser. */
type ListView = 'table' | 'cards';
const VIEW_KEY = 'renovation-quotations-view';
const readView = (): ListView => {
  try { return localStorage.getItem(VIEW_KEY) === 'cards' ? 'cards' : 'table'; } catch { return 'table'; }
};

/** A row's lines under it, as on the sales order list. */
function QuotationLinesExpansion({ id }: { id: string }) {
  const q = useQuotation(id);
  if (!q.data) return <div className="px-4 py-3 text-[12px] text-ink-muted">{q.error ? refusalOf(q.error).message : 'Loading lines…'}</div>;
  const { rows, rooms } = quotationLines(q.data.revision.sections);
  const grid = 'grid grid-cols-[160px_1fr_60px_110px_110px] items-center gap-3 px-4';
  return (
    <div className="rounded-md border border-border-subtle bg-surface">
      <div className={cn(grid, 'border-b border-border-subtle py-2 font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted')}>
        <span>Room</span><span>Item</span><span className="text-right">Qty</span><span className="text-right">Unit price</span><span className="text-right">Amount</span>
      </div>
      {rows.map((l) => (
        <div key={l.id} className={cn(grid, 'border-b border-border-subtle py-2 text-[12.5px] last:border-b-0')}>
          <span className="truncate text-ink-secondary">{rooms.byItem[l.id]}</span>
          <span className="min-w-0 truncate font-semibold text-ink">{l.description || l.item_code || '—'}</span>
          <span className="text-right font-money text-ink-secondary">{l.qty}</span>
          <span className="text-right font-money text-ink-secondary">{rm(l.unit_price_sen)}</span>
          <span className="text-right font-money font-semibold text-ink">{rm(l.total_sen)}</span>
        </div>
      ))}
    </div>
  );
}

function ViewToggle({ value, onChange }: { value: ListView; onChange: (v: ListView) => void }) {
  const btn = (which: ListView, label: string, Icon: typeof TableIcon) => (
    <button type="button" onClick={() => onChange(which)} aria-pressed={value === which}
      className={cn('inline-flex items-center gap-1.5 rounded px-3 py-1.5 max-sm:min-h-11 text-[11px] font-semibold uppercase tracking-wider transition-colors',
        value === which ? 'bg-primary text-white shadow-sm' : 'text-ink-secondary hover:bg-primary-soft hover:text-primary')}>
      <Icon size={13} />{label}
    </button>
  );
  return <div className="inline-flex items-center gap-0.5 rounded-md border border-border bg-surface p-1 shadow-stone">{btn('table', 'Table', TableIcon)}{btn('cards', 'Cards', LayoutGrid)}</div>;
}

function QuotationCards({ rows, onOpen }: { rows: QuotationListRow[]; onOpen: (r: QuotationListRow) => void }) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
      {rows.map((r) => (
        <button key={r.id} type="button" onClick={() => onOpen(r)}
          className="group relative overflow-hidden rounded-lg border border-border bg-surface px-4 py-4 text-left shadow-stone transition-all duration-200 hover:-translate-y-px hover:border-primary/40 hover:shadow-slab focus:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30">
          <div className="flex items-center justify-between gap-2">
            <span className="font-docno text-[12.5px] font-semibold text-ink">{r.docNo}</span>
            <StatusPill status={r.status} />
          </div>
          <div className="mt-2 truncate text-[15px] font-semibold text-ink">{r.customerName || '—'}</div>
          <div className="mt-1 flex items-center gap-2">
            {r.brandName && <Badge tone={brandingToneForLabel(r.brandName)} variant="soft" size="xs">{r.brandName}</Badge>}
            <span className="text-[11.5px] text-ink-muted">{fmtDate(r.docDate)}</span>
          </div>
          <div className="mt-3.5 flex items-end justify-between border-t border-border-subtle pt-3">
            <div className="min-w-0">
              <div className="font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted">Project</div>
              <div className="mt-0.5 truncate font-mono text-[12px] font-semibold text-ink-secondary">{r.projectCode || '—'}</div>
            </div>
            <span className="font-money text-[15px] font-bold text-ink">{rm(r.totalSen)}</span>
          </div>
        </button>
      ))}
    </div>
  );
}

const COLUMNS: Column<QuotationListRow>[] = [
  { key: 'docNo', label: 'Doc. No.', alwaysVisible: true, getValue: (r) => r.docNo, disableFilter: true,
    render: (r) => <span className="font-mono font-semibold text-primary">{r.docNo}</span> },
  { key: 'date', label: 'Date', width: '136px', getValue: (r) => r.docDate, filterType: 'date', dateValue: (r) => r.docDate, filterLabel: fmtDate,
    render: (r) => <span className="inline-block min-w-[92px] whitespace-nowrap text-ink-secondary">{fmtDate(r.docDate)}</span> },
  { key: 'customer', label: 'Customer', getValue: (quotation) => quotation.customerName || '',
    render: (quotation) => <span className="font-semibold">{quotation.customerName || '-'}</span> },
  { key: 'branding', label: 'Brand', width: '150px', getValue: (r) => r.brandName ?? '',
    render: (r) => (r.brandName ? <Badge tone={brandingToneForLabel(r.brandName)} variant="soft" size="xs">{r.brandName.toUpperCase()}</Badge> : <span className="text-ink-muted">—</span>) },
  { key: 'projectCode', label: 'Project ID', getValue: (r) => r.projectCode ?? '', render: (r) => <span className="font-mono text-[12px] text-ink-secondary">{r.projectCode ?? '—'}</span> },
  { key: 'project', label: 'Project Name', getValue: (r) => r.projectName ?? (r.projectId ? `#${r.projectId}` : ''),
    render: (r) => <span className="text-ink-secondary">{r.projectName ?? (r.projectId ? `#${r.projectId}` : '—')}</span> },
  { key: 'unit', label: 'Building / unit', getValue: (r) => [r.building, r.unitNo].filter(Boolean).join(' '),
    render: (r) => <span className="text-ink-secondary">{[r.building, r.unitNo].filter(Boolean).join(' ') || '—'}</span> },
  { key: 'total', label: 'Total', align: 'right', getValue: (r) => r.totalSen,
    exportValue: (r) => r.totalSen / 100, disableFilter: true,
    total: (rows) => rm(rows.reduce((s, r) => s + r.totalSen, 0)),
    render: (r) => <span className="font-semibold tabular-nums">{rm(r.totalSen)}</span> },
  { key: 'status', label: 'Status', getValue: (r) => r.status, filterLabel: (v) => FILTERS.find((f) => f.value === v)?.label ?? v,
    render: (r) => (
      <span className="inline-flex items-center gap-2">
        <StatusPill status={r.status} />
        {r.convertedSoDocNo && <Link to={`/scm/renovation/contracts/${encodeURIComponent(r.convertedSoDocNo)}`} onClick={(e) => e.stopPropagation()} className="text-[12px] text-primary">{r.convertedSoDocNo}</Link>}
      </span>
    ) },
];

const label = 'font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted';

function Meta({ k, v }: { k: string; v: ReactNode }) {
  return <div><dt className={label}>{k}</dt><dd className="mt-0.5 text-[13px] font-semibold text-ink">{v || '—'}</dd></div>;
}

function Heading({ children }: { children: ReactNode }) {
  return <div className="mb-2.5 mt-6 font-mono text-[10px] font-semibold uppercase tracking-brand text-ink-muted">{children}</div>;
}

// Quick view from the list, the same shape as the sales order list's drawer; the editor stays the full page.
export function QuotationDrawer({ row, onClose }: { row: QuotationListRow | null; onClose: () => void }) {
  const navigate = useNavigate();
  const view = useQuotation(row?.id);
  const rev = view.data?.revision;
  const h = rev?.header;
  /* The figures every quotation screen shows and the PDF prints (DocParts quotationTotals). */
  const t = rev ? quotationTotals(rev.sections, rev.header.docDiscountSen) : null;
  const note = t ? lineDiscountNote(t.lineDiscountSen) : null;
  const openFull = () => row && navigate(`/scm/renovation/quotations/${row.id}`);
  return (
    <ResizableDetailDrawer open={!!row} onClose={onClose} ariaLabel={row ? `Quotation ${row.docNo}` : 'Quotation details'}>
      {row && (
        <>
          <div className="flex h-[60px] shrink-0 items-center gap-3 bg-sidebar px-5 text-sidebar-ink">
            <button type="button" onClick={onClose} className="text-sidebar-ink-muted hover:text-sidebar-ink" aria-label="Close details"><X size={18} /></button>
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-[14px] font-bold tracking-wide">{row.docNo}</div>
              <div className="mt-0.5 text-[11px] text-sidebar-ink-muted">Quotation</div>
            </div>
            <button type="button" onClick={openFull}
              className="inline-flex items-center gap-1.5 rounded-md border border-accent-bright/40 px-2.5 py-1.5 text-[11.5px] font-semibold text-accent-bright hover:bg-accent-bright/10">
              Open full page <ExternalLink size={12} />
            </button>
            <StatusPill status={row.status} />
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-5">
            <div className="text-[19px] font-bold text-ink">{row.customerName || '—'}</div>
            <div className="mt-1.5 text-[12.5px] text-ink-muted">Dated {fmtDate(row.docDate)} · revision {row.currentRev}</div>
            {view.data?.quotation.status === 'CANCELLED' && (
              <div className="mt-4 rounded-lg border border-border bg-surface-2 px-3 py-2 text-[13px] text-ink-secondary">{cancelledNotice(view.data.cancellation)}</div>
            )}
            {view.data?.quotation.status === 'REJECTED' && (
              <div className="mt-4 rounded-lg border border-border bg-surface-2 px-3 py-2 text-[13px] text-ink-secondary">{rejectedNotice(view.data.rejection)}</div>
            )}

            <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-border bg-surface-2 px-4 py-4">
              <Meta k="Project" v={row.projectName ?? (row.projectId ? `#${row.projectId}` : 'Not linked yet')} />
              <Meta k="Building / unit" v={[row.building, row.unitNo].filter(Boolean).join(' ')} />
              <Meta k="Prepared by" v={h?.preparedBy} />
              <Meta k="Valid until" v={h?.validUntil ? fmtDate(h.validUntil) : null} />
              <Meta k="Attention" v={h?.attention} />
              <Meta k="Sales order" v={row.convertedSoDocNo
                ? <Link to={`/scm/renovation/contracts/${encodeURIComponent(row.convertedSoDocNo)}`} className="text-primary">{row.convertedSoDocNo}</Link>
                : null} />
            </dl>

            <Heading>Customer &amp; site</Heading>
            <div className="overflow-hidden rounded-lg border border-border bg-surface">
              {([['Phone', h?.customerPhone], ['Email', h?.customerEmail], ['Site', h?.siteAddress]] as const).map(([k, v]) => (
                <div key={k} className="flex items-start gap-3 border-b border-border-subtle px-4 py-2.5 last:border-b-0">
                  <span className={cn(label, 'w-20 shrink-0')}>{k}</span>
                  <span className="flex-1 text-[13px] font-semibold leading-relaxed text-ink">{v || '—'}</span>
                </div>
              ))}
            </div>

            <Heading>Quotation lines</Heading>
            <div className="overflow-hidden rounded-lg border border-border">
              <div className={cn(label, 'grid grid-cols-[minmax(0,1fr)_40px_96px] gap-2 border-b border-border-subtle bg-surface-2 px-4 py-2')}>
                <span>Item</span><span className="text-right">Qty</span><span className="text-right">Amount</span>
              </div>
              {view.isLoading && <div className="px-4 py-8 text-center text-[12px] text-ink-muted">Loading lines…</div>}
              {view.error && <div className="px-4 py-8 text-center text-[12px] text-err">{refusalOf(view.error).message}</div>}
              {rev && rev.sections.every((s) => s.lines.length === 0) && <div className="px-4 py-8 text-center text-[12px] text-ink-muted">No lines</div>}
              {rev?.sections.filter((s) => s.lines.length > 0).map((s, si) => (
                <div key={s.id ?? si}>
                  {s.heading && <div className="border-b border-border-subtle bg-surface-2/60 px-4 py-1.5 text-[11.5px] font-bold text-ink">{s.heading}</div>}
                  {s.lines.filter((l) => l.kind === 'ITEM' || l.kind === 'CHILD').map((l, i) => (
                    <div key={l.id ?? i} className="grid grid-cols-[minmax(0,1fr)_40px_96px] items-start gap-2 border-b border-border-subtle px-4 py-2.5">
                      <div className={cn('min-w-0 text-[12.5px] leading-snug text-ink', l.kind === 'CHILD' && 'pl-3 text-ink-secondary')}>
                        {l.itemCode && <span className="font-medium">{l.itemCode} </span>}{l.description}
                      </div>
                      <span className="text-right font-money text-[12.5px] text-ink-secondary">{l.qty}</span>
                      <span className="text-right font-money text-[12.5px] font-semibold text-ink">{l.isFoc ? 'FOC' : rm(l.netSen)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>

            <div className="mt-4 space-y-1.5 rounded-lg border border-border bg-surface px-5 py-4 text-[12px]">
              {t && <>
                <div className="flex justify-between"><span className="text-ink-muted">Subtotal</span><span className="font-money font-semibold">{rm(t.subtotalSen)}</span></div>
                {note && <div className="-mt-1 text-[11.5px] text-ink-muted">{note}</div>}
                <div className="flex justify-between"><span className="text-ink-muted">Total discount</span><span className="font-money font-semibold">{rm(t.totalDiscountSen)}</span></div>
              </>}
              <div className="flex justify-between">
                <span className="text-[13px] font-semibold text-ink">Total</span>
                <span className="font-money text-[15px] font-bold text-ink">{rm(t?.totalSen ?? row.totalSen)}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-surface px-5 py-3">
            <Button variant="primary" icon={<Edit3 size={14} />} onClick={openFull}>{view.data?.editable ? 'Edit quotation' : 'View quotation'}</Button>
          </div>
        </>
      )}
    </ResizableDetailDrawer>
  );
}

const LIST_VIEW_KEY = 'renovation-quotations.list-view';
function savedListView(): { status: string; q: string } {
  try {
    const v = JSON.parse(sessionStorage.getItem(LIST_VIEW_KEY) ?? 'null') as { status?: unknown; q?: unknown } | null;
    return { status: typeof v?.status === 'string' ? v.status : '', q: typeof v?.q === 'string' ? v.q : '' };
  } catch {
    return { status: '', q: '' };
  }
}

const sumSen = (rows: QuotationListRow[]) => rows.reduce((s, r) => s + r.totalSen, 0);

export function QuotationsList() {
  const navigate = useNavigate();
  /* Kept for the session, so coming back from a quotation finds the list as it was left (staff, 24 Dec 2026). */
  const [status, setStatus] = useState(() => savedListView().status);
  const [q, setQ] = useState(() => savedListView().q);
  useEffect(() => {
    try { sessionStorage.setItem(LIST_VIEW_KEY, JSON.stringify({ status, q })); } catch { /* storage off: the list just starts fresh */ }
  }, [status, q]);
  const [params] = useSearchParams();
  const newFor = Number(params.get('newFor')) || null;
  useEffect(() => { if (newFor) navigate(`/scm/renovation/quotations/new?projectId=${newFor}`, { replace: true }); }, [newFor, navigate]);
  const [selected, setSelected] = useState<QuotationListRow | null>(null);
  // Every status is loaded at once so the cards and pill counts stay whole; the pills filter on screen.
  const list = useQuotations({ q: q || null });
  const { can } = useAuth();
  const canQuote = can('scm.renovation.quote');
  const all = list.data?.quotations ?? [];
  const activeQuotations = all.filter((r) => r.status !== 'CANCELLED');
  const rows = status ? all.filter((r) => r.status === status) : activeQuotations;
  const emptyLabel = q || status || all.length > 0 ? 'No quotations match.' : 'No quotations yet.';
  const of = (s: string) => all.filter((r) => r.status === s);
  const [view, setView] = useState<ListView>(readView);
  const changeView = (v: ListView) => {
    setView(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* remembered for this visit only */ }
  };
  const prompt = usePrompt();
  const toast = useToast();
  const statusChange = useRenoMutation((send: () => Promise<unknown>) => send());
  const sendChange = async (quotation: QuotationListRow, action: 'status' | 'restore', body: Record<string, unknown>) => {
    try {
      await statusChange.mutateAsync(() => renoSend(`/quotations/${quotation.id}/${action}`, 'POST', { ...body, version: quotation.version }));
    } catch (e) { toast.error(refusalOf(e).message); }
  };
  const rejectQuotation = async (quotation: QuotationListRow) => {
    const reason = await prompt(rejectPrompt(quotation.quoteNo));
    if (reason !== null) await sendChange(quotation, 'status', { status: 'REJECTED', reason: reason.trim() });
  };
  const cancelQuotation = async (quotation: QuotationListRow) => {
    const reason = await prompt(cancelPrompt(quotation.quoteNo));
    if (reason !== null) await sendChange(quotation, 'status', { status: 'CANCELLED', reason: reason.trim() || null });
  };
  const restoreQuotation = async (quotation: QuotationListRow) => {
    if (await serviceConfirm(restoreConfirm(quotation.quoteNo))) await sendChange(quotation, 'restore', {});
  };
  const rowMenu = quotationRowMenu<QuotationListRow>({
    open: (quotation) => navigate(`/scm/renovation/quotations/${quotation.id}`),
    edit: (quotation) => navigate(`/scm/renovation/quotations/${quotation.id}?edit=1`),
    reject: (quotation) => void rejectQuotation(quotation),
    cancel: (quotation) => void cancelQuotation(quotation),
    restore: (quotation) => void restoreQuotation(quotation),
    canEdit: (quotation) => canQuote && quotation.status === 'DRAFT' && !quotation.lockedAt,
    canReject: (quotation) => canQuote && isRejectable(quotation),
    canCancel: (quotation) => canQuote && isCancellable(quotation),
    canRestore: (quotation) => canQuote && isRestorable(quotation.status, quotation.lockedAt),
  });
  const pending = list.isLoading;
  const failed = { failed: Boolean(list.error), onRetry: () => void list.refetch() };
  return (
    // The list makes room for the drawer on desktop, as on the sales order list.
    <div className={cn('transition-[padding] duration-200', selected && 'md:pr-[540px]')}>
      <PageHeader
        eyebrow="Renovation"
        title="Quotations"
        description="Quotations for renovation projects. An accepted revision converts to the sales order in one step."
        primaryAction={canQuote ? <Button variant="primary" icon={<Plus size={14} />} onClick={() => navigate('/scm/renovation/quotations/new')}>New Quotation</Button> : undefined}
        secondaryActions={[
          { label: 'SO Maintenance', icon: Wrench, onClick: () => navigate('/scm/sales-orders/maintenance') },
        ]}
      />

      <div className="mb-3 flex flex-wrap gap-2">
        <StatCard compact pending={pending} {...failed} label="Total Quotations" value={activeQuotations.length.toLocaleString('en-MY')} subtitle="Excluding cancelled" active />
        <StatCard compact pending={pending} {...failed} label="Open Value" value={rm(sumSen([...of('DRAFT'), ...of('SENT')]))} subtitle={`${of('DRAFT').length + of('SENT').length} draft or sent`} />
        <StatCard compact pending={pending} {...failed} label="Accepted" value={rm(sumSen(of('ACCEPTED')))} subtitle={`${of('ACCEPTED').length} quotations`} tone="success" />
        <StatCard compact pending={pending} {...failed} label="Rejected / Expired" value={rm(sumSen([...of('REJECTED'), ...of('EXPIRED')]))} subtitle={`${of('REJECTED').length + of('EXPIRED').length} quotations`} tone="error" />
      </div>

      {list.data?.cutAt && (
        <div className="mb-3 rounded-lg border border-border bg-surface-2 px-3 py-2 text-[13px] text-ink-secondary">
          Only the newest {list.data.cutAt.toLocaleString('en-MY')} quotations are shown and counted here. Search to find an older one.
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <FilterPills
          options={FILTERS.map((f) => ({ ...f, count: pending ? undefined : f.value ? of(f.value).length : activeQuotations.length }))}
          value={status}
          onChange={setStatus}
        />
        <div className="flex-1" />
        {view === 'cards' && <input aria-label="Search quotations" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search number, customer, building, project…" className="h-9 w-64 max-w-full rounded-md border border-border bg-surface px-3 text-[13px] text-ink focus:border-primary focus:outline-none" />}
        <ViewToggle value={view} onChange={changeView} />
      </div>

      {view === 'cards' ? (
        rows.length === 0
          ? <div className="rounded-lg border border-dashed border-border bg-surface px-6 py-16 text-center text-[13px] font-semibold text-ink shadow-stone">{emptyLabel}</div>
          : <QuotationCards rows={rows} onOpen={setSelected} />
      ) : (
      <DataTable<QuotationListRow>
        tableId="renovation-quotations"
        documentLabel="Quotations"
        exportName="quotations"
        rows={rows}
        loading={list.isLoading}
        error={list.error ? refusalOf(list.error).message : null}
        columns={COLUMNS}
        getRowKey={(r) => r.id}
        onRowClick={setSelected}
        onRowDoubleClick={(r) => navigate(`/scm/renovation/quotations/${r.id}`)}
        contextMenu={rowMenu}
        expandable={{ render: (r) => <QuotationLinesExpansion id={r.id} /> }}
        mobileCard={{ primary: 'docNo', sub: 'customer', state: 'status', cells: ['unit', 'date', 'total'] }}
        emptyLabel={emptyLabel}
        search={{
          value: q,
          onChange: setQ,
          placeholder: 'Search number, customer, building, project…',
          scope: 'server',
          totalRecords: rows.length,
          countPending: list.isLoading,
        }}
      />
      )}
      <QuotationDrawer row={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
