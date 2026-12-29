import type { ReactNode } from 'react';
import { fmtQty } from '@2990s/shared';
import type { Column } from '../../components/DataTable';
import { ledgerMismatchNote } from '../../conts/stockMarks';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import type { InventoryProductTotal } from '../../vendor/scm/lib/inventory-queries';
import { fmtAgeDays, isSizeSearchHit, ownedQtyOf, type BalanceRow, type StockView } from './inventory-items';
import styles from './Inventory.module.css';

type CellValue = string | number | boolean | null | undefined;

export const LedgerMismatchMark = ({ note }: { note: string }) => {
  const notify = useNotify();
  return (
    <button
      type="button"
      className={styles.numCellNeg}
      title={note}
      aria-label={note}
      onClick={(e) => { e.stopPropagation(); void notify({ title: 'Two stock records disagree', body: note }); }}
      style={{ background: 'none', border: 0, padding: 0, font: 'inherit', cursor: 'help' }}
    >{' ⚠'}</button>
  );
};

const isInactiveWithStock = (sku: InventoryProductTotal): boolean => sku.sku_status === 'INACTIVE' && ownedQtyOf(sku) !== 0;

const InactiveMark = () => <span className="text-[11px] font-semibold text-ink-muted">Inactive</span>;

const sizeName = (sku: InventoryProductTotal): string => sku.size_label ?? sku.item_code;

const SizePills = ({ skus, searchTerm, onDrilldown }: {
  skus: InventoryProductTotal[];
  searchTerm: string;
  onDrilldown: (code: string, name: string) => void;
}) => (
  <span className="flex flex-wrap gap-2">
    {skus.map((sku) => {
      const owned = ownedQtyOf(sku);
      return (
        <span key={sku.item_code} className="inline-flex items-center">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onDrilldown(sku.item_code, sku.product_name); }}
            aria-label={`${sku.product_name}, ${fmtQty(owned)} in stock${isInactiveWithStock(sku) ? ', inactive' : ''}`}
            className={[
              'inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md border px-2 text-[12px] sm:min-h-7',
              owned === 0 ? 'border-dashed border-border text-ink-muted' : 'border-border text-ink',
              isSizeSearchHit(sku, searchTerm) ? 'bg-primary/15 ring-2 ring-primary' : 'bg-surface',
            ].join(' ')}
          >
            {sizeName(sku)}
            <b className="font-bold tabular-nums">{fmtQty(owned)}</b>
            {isInactiveWithStock(sku) && <InactiveMark />}
          </button>
          {sku.ledger_mismatch && <LedgerMismatchMark note={ledgerMismatchNote(sku.movement_qty ?? 0, owned + (sku.held_qty ?? 0))} />}
        </span>
      );
    })}
  </span>
);

const PER_SIZE_FILTERS: Partial<Record<string, (sku: InventoryProductTotal) => boolean>> = {
  consignment: (sku) => (sku.held_qty ?? 0) > 0,
  incoming: (sku) => sku.incoming_qty > 0,
  committed: (sku) => sku.committed_scheduled > 0,
  available: (sku) => sku.available_qty !== 0,
  unscheduled: (sku) => sku.unscheduled_qty > 0,
  surplus: (sku) => sku.surplus_qty !== 0,
  deadstock: (sku) => (sku.sellable_surplus_qty ?? sku.surplus_qty) > 0,
};

const sortValueOfSizes = (values: CellValue[]): CellValue => {
  const numbers = values.filter((value): value is number => typeof value === 'number');
  if (numbers.length > 0) return numbers.reduce((peak, value) => (Math.abs(value) > Math.abs(peak) ? value : peak), 0);
  return values.filter((value): value is string => typeof value === 'string' && value !== '').sort().at(0) ?? '';
};

const PaintCell = ({ column, sizeSkus }: { column: Column<InventoryProductTotal>; sizeSkus: InventoryProductTotal[] }) => {
  const hasSomething = PER_SIZE_FILTERS[column.key];
  const listed = hasSomething ? sizeSkus.filter(hasSomething) : [];
  if (listed.length === 0) return <span className={styles.numCellZero}>—</span>;
  return (
    <span className="inline-flex flex-wrap justify-end gap-x-3 gap-y-1">
      {listed.map((sku) => (
        <span key={sku.item_code} className="whitespace-nowrap">
          <span className={styles.numCellZero}>{sizeName(sku)} </span>
          {column.render(sku)}
        </span>
      ))}
    </span>
  );
};

const withStockBeforeCategory = (columns: Column<InventoryProductTotal>[]): Column<InventoryProductTotal>[] => {
  const stock = columns.filter((column) => column.key === 'stock');
  const others = columns.filter((column) => column.key !== 'stock');
  const categoryIndex = others.findIndex((column) => column.key === 'category');
  return [...others.slice(0, categoryIndex), ...stock, ...others.slice(categoryIndex)];
};

export const withPaintRows = (
  columns: Column<InventoryProductTotal>[],
  { searchTerm, onDrilldown }: { searchTerm: string; onDrilldown: (code: string, name: string) => void },
): Column<BalanceRow>[] =>
  withStockBeforeCategory(columns).map((column) => {
    const renderPaint = (row: BalanceRow, sizeSkus: InventoryProductTotal[]): ReactNode => {
      switch (column.key) {
        case 'code':
          return <span className={styles.codeChip}>{row.item_code}</span>;
        case 'desc':
        case 'category':
          return column.render(row);
        case 'stock':
          return <SizePills skus={sizeSkus} searchTerm={searchTerm} onDrilldown={onDrilldown} />;
        case 'value':
          return column.render(row);
        case 'age': {
          const oldest = sizeSkus.flatMap((sku) => sku.oldest_lot_at ?? []).sort().at(0) ?? null;
          return <span className={styles.numCellZero} title={oldest ?? undefined}>{fmtAgeDays(oldest)}</span>;
        }
        default:
          return <PaintCell column={column} sizeSkus={sizeSkus} />;
      }
    };
    const paintValue = (row: BalanceRow, sizeSkus: InventoryProductTotal[]): CellValue => {
      if (column.key === 'code' || column.key === 'desc' || column.key === 'category' || column.key === 'value') return column.getValue?.(row);
      if (column.key === 'unitCost') return 0;
      return sortValueOfSizes(sizeSkus.map((sku) => column.getValue?.(sku)));
    };
    return {
      ...column,
      ...(column.key === 'stock' ? { label: 'Stock by size', exportLabel: column.label, width: '260px', shouldKeepWidth: true, align: 'left' as const } : {}),
      render: (row) => (row.sizeSkus ? renderPaint(row, row.sizeSkus) : column.render(row)),
      getValue: (row) => (row.sizeSkus ? paintValue(row, row.sizeSkus) : column.getValue?.(row)),
      getFilterValues: (row) =>
        (row.sizeSkus ?? [row]).map((sku) => {
          const value = column.getValue?.(sku);
          return typeof value === 'boolean' ? String(value) : value;
        }),
      ...(column.key === 'value' ? { exportFormat: 'money' as const } : {}),
    };
  });

const SIZE_ROW_SKIPPED_COLUMNS = new Set(['code', 'desc', 'category']);

export const PaintSizeRows = ({ sizeSkus, columns, searchTerm, onDrilldown }: {
  sizeSkus: InventoryProductTotal[];
  columns: Column<InventoryProductTotal>[];
  searchTerm: string;
  onDrilldown: (code: string, name: string) => void;
}) => {
  const codeColumn = columns.find((column) => column.key === 'code');
  return (
    <ul className="divide-y divide-border-subtle [contain:inline-size]">
      {sizeSkus.map((sku) => (
        <li
          key={sku.item_code}
          onClick={() => onDrilldown(sku.item_code, sku.product_name)}
          className={`flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 py-1.5 ${isSizeSearchHit(sku, searchTerm) ? 'bg-primary/10' : ''}`}
        >
          <button
            type="button"
            aria-label={`Open ${sku.product_name}`}
            className="min-h-11 min-w-11 rounded-md border border-border bg-surface px-2 font-bold text-ink"
          >
            {sizeName(sku)}
          </button>
          {codeColumn?.render(sku)}
          {isInactiveWithStock(sku) && <InactiveMark />}
          {columns.filter((column) => !SIZE_ROW_SKIPPED_COLUMNS.has(column.key)).map((column) => (
            <span key={column.key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[12px] text-ink-muted">{column.label}</span>
              {column.render(sku)}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
};

const STOCK_VIEW_CHIPS: { view: StockView; label: string; title?: string }[] = [
  { view: 'inStock', label: 'In stock only' },
  { view: 'all', label: 'All SKUs' },
  { view: 'dead', label: 'Dead stock only', title: 'Show only SKUs with spare stock (Spare > 0), the dead-stock candidates.' },
];

export const StockViewChips = ({ view, onChange }: { view: StockView; onChange: (next: StockView) => void }) => (
  <div className={styles.warehouseChips} style={{ marginTop: 'var(--space-3)' }} role="group" aria-label="Show">
    {STOCK_VIEW_CHIPS.map((chip) => (
      <button
        key={chip.view}
        type="button"
        className={`${styles.chip} min-h-11 sm:min-h-0`}
        aria-pressed={view === chip.view}
        data-active={view === chip.view}
        title={chip.title}
        onClick={() => onChange(chip.view)}
      >
        {chip.label}
      </button>
    ))}
  </div>
);
