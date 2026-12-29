import { useMemo, useState } from 'react';
import { groupSkusByItem, stockItemReader } from '../../vendor/scm/lib/sku-items';
import { useInventoryProductTotals, type InventoryProductTotal } from '../../vendor/scm/lib/inventory-queries';

export type BalanceRow = InventoryProductTotal & { rowKey: string; sizeSkus?: InventoryProductTotal[] };

export type StockView = 'inStock' | 'all' | 'dead';

export const fmtAgeDays = (iso: string | null): string => {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const days = Math.floor(ms / 86_400_000);
  return days === 0 ? 'today' : `${days}d`;
};

export const ownedQtyOf = (sku: InventoryProductTotal): number => sku.owned_qty ?? sku.total_qty;

const hasStockActivity = (sku: InventoryProductTotal): boolean =>
  sku.total_qty !== 0 ||
  ownedQtyOf(sku) !== 0 ||
  (sku.held_qty ?? 0) !== 0 ||
  sku.incoming_qty > 0 ||
  sku.committed_scheduled > 0 ||
  sku.unscheduled_qty > 0 ||
  Boolean(sku.ledger_mismatch);

const hasIdleStock = (sku: InventoryProductTotal): boolean => (sku.sellable_surplus_qty ?? sku.surplus_qty) > 0;

export const isSizeSearchHit = (sku: InventoryProductTotal, term: string): boolean => {
  const needle = term.trim().toLowerCase();
  const holdsNeedle = (text: string): boolean => text.toLowerCase().includes(needle);
  return needle !== '' &&
    holdsNeedle(`${sku.item_code} ${sku.product_name}`) &&
    !holdsNeedle(`${sku.parent_code ?? ''} ${sku.parent_name ?? ''}`);
};

const toSkuRow = (sku: InventoryProductTotal): BalanceRow => ({ ...sku, rowKey: sku.item_code });

export const skuRowsOf = (row: BalanceRow): BalanceRow[] => row.sizeSkus?.map(toSkuRow) ?? [row];

export const toBalanceRows = (skus: readonly InventoryProductTotal[], view: StockView): BalanceRow[] =>
  groupSkusByItem(view === 'dead' ? skus.filter(hasIdleStock) : skus, stockItemReader)
    .flatMap((group): BalanceRow[] => {
      const { parentCode, parentName, skus: sizeSkus } = group;
      if (parentCode === null) return sizeSkus.map(toSkuRow);
      return [{
        ...sizeSkus[0],
        rowKey: `item:${group.key}`,
        item_code: parentCode,
        product_name: parentName ?? sizeSkus[0].product_name,
        total_value_sen: sizeSkus.reduce((sum, sku) => sum + sku.total_value_sen, 0),
        incoming_pos: [],
        sizeSkus,
      }];
    })
    .filter((row) => view !== 'inStock' || (row.sizeSkus ?? [row]).some(hasStockActivity));

export const useBalanceItems = ({ rows, isStale, requestTerm, category, warehouseId }: {
  rows: InventoryProductTotal[];
  isStale: boolean;
  requestTerm: string;
  category: string;
  warehouseId: string | null;
}) => {
  const sizePool = useInventoryProductTotals({
    category: category === 'all' ? undefined : category,
    warehouseId: warehouseId ?? undefined,
  });
  const isSearch = requestTerm.trim() !== '';
  const isPoolPending = isSearch && (sizePool.isLoading || sizePool.isPlaceholderData);
  const [stockView, setStockView] = useState<StockView>('inStock');
  const baseRows = useMemo(() => (isStale || isPoolPending ? [] : rows), [isStale, isPoolPending, rows]);
  const visibleRows = useMemo(
    () => (stockView === 'dead' ? baseRows.filter(hasIdleStock) : baseRows),
    [stockView, baseRows],
  );
  const itemRows = useMemo(() => {
    const matchedKeys = new Set(baseRows.map((sku) => stockItemReader.key(sku)));
    const withSiblings = isSearch && sizePool.data
      ? sizePool.data.filter((sku) => matchedKeys.has(stockItemReader.key(sku)))
      : baseRows;
    return toBalanceRows(withSiblings, stockView);
  }, [baseRows, isSearch, sizePool.data, stockView]);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const toggleExpanded = (rowKey: string) => setExpandedKeys((previous) => {
    const next = new Set(previous);
    if (!next.delete(rowKey)) next.add(rowKey);
    return next;
  });
  return { stockView, setStockView, visibleRows, itemRows, isPoolPending, expandedKeys, setExpandedKeys, toggleExpanded };
};
