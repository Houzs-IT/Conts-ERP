// MRP on a phone: one card per row, short rows first, every column and order behind "Show all details".
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MoreHorizontal, Search, SlidersHorizontal, X } from 'lucide-react';
import type { MrpLine, MrpSku, MrpWarehouse } from '../../vendor/scm/lib/mrp-queries';
import { DateField } from '../../vendor/scm/components/DateField';
import { fmtDate, fmtDateTime, fmtQty } from '../../vendor/shared/format';
import { sortByText } from '../../vendor/scm/lib/sort-options';
import { groupDistinct, mrpProjectLabel, rowKey, type AccessoryBySoDoc, type DateBasis, type ModelGroup } from './mrp-model-pipeline';
import { isShortLine, linesOfGroup, mrpCardDates, mrpCardState, mrpSupplierText, type MrpCardTone } from './mrp-phone';

const TONE: Record<MrpCardTone, string> = { short: 'bg-err-bg text-err', late: 'bg-warning-bg text-warning-text', ok: 'bg-synced-bg text-synced' };
const BTN = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-semibold text-ink disabled:opacity-50';
const PRIMARY = 'inline-flex min-h-11 items-center justify-center rounded-md border border-primary bg-primary px-3 text-[14px] font-semibold text-white disabled:opacity-50';
const CHIP = (on: boolean) => `min-h-11 rounded-full border px-4 text-[13px] font-semibold ${on ? 'border-primary bg-primary-soft text-primary' : 'border-border bg-surface text-ink-secondary'}`;
const TICK = 'h-5 w-5 shrink-0 accent-primary';

export type MrpPhoneControls = {
  selected: ReadonlySet<string>;
  lineSupplier: Record<string, string>;
  onToggleLine: (soItemId: string) => void;
  onSetLinesSelected: (ids: string[], on: boolean) => void;
  renderSupplier: (sku: MrpSku, line: MrpLine) => ReactNode;
  warehouses: readonly MrpWarehouse[];
  onWarehouse: (line: MrpLine, warehouseId: string) => void;
};

function DocLink({ line }: { line: Pick<MrpLine, 'soDocNo' | 'productionOrderId'> }) {
  const to = line.productionOrderId ? `/scm/production-orders/${line.productionOrderId}` : `/scm/sales-orders/${encodeURIComponent(line.soDocNo)}`;
  return <Link to={to} className="inline-block py-1 font-mono font-semibold text-primary underline">{line.soDocNo}</Link>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === '' || children === false) return null;
  return (
    <div className="flex justify-between gap-3 py-1">
      <dt className="shrink-0 text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

const stockAt = (sku: MrpSku): string => (sku.stockWhere ?? []).map((w) => `${w.code} ${w.qty}`).join(', ');

function OrderLine({ sku, line, isSofa, controls }: { sku: MrpSku; line: MrpLine; isSofa: boolean; controls: MrpPhoneControls }) {
  const short = isShortLine(line);
  return (
    <div className={`rounded-md border p-2.5 ${short ? 'border-err/40' : 'border-border'}`} data-testid="mrp-phone-line">
      <div className="flex min-h-11 items-center gap-3">
        {short && (
          <label className="flex h-11 w-8 items-center">
            <input type="checkbox" className={TICK} checked={controls.selected.has(line.soItemId)}
              onChange={() => controls.onToggleLine(line.soItemId)}
              aria-label={`Select ${sku.variantLabel ?? sku.itemCode} on ${line.soDocNo} to order`} />
          </label>
        )}
        <DocLink line={line} />
        <span className="ml-auto text-right text-[13px] font-semibold">
          {short ? <span className="text-err">Short {line.shortageQty}</span> : line.source === 'po' ? 'On order' : 'In stock'}
        </span>
      </div>
      <dl className="text-[13px]">
        <Fact label="Item">{sku.variantLabel ?? sku.itemCode}</Fact>
        <Fact label="Project">{mrpProjectLabel(line)}</Fact>
        <Fact label="Customer">{line.debtorName}</Fact>
        <Fact label="State">{line.customerState}</Fact>
        <Fact label="Qty">{fmtQty(line.qty)}</Fact>
        {line.source === 'po' && line.poNumber && (
          <Fact label="On order">
            <Link to={`/scm/purchase-orders?q=${encodeURIComponent(line.poNumber)}`} className="inline-block py-1 font-mono font-semibold text-primary underline">{line.poNumber}</Link>
            {line.poEta ? `, arrives ${fmtDate(line.poEta)}` : ''}
          </Fact>
        )}
        {line.source === 'po' && <Fact label="Supplier">{line.poSupplierName}</Fact>}
        <Fact label="SO date">{line.soDate ? fmtDate(line.soDate) : null}</Fact>
        <Fact label="Processing date">{line.processingDate ? fmtDate(line.processingDate) : null}</Fact>
        <Fact label="Delivery date">{line.deliveryDate ? fmtDate(line.deliveryDate) : 'No delivery date'}</Fact>
        <Fact label="Order by">{short && line.orderByDate ? fmtDate(line.orderByDate) : null}</Fact>
      </dl>
      {short && !isSofa && controls.warehouses.length > 0 && (
        <label className="mt-1 flex items-center gap-2 text-[13px] text-ink-muted">
          Warehouse
          <select className="min-h-11 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 text-[13px] text-ink" aria-label={`Warehouse for ${line.soDocNo}`}
            value={sku.warehouseId ?? ''} onChange={(e) => { if (e.target.value) controls.onWarehouse(line, e.target.value); }}>
            {!sku.warehouseId && <option value="">Choose</option>}
            {controls.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
          </select>
        </label>
      )}
      {short && <div className="mt-1.5 [&_select]:min-h-11 [&_select]:w-full [&_select]:!max-w-none">{controls.renderSupplier(sku, line)}</div>}
    </div>
  );
}

export type MrpPhoneCardProps = {
  group: ModelGroup;
  isSofa: boolean;
  today: string;
  controls: MrpPhoneControls;
  open: boolean;
  onToggleOpen: () => void;
  riders: NonNullable<ReturnType<AccessoryBySoDoc['get']>>;
};

export function MrpPhoneCard({ group: g, isSofa, today, controls, open, onToggleOpen, riders }: MrpPhoneCardProps) {
  const state = mrpCardState(g);
  const dates = mrpCardDates(g, today);
  const lines = linesOfGroup(g);
  const shortIds = lines.filter(isShortLine).map((l) => l.soItemId);
  const picked = shortIds.filter((id) => controls.selected.has(id)).length;
  const customers = groupDistinct(g, (l) => l.debtorName ?? '');
  const projects = groupDistinct(g, mrpProjectLabel);
  const labels = [...new Set(g.variants.map((v) => v.variantLabel).filter((v): v is string => Boolean(v)))];
  const onlyShort = shortIds.length === 1
    ? g.variants.flatMap((sku) => sku.lines.filter(isShortLine).map((line) => ({ sku, line })))[0]
    : undefined;
  const supplier = mrpSupplierText(g, controls.lineSupplier);
  const where = [...new Set(g.variants.map(stockAt).filter(Boolean))].join(', ');
  const figures: Array<[string, string, string]> = [
    ['Need', fmtQty(g.qtyNeeded), ''],
    ['Stock', fmtQty(g.stock), ''],
    ['On order', fmtQty(g.poOutstanding), ''],
    ['Short', fmtQty(g.shortage), g.shortage > 0 ? 'text-err' : ''],
  ];
  return (
    <li className={`rounded-lg border bg-surface p-3 ${g.shortage > 0 ? 'border-err/40' : 'border-border'}`} data-testid="mrp-phone-card">
      <div className="flex min-h-11 items-center gap-2">
        {shortIds.length > 0 && (
          <label className="flex h-11 w-8 shrink-0 items-center">
            <input type="checkbox" className={TICK} checked={picked === shortIds.length}
              ref={(el) => { if (el) el.indeterminate = picked > 0 && picked < shortIds.length; }}
              onChange={(e) => controls.onSetLinesSelected(shortIds, e.target.checked)}
              aria-label={`Select all shortage lines under ${g.itemCode}`} />
          </label>
        )}
        {isSofa ? <span className="min-w-0 text-[15px]"><DocLink line={{ soDocNo: g.itemCode }} /></span>
          : <span className="min-w-0 font-mono text-[15px] font-bold [overflow-wrap:anywhere]">{g.itemCode}</span>}
        <span className={`ml-auto max-w-[55%] shrink-0 rounded-md px-2 py-1 text-right text-[12px] font-bold ${TONE[state.tone]}`}>{state.text}</span>
      </div>
      {g.description && <p className="text-[13px] text-ink">{g.description}</p>}
      {labels.filter((l) => l !== g.itemCode && l !== g.description).map((l) => <p key={l} className="text-[12.5px] text-ink-secondary">{l}</p>)}
      <dl className="my-2 grid grid-cols-4 rounded-md bg-surface-dim py-1.5 text-center">
        {figures.map(([label, value, tone]) => (
          <div key={label}>
            <dd className={`text-[16px] font-bold tabular-nums ${tone}`}>{value}</dd>
            <dt className="text-[11px] text-ink-muted">{label}</dt>
          </div>
        ))}
      </dl>
      <p className="text-[13px]">
        <span className={dates.delivery ? '' : 'text-ink-muted'}>
          {dates.delivery ? `${dates.orders.length > 1 ? `${dates.orders.length} orders, first` : 'Deliver'} ${fmtDate(dates.delivery)}` : 'No delivery date'}
        </span>
        {!isSofa && dates.orders.length === 1 && <> · <DocLink line={lines[0]!} /></>}
        {customers.length > 0 && <> · {customers.length === 1 ? customers[0] : `${customers.length} customers`}</>}
      </p>
      {projects.length > 0 && <p className="text-[12.5px] text-ink-secondary">{projects.length === 1 ? projects[0] : `${projects.length} projects`}</p>}
      {dates.orderBy && (
        <p className={`text-[13px] font-semibold ${dates.orderByPast ? 'text-err' : 'text-ink-secondary'}`}>Order by {fmtDate(dates.orderBy)}</p>
      )}
      {where && <p className="text-[12.5px] text-ink-secondary">In stock at {where}</p>}
      {onlyShort
        ? <div className="mt-1.5 [&_select]:min-h-11 [&_select]:w-full [&_select]:!max-w-none">{controls.renderSupplier(onlyShort.sku, onlyShort.line)}</div>
        : supplier && <p className="mt-1 text-[13px] text-ink-secondary">Supplier: {supplier}</p>}
      <button type="button" className={`${BTN} mt-2 w-full`} aria-expanded={open} onClick={onToggleOpen}>
        {open ? 'Hide details' : 'Show all details'}
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          <dl className="text-[13px]">
            <Fact label="Warehouse">{g.warehouseName ?? g.warehouseCode}</Fact>
            <Fact label="Sales orders">{isSofa ? null : dates.orders.join(', ')}</Fact>
            <Fact label="Projects">{projects.join(', ')}</Fact>
            <Fact label="Customers">{customers.join(', ')}</Fact>
            <Fact label="PO outstanding">{fmtQty(g.poOutstanding)}</Fact>
            <Fact label="Supplier">{supplier}</Fact>
          </dl>
          {g.variants.map((sku) => (
            <div key={rowKey(sku)} className="flex flex-col gap-2">
              {g.variants.length > 1 && (
                <p className="mt-1 text-[13px] font-semibold">
                  {sku.variantLabel ?? sku.itemCode}
                  <span className="block font-normal text-ink-secondary">
                    Need {fmtQty(sku.qtyNeeded)} · Stock {fmtQty(sku.stock)} · On order {fmtQty(sku.poOutstanding)} · Short {fmtQty(sku.shortage)}
                  </span>
                </p>
              )}
              {sku.lines.map((line, i) => <OrderLine key={`${line.soItemId || line.soDocNo}|${i}`} sku={sku} line={line} isSofa={isSofa} controls={controls} />)}
            </div>
          ))}
          {riders.length > 0 && (
            <>
              <p className="text-[13px] font-semibold">Accessories on this order (cover, pillow), ordered with the sofa</p>
              {riders.map(({ sku, line }, i) => (
                <dl key={`${line.soItemId}|${i}`} className="rounded-md border border-border p-2.5 text-[13px]">
                  <Fact label="Accessory">{sku.itemCode}{sku.description ? ` · ${sku.description}` : ''}</Fact>
                  <Fact label="Short">{fmtQty(line.shortageQty)}</Fact>
                  <Fact label="Delivery date">{line.deliveryDate ? fmtDate(line.deliveryDate) : 'No delivery date'}</Fact>
                  <Fact label="Supplier">{(sku.suppliers.find((s) => s.isMain) ?? sku.suppliers.at(0))?.name ?? 'No supplier set up'}</Fact>
                </dl>
              ))}
            </>
          )}
        </div>
      )}
    </li>
  );
}

export type MrpPhoneFilters = {
  dateBasis: DateBasis; dateFrom: string; dateTo: string;
  onDateBasis: (b: DateBasis) => void; onFrom: (v: string) => void; onTo: (v: string) => void;
  warehouses: readonly MrpWarehouse[]; warehouseId: string; onWarehouse: (id: string) => void;
  showUndated: boolean; onShowUndated: (v: boolean) => void;
  poMode: 'combined' | 'per-so'; onPoMode: (v: 'combined' | 'per-so') => void;
};

const BASES: Array<{ value: DateBasis; label: string }> = [
  { value: 'delivery', label: 'Delivery date' },
  { value: 'orderBy', label: 'Order-by date' },
  { value: 'processing', label: 'Processing date' },
  { value: 'soDate', label: 'SO date' },
];

function FilterSheet({ f, rows, onClose }: { f: MrpPhoneFilters; rows: number; onClose: () => void }) {
  const head = 'text-[12px] font-bold text-ink-muted';
  const clear = () => { f.onFrom(''); f.onTo(''); f.onDateBasis('delivery'); f.onWarehouse('all'); f.onShowUndated(false); f.onPoMode('combined'); };
  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-black/40" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Filter" className="flex max-h-[85vh] w-full flex-col rounded-t-2xl bg-surface" onClick={(e) => e.stopPropagation()}>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
          <span className={head}>Which date</span>
          <div className="grid grid-cols-2 gap-2">
            {BASES.map((b) => <button key={b.value} type="button" aria-pressed={f.dateBasis === b.value} className={CHIP(f.dateBasis === b.value)} onClick={() => f.onDateBasis(b.value)}>{b.label}</button>)}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">From<DateField value={f.dateFrom} onChange={f.onFrom} aria-label="From date" /></label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">To<DateField value={f.dateTo} onChange={f.onTo} aria-label="To date" /></label>
          </div>
          <label className="flex flex-col gap-1">
            <span className={head}>Warehouse</span>
            <select className="min-h-11 rounded-md border border-border bg-surface px-2 text-[14px]" value={f.warehouseId} onChange={(e) => f.onWarehouse(e.target.value)}>
              <option value="all">All warehouses</option>
              {sortByText([...f.warehouses]).map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-3 text-[14px]">
            <input type="checkbox" className={TICK} checked={f.showUndated} onChange={(e) => f.onShowUndated(e.target.checked)} />
            Show orders with no delivery date
          </label>
          <span className={head}>Purchase orders</span>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" aria-pressed={f.poMode === 'combined'} className={CHIP(f.poMode === 'combined')} onClick={() => f.onPoMode('combined')}>One per supplier</button>
            <button type="button" aria-pressed={f.poMode === 'per-so'} className={CHIP(f.poMode === 'per-so')} onClick={() => f.onPoMode('per-so')}>One per sales order</button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 border-t border-border p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <button type="button" className={BTN} onClick={clear}>Clear</button>
          <button type="button" className={PRIMARY} onClick={onClose}>Show {rows} {rows === 1 ? 'row' : 'rows'}</button>
        </div>
      </div>
    </div>
  );
}

export type MrpPhoneProps = {
  tabs: Array<{ value: string; label: string; toOrder: number }>;
  view: string;
  onView: (v: string) => void;
  computedAt: string | null;
  refreshing: boolean;
  onRefresh: () => void;
  search: string;
  onSearch: (v: string) => void;
  filters: MrpPhoneFilters;
  onlyShort: boolean;
  onOnlyShort: (v: boolean) => void;
  counts: { toOrder: number; all: number };
  loading: boolean;
  error: string | null;
  emptyText: string;
  cards: MrpPhoneCardProps[];
  menu: Array<{ label: string; onSelect: () => void; disabled: boolean }>;
  tickableCount: number;
  pickedCount: number;
  onTickAll: () => void;
  proceeding: boolean;
  onProceed: () => void;
};

export function MrpPhone(p: MrpPhoneProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const f = p.filters;
  const filtersOn = [Boolean(f.dateFrom || f.dateTo), f.warehouseId !== 'all', f.showUndated, f.poMode === 'per-so'].filter(Boolean).length;
  return (
    <div className="flex flex-col gap-2.5" data-testid="mrp-phone">
      <div className="flex items-center gap-2">
        <h1 className="min-w-0 flex-1 text-[19px] font-extrabold text-ink">MRP</h1>
        <button type="button" className={`${BTN} min-w-11`} aria-label="More" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}><MoreHorizontal size={18} /></button>
      </div>
      {menuOpen && (
        <div className="flex flex-col rounded-lg border border-border bg-surface p-1">
          {p.menu.map((m) => (
            <button key={m.label} type="button" disabled={m.disabled} className="min-h-11 rounded-md px-3 text-left text-[14px] disabled:opacity-50"
              onClick={() => { setMenuOpen(false); m.onSelect(); }}>{m.label}</button>
          ))}
        </div>
      )}
      <p className="text-[12px] text-ink-muted">
        {p.computedAt ? `Calculated ${fmtDateTime(p.computedAt)} · ` : ''}
        <button type="button" className="min-h-11 font-semibold text-primary" onClick={p.onRefresh} disabled={p.refreshing}>{p.refreshing ? 'Refreshing...' : 'Refresh'}</button>
      </p>
      <div className="no-scrollbar flex overflow-x-auto border-b border-border" role="tablist">
        {p.tabs.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={p.view === t.value} onClick={() => p.onView(t.value)}
            className={`min-h-11 shrink-0 whitespace-nowrap border-b-2 px-3 text-[13px] font-semibold ${p.view === t.value ? 'border-primary text-primary' : 'border-transparent text-ink-secondary'}`}>
            {t.label}{t.toOrder > 0 && <span className="ml-1.5 rounded-full bg-err-bg px-1.5 text-[11px] text-err">{t.toOrder}</span>}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-surface px-3">
          <Search size={15} className="shrink-0 text-ink-muted" aria-hidden="true" />
          <input type="search" value={p.search} onChange={(e) => p.onSearch(e.target.value)} aria-label="Search MRP rows" placeholder="Code, order, customer" className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
          {p.search && <button type="button" aria-label="Clear search" className="min-h-11 px-1" onClick={() => p.onSearch('')}><X size={15} /></button>}
        </label>
        <button type="button" className={BTN} onClick={() => setFiltersOpen(true)}><SlidersHorizontal size={15} />Filter{filtersOn > 0 ? ` · ${filtersOn}` : ''}</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={p.onlyShort} className={CHIP(p.onlyShort)} onClick={() => p.onOnlyShort(true)}>To order {p.counts.toOrder}</button>
        <button type="button" aria-pressed={!p.onlyShort} className={CHIP(!p.onlyShort)} onClick={() => p.onOnlyShort(false)}>All {p.counts.all}</button>
        {p.tickableCount > 0 && (
          <button type="button" className="ml-auto min-h-11 px-2 text-[13px] font-semibold text-primary" onClick={p.onTickAll}>
            {p.pickedCount === p.tickableCount ? 'Untick all' : 'Tick all'}
          </button>
        )}
      </div>
      {p.error ? <p className="rounded-md bg-err-bg p-3 text-[13px] text-err">{p.error}</p>
        : p.loading ? <p className="p-3 text-[13px] text-ink-muted">Loading...</p>
        : p.cards.length === 0 ? <p className="p-3 text-[13px] text-ink-muted">{p.emptyText}</p>
        : <ul className="flex flex-col gap-2.5">{p.cards.map((c) => <MrpPhoneCard key={c.group.groupKey} {...c} />)}</ul>}
      <div className="sticky bottom-0 z-10 flex gap-2 border-t border-border bg-surface py-3">
        <button type="button" className={`${PRIMARY} flex-1`} disabled={p.proceeding || p.pickedCount === 0} onClick={p.onProceed}>
          {p.proceeding ? 'Processing...' : p.pickedCount > 0 ? `Proceed PO (${p.pickedCount})` : 'Tick what to order'}
        </button>
      </div>
      {filtersOpen && <FilterSheet f={f} rows={p.cards.length} onClose={() => setFiltersOpen(false)} />}
    </div>
  );
}
