/* Columns and small cells of the renovation SKU Master: photo, code, name,
   group, sub-category, unit, main supplier (the default PO party) and status.
   Photos are optional (owner, 20 Oct 2026): a SKU with none shows a blank thumb. */
import { skuBrandingLabel } from '../../../vendor/scm/lib/mfg-products-queries';
import { costMarker } from '../costMarker';
import { ImageOff } from 'lucide-react';
import type { Column } from '../../../components/DataTable';
import { resolveApiAssetUrl } from '../../../components/scm/PhotoGallery';
import type { MfgProductRow } from '../../../vendor/scm/lib/mfg-products-queries';
import { categoryGroupOf } from '../../../vendor/shared/renovation-catalog';
import { mfgCategoryLabel } from '../../../vendor/shared/product-categories';
import { fmtSen } from '../../../vendor/shared/format';
import type { SkuItemGroup } from '../../../vendor/scm/lib/sku-items';

export type SkuItem = SkuItemGroup<MfgProductRow>;

export const TIN_SIZE_HINT = 'Write the size as a number then L, for example 5L.';

export const parseTinSize = (typed: string): string | null => {
  const size = typed.trim().toUpperCase();
  return /^\d+(\.\d+)?L$/.test(size) ? size : null;
};

export const isGroupedItem = (item: SkuItem): boolean => item.parentCode !== null;
export const sizeOf = (sku: MfgProductRow): string => sku.size_label || sku.code;
export const itemCodeOf = (item: SkuItem): string => item.parentCode ?? item.skus[0].code;
export const itemNameOf = (item: SkuItem): string => item.parentName ?? item.skus[0].name;

export const groupLabel = (row: Pick<MfgProductRow, 'category' | 'category_group'>): string => {
  const g = row.category_group ?? categoryGroupOf(row.category);
  return mfgCategoryLabel(g ?? (row.category as string | null | undefined));
};

export function SkuStatusBadge({ row }: { row: MfgProductRow }) {
  if (row.status === 'ACTIVE') {
    return <span className="inline-flex rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-primary">Active</span>;
  }
  return <span className="inline-flex rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">Inactive</span>;
}

export function SkuItemStatusBadge({ item }: { item: SkuItem }) {
  const activeCount = item.skus.filter((sku) => sku.status === 'ACTIVE').length;
  if (activeCount > 0 && activeCount < item.skus.length) {
    return <span className="inline-flex whitespace-nowrap rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-primary">{activeCount} of {item.skus.length} active</span>;
  }
  return <SkuStatusBadge row={item.skus[0]} />;
}

export function SizeButton({ sku, isSearchHit = false, onOpen }: { sku: MfgProductRow; isSearchHit?: boolean; onOpen: (sku: MfgProductRow) => void }) {
  const isActive = sku.status === 'ACTIVE';
  const tone = isSearchHit ? 'border-primary bg-primary-soft text-primary' : 'border-border bg-surface';
  return (
    <button
      type="button"
      aria-label={`Open ${sku.name}${isActive ? '' : ', inactive'}`}
      title={isActive ? undefined : 'Inactive'}
      onClick={(event) => { event.stopPropagation(); onOpen(sku); }}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-2 text-[12px] font-semibold sm:min-h-7 sm:min-w-9 ${tone} ${isActive ? '' : 'border-dashed text-ink-muted line-through'}`}
    >
      {sizeOf(sku)}
    </button>
  );
}

export function SkuThumb({ row, size = 40 }: { row: MfgProductRow; size?: number }) {
  const src = row.primaryThumbUrl ?? row.primaryPhotoUrl;
  const box = { width: size, height: size };
  if (!src) {
    return (
      <span
        style={box}
        title="No photo"
        className="inline-flex items-center justify-center rounded border border-border bg-surface-2 text-ink-muted"
      >
        <ImageOff size={14} strokeWidth={1.75} />
      </span>
    );
  }
  return <img src={resolveApiAssetUrl(src)} alt="" loading="lazy" style={box} className="rounded border border-border object-cover" />;
}

/* Export and Copy write the stored codes under the importer's own headings, so
   the exported sheet goes straight back in through Import SKUs unchanged. */
export function renovationSkuColumns(opts: {
  showCost: boolean;
  subLabel: (code: string | null | undefined) => string;
  uomPrint: (code: string | null | undefined) => string;
}): Column<MfgProductRow>[] {
  const { subLabel, uomPrint } = opts;
  const cols: Column<MfgProductRow>[] = [
    { key: 'photo', label: 'Photo', width: '76px', className: 'text-clip', disableSort: true, disableFilter: true, render: (r) => <SkuThumb row={r} /> },
    { key: 'code', label: 'Code', exportLabel: 'code', width: '150px', getValue: (r) => r.code, render: (r) => <span className="font-money text-[13px]">{r.code}</span> },
    { key: 'name', label: 'Name', exportLabel: 'name', width: '260px', getValue: (r) => r.name, render: (r) => <span className="text-[13px]">{r.name}</span> },
    { key: 'group', label: 'Group', exportLabel: 'category', exportValue: (r) => r.category, width: '120px', getValue: (r) => groupLabel(r), render: (r) => groupLabel(r) },
    { key: 'sub', label: 'Sub-category', exportLabel: 'sub_category', exportValue: (r) => r.sub_category ?? '', width: '170px', getValue: (r) => subLabel(r.sub_category), render: (r) => subLabel(r.sub_category) || <span className="text-ink-muted">—</span> },
    { key: 'company', label: 'Branding', exportLabel: 'company_branding', exportValue: (r) => skuBrandingLabel(r.companySide), width: '130px', getValue: (r) => skuBrandingLabel(r.companySide), render: (r) => skuBrandingLabel(r.companySide) },
    { key: 'uom', label: 'UOM', exportLabel: 'uom', exportValue: (r) => r.uom ?? 'UNIT', width: '90px', getValue: (r) => uomPrint(r.uom ?? 'UNIT'), render: (r) => uomPrint(r.uom ?? 'UNIT') },
    {
      key: 'main',
      label: 'Main supplier',
      width: '200px',
      getValue: (r) => r.mainSupplierName ?? '',
      render: (r) =>
        r.mainSupplierName ? (
          <span className="text-[13px]">
            {r.mainSupplierName}
            {(r.supplierCount ?? 0) > 1 && <span className="text-ink-muted"> +{(r.supplierCount ?? 1) - 1}</span>}
          </span>
        ) : (r.supplierCount ?? 0) > 1 ? (
          <span className="text-[12px] text-amber-700">{r.supplierCount} suppliers, none main</span>
        ) : (
          <span className="text-[12px] text-ink-muted">No supplier</span>
        ),
    },
  ];
  if (opts.showCost) {
    cols.push({
      key: 'cost',
      label: 'Main cost',
      width: '110px',
      align: 'right',
      getValue: (r) => r.mainCostSen ?? null,
      render: (r) => (
        <span className="whitespace-nowrap">
          {r.mainCostSen != null ? fmtSen(r.mainCostSen) : <span className="text-ink-muted">—</span>}
          {/* The main supplier's price is the cost: green when it is set. A client-supplied item costs us nothing. */}
          {r.mainSupplierName !== 'Customer' && costMarker((r.mainCostSen ?? 0) > 0 ? 'ok' : 'empty')}
        </span>
      ),
    });
  }
  cols.push({
    key: 'status',
    label: 'Status',
    exportLabel: 'status',
    exportValue: (r) => r.status,
    width: '110px',
    getValue: (r) => (r.status === 'ACTIVE' ? 'Active' : 'Inactive'),
    render: (r) => <SkuStatusBadge row={r} />,
  });
  cols.push(
    { key: 'base_model', label: 'base_model', getValue: (sku) => sku.base_model ?? '', render: (sku) => sku.base_model },
    { key: 'size_label', label: 'size_label', getValue: (sku) => sku.size_label ?? '', render: (sku) => sku.size_label },
  );
  return cols;
}

const EXPORT_ONLY_KEYS = new Set(['base_model', 'size_label']);

const isSearchHitSize = (item: SkuItem, sku: MfgProductRow, searchTerm: string): boolean => {
  const wanted = searchTerm.toLowerCase();
  if (!wanted || `${itemCodeOf(item)} ${itemNameOf(item)}`.toLowerCase().includes(wanted)) return false;
  return `${sku.code} ${sku.name}`.toLowerCase().includes(wanted);
};

function ItemCost({ item }: { item: SkuItem }) {
  const costs = item.skus.map((sku) => sku.mainCostSen ?? 0).filter((cost) => cost > 0);
  const low = Math.min(...costs);
  const high = Math.max(...costs);
  const gapCount = item.skus.length - costs.length;
  const isCustomerSupplied = item.skus.every((sku) => sku.mainSupplierName === 'Customer');
  return (
    <span className="whitespace-nowrap">
      {low === high ? fmtSen(low) : `${fmtSen(low)} to ${fmtSen(high)}`}
      {!isCustomerSupplied && (gapCount === 0 ? costMarker('ok') : (
        <span className="ml-1 rounded border border-err px-1 align-middle text-[10px] font-bold text-err">{gapCount} gap{gapCount === 1 ? '' : 's'}</span>
      ))}
    </span>
  );
}

export function renovationItemColumns(opts: {
  showCost: boolean;
  subLabel: (code: string | null | undefined) => string;
  uomPrint: (code: string | null | undefined) => string;
  searchTerm: string;
  onOpenSize: (sku: MfgProductRow) => void;
}): Column<SkuItem>[] {
  const itemColumns = renovationSkuColumns(opts)
    .filter((column) => !EXPORT_ONLY_KEYS.has(column.key))
    .map((column): Column<SkuItem> => {
      const distinctValues = (item: SkuItem) => [...new Set(item.skus.map((sku) => column.getValue?.(sku) ?? ''))];
      const shared: Column<SkuItem> = {
        key: column.key,
        label: column.label,
        width: column.width,
        align: column.align,
        className: column.className,
        disableSort: column.disableSort,
        disableFilter: column.disableFilter,
        getValue: column.getValue && ((item) => distinctValues(item).join(', ')),
        render: (item) => {
          return distinctValues(item).length > 1 ? <span className="text-[13px]">{distinctValues(item).filter(Boolean).join(', ')}</span> : column.render(item.skus[0]);
        },
      };
      if (column.key === 'photo') return { ...shared, render: (item) => <SkuThumb row={item.skus[0]} /> };
      if (column.key === 'code') return { ...shared, getValue: itemCodeOf, render: (item) => <span className="font-money text-[13px]">{itemCodeOf(item)}</span> };
      if (column.key === 'name') return { ...shared, getValue: itemNameOf, render: (item) => <span className="text-[13px]">{itemNameOf(item)}</span> };
      if (column.key === 'cost') {
        return {
          ...shared,
          getValue: (item) => Math.min(...item.skus.map((sku) => sku.mainCostSen ?? 0)),
          render: (item) => (item.skus.length > 1 && item.skus.some((sku) => (sku.mainCostSen ?? 0) > 0) ? <ItemCost item={item} /> : column.render(item.skus[0])),
        };
      }
      if (column.key === 'status') {
        return {
          ...shared,
          getValue: (item) => {
            const activeCount = item.skus.filter((sku) => sku.status === 'ACTIVE').length;
            if (activeCount === 0) return 'Inactive';
            return activeCount === item.skus.length ? 'Active' : `${activeCount} of ${item.skus.length} active`;
          },
          render: (item) => <SkuItemStatusBadge item={item} />,
        };
      }
      return shared;
    });
  const sizes: Column<SkuItem> = {
    key: 'sizes',
    label: 'Sizes',
    width: '230px',
    shouldKeepWidth: true,
    disableSort: true,
    getValue: (item) => (isGroupedItem(item) ? item.skus.map(sizeOf).join(', ') : 'One size'),
    render: (item) => (isGroupedItem(item) ? (
      <span className="flex flex-wrap gap-2">
        {item.skus.map((sku) => <SizeButton key={sku.id} sku={sku} isSearchHit={isSearchHitSize(item, sku, opts.searchTerm)} onOpen={opts.onOpenSize} />)}
      </span>
    ) : <span className="text-[12px] text-ink-muted">One size</span>),
  };
  const afterName = itemColumns.findIndex((column) => column.key === 'name') + 1;
  return [...itemColumns.slice(0, afterName), sizes, ...itemColumns.slice(afterName)];
}
