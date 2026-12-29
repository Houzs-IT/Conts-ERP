import { useMemo, useState, type ReactElement } from 'react';
import { ItemPickerDialog, type ItemPickerMode, type ItemPickerQuery, type ItemPickerRow } from './ItemPickerDialog';
import { useMfgProductSearch, type MfgProductRow } from '../lib/mfg-products-queries';
import { useCategoryOptions } from '../lib/renovation-catalog-queries';
import { useDebouncedValue } from '../lib/hooks';

/* The Select items window over the whole SKU list (27 Dec 2026). The server finds what matches the typed text and the
   category and answers the first 50 in code order, so the screen no longer waits for every SKU (18,000, read 1,000 at
   a time) before the window can open. Nothing typed shows the first 50. */

const NO_PRODUCTS: MfgProductRow[] = [];
const SEARCH_PAUSE_MS = 250;

export interface SkuSearchPickerDialogProps {
  title: string;
  subtitle: string;
  mode?: ItemPickerMode;
  currentCode?: string;
  /** Adds each SKU's supplier codes and main cost, and finds a SKU by a supplier's own code (the purchase order). */
  withSuppliers?: boolean;
  /** The row shown for a SKU, or null for one this window must not offer. */
  toRow: (product: MfgProductRow) => ItemPickerRow | null;
  onPick: (product: MfgProductRow) => void;
  onClose: () => void;
}

export function SkuSearchPickerDialog({ title, subtitle, mode = 'add', currentCode, withSuppliers = false, toRow, onPick, onClose }: SkuSearchPickerDialogProps): ReactElement {
  const [query, setQuery] = useState<ItemPickerQuery>({ search: '', category: '' });
  const asked = useDebouncedValue(query, SEARCH_PAUSE_MS);
  const categories = useCategoryOptions();
  const found = useMfgProductSearch({ search: asked.search, category: asked.category, browse: true, withMain: withSuppliers, bySupplierSku: withSuppliers, isGroupedByItem: true });
  const products = found.data?.products ?? NO_PRODUCTS;
  const rows = useMemo(() => products.flatMap((product) => {
    const row = toRow(product);
    if (!row) return [];
    return { ...row, itemKey: product.itemKey, parentCode: product.parentCode, parentName: product.parentName, size: product.size_label };
  }), [products, toRow]);
  const isAnswered = asked.search === query.search && asked.category === query.category && !found.isPlaceholderData && !found.isFetching;

  return (
    <ItemPickerDialog
      mode={mode}
      title={title}
      subtitle={found.isError ? 'The item list could not be loaded. Close this window and try again.' : subtitle}
      currentCode={currentCode}
      rows={rows}
      onQuery={setQuery}
      categories={categories}
      hasMore={found.data?.more === true}
      isSearching={!isAnswered && !found.isError}
      onPick={(row) => {
        const product = products.find((candidate) => candidate.id === row.key);
        if (product) onPick(product);
      }}
      onClose={onClose}
    />
  );
}
