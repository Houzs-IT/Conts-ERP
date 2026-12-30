import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, ImageOff, RefreshCw, Search, X } from 'lucide-react';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { fmtDateTime, fmtQty, fmtSen } from '../../vendor/shared/format';
import { DataTable, type Column } from '../../components/DataTable';
import { StatCard } from '../../components/StatCard';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/Layout';
import { cn } from '../../lib/utils';
import { resolveApiAssetUrl } from '../../components/scm/PhotoGallery';
import { userErrorText } from '../../lib/error-sentences';

type HinlimStockRow = {
  hinlimId: string;
  name: string;
  description: string | null;
  style: string | null;
  group: string | null;
  subgroup: string | null;
  category: string | null;
  colour: string | null;
  size: string | null;
  material: string | null;
  qty: number | null;
  poQty: number | null;
  poEta: string | null;
  rrpRm: number | null;
  lastModified: string | null;
  productCode: string | null;
  photoUrl: string | null;
  thumbUrl: string | null;
};

type HinlimStockResponse = { rows: HinlimStockRow[]; fetchedAt: string };

const HINLIM_STOCK_STALE_MS = 15 * 60_000;
const HINLIM_STOCK_KEEP_MS = 60 * 60_000;
const HINLIM_STOCK_QUERY_KEY = ['hinlim-stock'] as const;
const PAGE_SIZE_CHOICES = [25, 50, 100];
const FROZEN_COLUMNS = ['id', 'name'];
const STAT_GRID = 'grid grid-cols-2 md:grid-cols-4 gap-2';
const FILTER_PANEL = 'grid grid-cols-1 gap-2 rounded-xl border border-border bg-surface p-3 sm:grid-cols-2 lg:grid-cols-[2fr_repeat(3,minmax(0,1fr))]';
const FILTER_LABEL = 'flex min-w-0 flex-col gap-1 text-[11px] font-semibold text-ink-secondary';
const FILTER_INPUT =
  'min-h-11 sm:min-h-9 w-full min-w-0 rounded-md border border-border bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

type StockLevel = 'all' | 'inStock' | 'zero' | 'zeroNoPo';
type StockFilters = { search: string; style: string; group: string; category: string; stock: StockLevel };
type ChoiceFilterKey = 'style' | 'group' | 'category';

export const NO_STOCK_FILTERS: StockFilters = { search: '', style: '', group: '', category: '', stock: 'all' };

const CHOICE_FILTERS = [
  { key: 'style', label: 'Style', allLabel: 'All styles' },
  { key: 'group', label: 'Group', allLabel: 'All groups' },
  { key: 'category', label: 'Category', allLabel: 'All categories' },
] as const satisfies readonly { key: ChoiceFilterKey; label: string; allLabel: string }[];

const STOCK_LEVEL_CHOICES = [
  { value: 'all', label: 'All' },
  { value: 'inStock', label: 'In stock' },
  { value: 'zero', label: 'Zero stock' },
  { value: 'zeroNoPo', label: 'Zero stock, no PO' },
] as const satisfies readonly { value: StockLevel; label: string }[];


const distinctSorted = (rows: HinlimStockRow[], pickText: (row: HinlimStockRow) => string | null): string[] =>
  [...new Set(rows.map(pickText).filter((text): text is string => !!text))].sort((left, right) => left.localeCompare(right));

const matchesStockLevel = (row: HinlimStockRow, stockLevel: StockLevel): boolean => {
  if (stockLevel === 'inStock') return (row.qty ?? 0) > 0;
  if (stockLevel === 'zero') return !row.qty;
  if (stockLevel === 'zeroNoPo') return !row.qty && !row.poQty;
  return true;
};

export const matchesStockFilters = (row: HinlimStockRow, filters: StockFilters): boolean => {
  const searchText = filters.search.trim().toLowerCase();
  const haystack = [row.hinlimId, row.name, row.description, row.material].filter(Boolean).join(' ').toLowerCase();
  return (!searchText || haystack.includes(searchText))
    && (!filters.style || row.style === filters.style)
    && (!filters.group || row.group === filters.group)
    && (!filters.category || row.category === filters.category)
    && matchesStockLevel(row, filters.stock);
};

const styleGroupLabel = (row: HinlimStockRow): string =>
  [row.style, row.group, row.subgroup].filter(Boolean).join(' / ');

const sumQty = (rows: HinlimStockRow[], pickQty: (row: HinlimStockRow) => number | null): number =>
  rows.reduce((total, row) => total + (pickQty(row) ?? 0), 0);

const PHOTO_THUMB_BOX = 'size-11 shrink-0 rounded-md border border-border';

function ProductPhotoThumb({ row, onOpenPhoto }: { row: HinlimStockRow; onOpenPhoto: (row: HinlimStockRow) => void }) {
  const thumbSrc = row.thumbUrl ?? row.photoUrl;
  if (!thumbSrc) {
    return (
      <span title="No product photo" className={cn(PHOTO_THUMB_BOX, 'inline-flex items-center justify-center bg-surface-2 text-ink-muted')}>
        <ImageOff size={14} strokeWidth={1.75} aria-hidden />
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-label={`See photo of ${row.name}`}
      onClick={() => onOpenPhoto(row)}
      className={cn(PHOTO_THUMB_BOX, 'cursor-zoom-in overflow-hidden bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary')}
    >
      <img src={resolveApiAssetUrl(thumbSrc)} alt="" loading="lazy" className="size-full object-cover" />
    </button>
  );
}

function ProductPhotoViewer({ row, onClose }: { row: HinlimStockRow; onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  if (!row.photoUrl) return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Photo of ${row.name}`}
      onClick={onClose}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm animate-fade-in"
    >
      <button
        type="button"
        aria-label="Close photo"
        onClick={onClose}
        className="absolute right-3 top-3 inline-flex size-11 items-center justify-center rounded-full text-white hover:bg-white/10"
      >
        <X size={20} strokeWidth={1.75} />
      </button>
      <figure onClick={(event) => event.stopPropagation()} className="m-0 flex max-h-full max-w-full flex-col items-center gap-2">
        <img src={resolveApiAssetUrl(row.photoUrl)} alt={row.name} className="max-h-[75dvh] max-w-full rounded-lg object-contain" />
        <figcaption className="text-center text-white">
          <span className="block text-sm font-semibold">{row.name}</span>
          <span className="block text-xs text-white/70">Id {row.hinlimId}{row.productCode ? ` · Product ${row.productCode}` : ''}</span>
        </figcaption>
      </figure>
    </div>,
    document.body,
  );
}

const buildHinlimColumns = (onOpenPhoto: (row: HinlimStockRow) => void): Column<HinlimStockRow>[] => ([
  { key: 'id', label: 'Id', width: '96px', render: (row) => row.hinlimId, getValue: (row) => row.hinlimId },
  {
    key: 'name', label: 'Name', width: '354px',
    render: (row) => (
      <div className="flex min-w-0 items-center gap-2.5">
        <ProductPhotoThumb row={row} onOpenPhoto={onOpenPhoto} />
        <div className="flex min-w-0 flex-col whitespace-normal leading-tight">
          <span className="font-semibold">{row.name}</span>
          {row.material && <span className="text-[11px] text-ink-muted">{row.material}</span>}
        </div>
      </div>
    ),
    getValue: (row) => row.name,
    searchValue: (row) => [row.name, row.description, row.material].filter(Boolean).join(' '),
  },
  { key: 'style', label: 'Style / Group / Sub', width: '264px', render: (row) => <span className="whitespace-normal">{styleGroupLabel(row) || '-'}</span>, getValue: styleGroupLabel },
  { key: 'category', label: 'Category', width: '130px', render: (row) => row.category ?? '-', getValue: (row) => row.category ?? '' },
  { key: 'colour', label: 'Colour', width: '292px', render: (row) => <span className="whitespace-normal">{row.colour ?? '-'}</span>, getValue: (row) => row.colour ?? '' },
  { key: 'size', label: 'Size (mm)', width: '180px', render: (row) => row.size ?? '-', getValue: (row) => row.size ?? '' },
  {
    key: 'qty', label: 'Qty', width: '60px', align: 'right', filterType: 'number',
    render: (row) => (
      <span className={row.qty === 0 ? 'rounded-full bg-err-soft px-2 py-0.5 font-semibold text-err' : undefined}>{fmtQty(row.qty)}</span>
    ),
    getValue: (row) => row.qty, numberValue: (row) => row.qty, exportFormat: 'number',
  },
  {
    key: 'poQty', label: 'PO qty', width: '72px', align: 'right', filterType: 'number',
    render: (row) => fmtQty(row.poQty), getValue: (row) => row.poQty, numberValue: (row) => row.poQty, exportFormat: 'number',
  },
  { key: 'poEta', label: 'ETA', width: '104px', render: (row) => row.poEta?.slice(0, 10) ?? 'None', getValue: (row) => row.poEta ?? '' },
  {
    key: 'rrp', label: 'RRP', width: '104px', align: 'right',
    render: (row) => (row.rrpRm == null ? '-' : fmtSen(Math.round(row.rrpRm * 100))), getValue: (row) => row.rrpRm, exportFormat: 'number',
  },
  {
    key: 'modified', label: 'Modified', width: '104px', filterType: 'date',
    render: (row) => row.lastModified ?? '-', getValue: (row) => row.lastModified ?? '', dateValue: (row) => row.lastModified,
  },
] satisfies Column<HinlimStockRow>[]).map((column) => ({ ...column, disableFilter: true }));

export function HinlimStock() {
  const queryClient = useQueryClient();
  const stockQuery = useQuery({
    queryKey: HINLIM_STOCK_QUERY_KEY,
    queryFn: () => authedFetch<HinlimStockResponse>('/hinlim-stock'),
    staleTime: HINLIM_STOCK_STALE_MS,
    gcTime: HINLIM_STOCK_KEEP_MS,
    retry: false,
  });
  const refreshMutation = useMutation({
    mutationFn: () => authedFetch<HinlimStockResponse>('/hinlim-stock?refresh=1'),
    onSuccess: (freshStock) => queryClient.setQueryData(HINLIM_STOCK_QUERY_KEY, freshStock),
  });
  const [pageSize, setPageSize] = useState(PAGE_SIZE_CHOICES[0]);
  const [filteredRows, setFilteredRows] = useState<HinlimStockRow[] | null>(null);
  const [stockFilters, setStockFilters] = useState<StockFilters>(NO_STOCK_FILTERS);
  const [photoRow, setPhotoRow] = useState<HinlimStockRow | null>(null);
  const hinlimColumns = useMemo(() => buildHinlimColumns(setPhotoRow), []);
  const closePhoto = useCallback(() => setPhotoRow(null), []);
  const allRows = useMemo(() => stockQuery.data?.rows ?? [], [stockQuery.data]);
  const filterChoices = useMemo(() => ({
    style: distinctSorted(allRows, (row) => row.style),
    group: distinctSorted(allRows, (row) => row.group),
    category: distinctSorted(allRows, (row) => row.category),
  }), [allRows]);
  const rowsBeforeStockLevel = useMemo(
    () => allRows.filter((row) => matchesStockFilters(row, { ...stockFilters, stock: 'all' })),
    [allRows, stockFilters],
  );
  const stockLevelPills = STOCK_LEVEL_CHOICES.map(({ value, label }) => ({
    value,
    label,
    count: rowsBeforeStockLevel.filter((row) => matchesStockLevel(row, value)).length,
  }));
  const matchingRows = useMemo(() => allRows.filter((row) => matchesStockFilters(row, stockFilters)), [allRows, stockFilters]);
  const rowsOnScreen = filteredRows ?? matchingRows;
  const setStockFilter = <K extends keyof StockFilters>(filterKey: K, filterValue: StockFilters[K]) =>
    setStockFilters((current) => ({ ...current, [filterKey]: filterValue }));
  const isShowingZeroNoPo = stockFilters.stock === 'zeroNoPo';
  const zeroStockNoPoCount = rowsBeforeStockLevel.filter((row) => matchesStockLevel(row, 'zeroNoPo')).length;
  const isLoadingFigures = stockQuery.isLoading;
  const hasStock = allRows.length > 0;
  const isAskingHinlim = stockQuery.isFetching || refreshMutation.isPending;
  const loadError = refreshMutation.error ?? stockQuery.error;
  const hasNoFigures = !stockQuery.data && !!loadError;
  const retryLoad = () => refreshMutation.mutate();

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        eyebrow="Planning"
        title="Hinlim stock status"
        description="Hin Lim's stock for the items we buy from them, read live from their system. View only: nothing here feeds MRP, sales orders or purchase orders."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {stockQuery.data && (
              <span className="text-xs text-ink-muted">Last synced {fmtDateTime(stockQuery.data.fetchedAt)}</span>
            )}
            <Button
              type="button"
              variant="secondary"
              icon={<RefreshCw size={14} strokeWidth={1.75} />}
              disabled={isAskingHinlim}
              onClick={retryLoad}
            >
              {isAskingHinlim ? 'Refreshing' : 'Refresh'}
            </Button>
          </div>
        }
      />
      <div className={STAT_GRID}>
        <StatCard compact label="Items" subtitle="Matching the filters" value={String(rowsOnScreen.length)} pending={isLoadingFigures} failed={hasNoFigures} />
        <StatCard compact label="Qty on hand" subtitle="At Hin Lim" value={fmtQty(sumQty(rowsOnScreen, (row) => row.qty))} pending={isLoadingFigures} failed={hasNoFigures} />
        <StatCard compact label="PO qty incoming" subtitle="On Hin Lim's open POs" value={fmtQty(sumQty(rowsOnScreen, (row) => row.poQty))} pending={isLoadingFigures} failed={hasNoFigures} />
        <StatCard
          compact
          label="Zero stock, no PO"
          subtitle={isShowingZeroNoPo ? 'Showing these only. Tap to show all' : 'Tap to list them'}
          active={isShowingZeroNoPo}
          onClick={() => setStockFilter('stock', isShowingZeroNoPo ? 'all' : 'zeroNoPo')}
          tone={zeroStockNoPoCount > 0 ? 'warning' : 'default'}
          value={String(zeroStockNoPoCount)}
          pending={isLoadingFigures}
          failed={hasNoFigures}
        />
      </div>
      {loadError && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-err/40 bg-err/10 p-4 sm:flex-row sm:items-center">
          <CircleAlert size={18} strokeWidth={1.75} aria-hidden className="hidden shrink-0 text-err sm:block" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-semibold text-err">Hin Lim stock did not load</span>
            <span className="text-[13px] text-ink-secondary">
              {userErrorText(loadError, 'No answer from the server.')}
            </span>
          </div>
          <Button type="button" variant="secondary" className="min-h-11 shrink-0" disabled={isAskingHinlim} onClick={retryLoad}>
            {isAskingHinlim ? 'Trying again' : 'Try again'}
          </Button>
        </div>
      )}
      <div data-freeze-anchor className={FILTER_PANEL}>
        <label className={`${FILTER_LABEL} sm:col-span-2 lg:col-span-1`}>
          Search
          <span className="relative">
            <Search size={15} strokeWidth={1.75} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              className={`${FILTER_INPUT} pl-9`}
              placeholder="Name, Id or description"
              value={stockFilters.search}
              onChange={(event) => setStockFilter('search', event.target.value)}
            />
          </span>
        </label>
        {CHOICE_FILTERS.map(({ key, label, allLabel }) => (
          <label key={key} className={FILTER_LABEL}>
            {label}
            <select className={FILTER_INPUT} disabled={!hasStock} value={stockFilters[key]} onChange={(event) => setStockFilter(key, event.target.value)}>
              <option value="">{allLabel}</option>
              {filterChoices[key].map((choice) => <option key={choice} value={choice}>{choice}</option>)}
            </select>
          </label>
        ))}
      </div>
      {hasStock && (
        <div role="group" aria-label="Stock" className="flex flex-wrap gap-2">
          {stockLevelPills.map(({ value, label, count }) => {
            const isPicked = stockFilters.stock === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={isPicked}
                onClick={() => setStockFilter('stock', value)}
                className={cn(
                  'inline-flex min-h-11 items-center gap-1.5 rounded-full border pl-3 pr-1.5 text-[13px] font-medium leading-none transition-colors sm:min-h-8',
                  isPicked ? 'border-ink bg-ink text-surface' : 'border-border bg-surface text-ink-secondary hover:border-ink/40 hover:text-ink',
                )}
              >
                {label}
                <span className={cn('inline-flex h-5 min-w-6 items-center justify-center rounded-full px-1.5 text-[12px] font-semibold leading-none tabular-nums', isPicked ? 'bg-surface/20 text-surface' : 'bg-ink/5 text-ink')}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {(stockQuery.data || !loadError) && (
        <DataTable<HinlimStockRow>
          tableId="hinlim-stock"
          exportName="hinlim-stock"
          exportXlsx
          columns={hinlimColumns}
          rows={matchingRows}
          loading={stockQuery.isLoading}
          emptyLabel={stockQuery.isLoading ? 'Asking Hin Lim for stock…' : 'No Hin Lim items to show.'}
          getRowKey={(row) => row.hinlimId}
          getRowClassName={(row) => (row.qty ? undefined : 'bg-err/5')}
          lockedLayout
          fixedColumnWidths
          frozenColumns={FROZEN_COLUMNS}
          pageSize={pageSize}
          pageSizeOptions={PAGE_SIZE_CHOICES}
          onPageSizeChange={setPageSize}
          onFilteredRowsChange={setFilteredRows}
        />
      )}
      {photoRow && <ProductPhotoViewer row={photoRow} onClose={closePhoto} />}
    </div>
  );
}
