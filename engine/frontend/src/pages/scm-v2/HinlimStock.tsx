import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { fmtDateTime, fmtQty } from '../../vendor/shared/format';
import { DataTable, type Column } from '../../components/DataTable';
import { StatCard } from '../../components/StatCard';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/Layout';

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
};

type HinlimStockResponse = { rows: HinlimStockRow[]; fetchedAt: string };

const HINLIM_STOCK_STALE_MS = 5 * 60_000;
const STAT_GRID = 'grid grid-cols-2 md:grid-cols-4 gap-3';

const styleGroupLabel = (row: HinlimStockRow): string =>
  [row.style, row.group, row.subgroup].filter(Boolean).join(' / ');

const sumQty = (rows: HinlimStockRow[], pickQty: (row: HinlimStockRow) => number | null): number =>
  rows.reduce((total, row) => total + (pickQty(row) ?? 0), 0);

const HINLIM_COLUMNS: Column<HinlimStockRow>[] = [
  { key: 'id', label: 'Id', width: '7%', render: (row) => row.hinlimId, getValue: (row) => row.hinlimId },
  {
    key: 'name', label: 'Name', width: '20%',
    render: (row) => (
      <div className="flex flex-col gap-0.5">
        <span className="font-semibold">{row.name}</span>
        {row.description && <span className="text-ink-secondary">{row.description}</span>}
        {row.material && <span className="text-xs text-ink-muted">{row.material}</span>}
      </div>
    ),
    getValue: (row) => row.name,
    searchValue: (row) => [row.name, row.description, row.material].filter(Boolean).join(' '),
  },
  { key: 'style', label: 'Style / Group / Sub', width: '14%', render: (row) => styleGroupLabel(row) || '-', getValue: styleGroupLabel },
  { key: 'category', label: 'Category', width: '11%', render: (row) => row.category ?? '-', getValue: (row) => row.category ?? '' },
  { key: 'colour', label: 'Colour', width: '10%', render: (row) => row.colour ?? '-', getValue: (row) => row.colour ?? '' },
  { key: 'size', label: 'Size (mm)', width: '12%', render: (row) => row.size ?? '-', getValue: (row) => row.size ?? '' },
  {
    key: 'qty', label: 'Qty', width: '5%', align: 'right', filterType: 'number',
    render: (row) => (
      <span className={row.qty === 0 ? 'rounded-full bg-err-soft px-2 py-0.5 font-semibold text-err' : undefined}>{fmtQty(row.qty)}</span>
    ),
    getValue: (row) => row.qty, numberValue: (row) => row.qty, exportFormat: 'number',
  },
  {
    key: 'poQty', label: 'PO qty', width: '6%', align: 'right', filterType: 'number',
    render: (row) => fmtQty(row.poQty), getValue: (row) => row.poQty, numberValue: (row) => row.poQty, exportFormat: 'number',
  },
  { key: 'poEta', label: 'ETA', width: '6%', render: (row) => row.poEta ?? 'None', getValue: (row) => row.poEta ?? '' },
  {
    key: 'rrp', label: 'RRP (RM)', width: '5%', align: 'right',
    render: (row) => (row.rrpRm == null ? '-' : row.rrpRm.toLocaleString('en-MY')), getValue: (row) => row.rrpRm, exportFormat: 'number',
  },
  {
    key: 'modified', label: 'Modified', width: '7%', filterType: 'date',
    render: (row) => row.lastModified ?? '-', getValue: (row) => row.lastModified ?? '', dateValue: (row) => row.lastModified,
  },
];

export function HinlimStock() {
  const stockQuery = useQuery({
    queryKey: ['hinlim-stock'],
    queryFn: () => authedFetch<HinlimStockResponse>('/hinlim-stock'),
    staleTime: HINLIM_STOCK_STALE_MS,
  });
  const [filteredRows, setFilteredRows] = useState<HinlimStockRow[] | null>(null);
  const allRows = stockQuery.data?.rows ?? [];
  const rowsOnScreen = filteredRows ?? allRows;
  const zeroStockNoPoCount = rowsOnScreen.filter((row) => !row.qty && !row.poQty).length;
  const isLoadingFigures = stockQuery.isLoading;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        eyebrow="Planning"
        title="Hinlim stock status"
        description="Hin Lim's stock for the items we buy from them, read live from their API. View only: nothing here feeds MRP, sales orders or purchase orders."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {stockQuery.data && (
              <span className="text-xs text-ink-muted">Last synced {fmtDateTime(stockQuery.data.fetchedAt)}</span>
            )}
            <Button
              type="button"
              variant="secondary"
              icon={<RefreshCw size={14} strokeWidth={1.75} />}
              disabled={stockQuery.isFetching}
              onClick={() => { void stockQuery.refetch(); }}
            >
              {stockQuery.isFetching ? 'Refreshing' : 'Refresh'}
            </Button>
          </div>
        }
      />
      <div className={STAT_GRID}>
        <StatCard label="Items" value={String(rowsOnScreen.length)} pending={isLoadingFigures} />
        <StatCard label="Qty on hand" value={fmtQty(sumQty(rowsOnScreen, (row) => row.qty))} pending={isLoadingFigures} />
        <StatCard label="PO qty incoming" value={fmtQty(sumQty(rowsOnScreen, (row) => row.poQty))} pending={isLoadingFigures} />
        <StatCard label="Zero stock, no PO" value={String(zeroStockNoPoCount)} pending={isLoadingFigures} />
      </div>
      {stockQuery.isError ? (
        <div className="text-sm text-err">
          {stockQuery.error instanceof Error ? stockQuery.error.message : 'Hinlim stock did not load.'} Press Refresh to try again.
        </div>
      ) : (
        <DataTable<HinlimStockRow>
          tableId="hinlim-stock"
          exportName="hinlim-stock"
          exportXlsx
          columns={HINLIM_COLUMNS}
          rows={allRows}
          loading={stockQuery.isLoading}
          clientSearch={{ placeholder: 'Search name, Id, description or material' }}
          emptyLabel={stockQuery.isLoading ? 'Asking Hin Lim for stock…' : 'No Hin Lim items to show.'}
          getRowKey={(row) => row.hinlimId}
          onFilteredRowsChange={setFilteredRows}
        />
      )}
    </div>
  );
}
