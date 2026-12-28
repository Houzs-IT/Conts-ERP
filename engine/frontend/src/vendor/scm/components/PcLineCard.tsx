import { Trash2 } from 'lucide-react';
import type { MfgProductRow, MaintenanceConfig } from '../lib/mfg-products-queries';
import { mfgCategoryLabel } from '../lib/mfg-products-queries';
import type { BindingRow, MaterialKind } from '../lib/suppliers-queries';
import type { FabricLite } from '../lib/fabric-queries';
import type { Warehouse } from '../lib/inventory-queries';
import { PcVariantEditor } from './PcVariantEditor';
import { MoneyInput } from './MoneyInput';
import { NumberInput } from './NumberInput';
import { DiscountInput } from './DiscountInput';
import styles from '../../../pages/scm-v2/SalesOrderDetail.module.css';
import { DateField } from "./DateField";
import { showsVariantEditor } from '../lib/variant-editor-groups';

import { fmtMoneySen } from '../../../vendor/shared/format';
const ICON = { size: 16, strokeWidth: 1.75 } as const;

const fmtRm = (centi: number | null | undefined, currency = 'MYR'): string => {
  const v = centi ?? 0;
  return fmtMoneySen(v, currency);
};

export type PcLineDraft = {
  rid: string;
  bindingId?: string;
  materialKind: MaterialKind;
  itemCode: string;
  materialName: string;
  supplierSku?: string;
  qty: number;
  unitPriceSen: number;
  discountSen?: number;
  deliveryDate?: string;
  supplierDeliveryDate2?: string;
  supplierDeliveryDate3?: string;
  supplierDeliveryDate4?: string;
  warehouseId?: string;
  category?: string;
  variants: Record<string, unknown>;
  priceTouched?: boolean;
};

export const emptyPcLine = (): PcLineDraft => ({
  rid: `l${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  materialKind: 'mfg_product',
  itemCode: '',
  materialName: '',
  qty: 1,
  unitPriceSen: 0,
  variants: {},
});

export const PcLineCard = ({
  index,
  line,
  currency,
  supplierId,
  bindings,
  allSkus,
  warehouses,
  maint,
  fabrics,
  onChange,
  onPickBinding,
  onSetVariant,
  onPendingItemPick,
  onRemove,
  disabled = false,
  identityReadOnly = false,
}: {
  index: number;
  line: PcLineDraft;
  currency: string;
  supplierId: string;
  bindings: BindingRow[];
  allSkus: MfgProductRow[];
  warehouses: Warehouse[];
  maint: MaintenanceConfig | null;
  fabrics: FabricLite[];
  onChange: (patch: Partial<PcLineDraft>) => void;
  onPickBinding: (b: BindingRow) => void;
  onSetVariant: (k: string, v: unknown) => void;
  onPendingItemPick: (code: string | null) => void;
  onRemove: () => void;
  disabled?: boolean;
  identityReadOnly?: boolean;
}) => {
  const l = line;
  const lineTotalSen = Math.max(0, l.qty * l.unitPriceSen - (l.discountSen ?? 0));
  const categoryLabel = l.category?.toUpperCase() ?? 'UNSET';
  const showVariants = showsVariantEditor(l.category) && Boolean(maint);
  const identityLocked = disabled || identityReadOnly;

  return (
    <div
      style={{
        background: 'var(--c-paper)',
        border: '1px solid var(--line)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--space-4)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-3)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <span style={{
            fontFamily: 'var(--font-button)',
            fontSize: 'var(--fs-12)',
            fontWeight: 700,
            letterSpacing: '0.10em',
            color: 'var(--fg-muted)',
          }}>
            LINE {index + 1}
          </span>
          {l.category && (
            <span style={{
              fontFamily: 'var(--font-button)',
              fontSize: 'var(--fs-11)',
              fontWeight: 700,
              letterSpacing: '0.10em',
              padding: '2px 8px',
              borderRadius: 'var(--radius-pill)',
              background: 'rgba(166, 71, 30, 0.12)',
              color: 'var(--c-burnt)',
            }}>
              {categoryLabel}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
          <span className={styles.previewPrice}>{fmtRm(lineTotalSen, currency)}</span>
          {!disabled && (
            <button
              type="button"
              onClick={onRemove}
              title="Remove line"
              style={{
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--c-festive-b, #B8331F)',
                padding: 4,
                display: 'inline-flex',
              }}
            >
              <Trash2 {...ICON} />
            </button>
          )}
        </div>
      </div>

      <div className={styles.formGrid2}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Item Code (Internal)</span>
          <input
            type="text"
            list={`pc-bindings-${l.rid}`}
            value={l.itemCode}
            disabled={identityLocked}
            onChange={(e) => {
              const code = e.target.value;
              const match = supplierId
                ? bindings.find((b) => b.item_code === code)
                : undefined;
              if (match) { onPickBinding(match); return; }
              const sku = allSkus.find((p) => p.code === code);
              onChange({
                itemCode: code,
                materialName: sku?.name ?? l.materialName,
                bindingId: undefined,
                category: sku?.category.toLowerCase() ?? l.category,
              });
              if (!supplierId) onPendingItemPick(code || null);
            }}
            placeholder="Type or pick our internal SKU…"
            className={styles.fieldInput}
            style={{ fontFamily: 'var(--font-mono)' }}
          />
          <datalist id={`pc-bindings-${l.rid}`}>
            {supplierId && bindings.length > 0
              ? bindings.map((b) => (
                  <option key={b.id} value={b.item_code}>
                    {b.material_name} · {b.supplier_sku} · {fmtRm(b.unit_price_sen, b.currency)}
                  </option>
                ))
              : allSkus.map((p) => (
                  <option key={p.id} value={p.code}>
                    {p.name} · {mfgCategoryLabel(p.category)}
                  </option>
                ))
            }
          </datalist>
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Supplier SKU</span>
          <input
            type="text"
            list={`pc-supplier-skus-${l.rid}`}
            value={l.supplierSku ?? ''}
            disabled={identityLocked}
            onChange={(e) => {
              const sku = e.target.value;
              if (supplierId) {
                const match = bindings.find((b) => b.supplier_sku === sku);
                if (match) {
                  onPickBinding(match);
                } else {
                  onChange({ supplierSku: sku });
                }
              } else {
                onChange({ supplierSku: sku });
              }
            }}
            placeholder={supplierId
              ? 'Type or pick supplier’s code…'
              : 'Pick a supplier first to enable picker'}
            className={styles.fieldInput}
            style={{ fontFamily: 'var(--font-mono)' }}
          />
          <datalist id={`pc-supplier-skus-${l.rid}`}>
            {supplierId && bindings.map((b) => (
              <option key={b.id} value={b.supplier_sku || ''}>
                {b.item_code} · {b.material_name} · {fmtRm(b.unit_price_sen, b.currency)}
              </option>
            ))}
          </datalist>
        </label>
      </div>

      <label className={styles.field}>
        <span className={styles.fieldLabel}>Description</span>
        <input
          type="text"
          value={l.materialName}
          disabled={identityLocked}
          onChange={(e) => onChange({ materialName: e.target.value })}
          placeholder="(auto-filled if bound — editable for one-off purchases)"
          className={styles.fieldInput}
        />
      </label>

      {showVariants && (
        <div style={{
          background: 'var(--c-cream)',
          border: '1px solid var(--line)',
          borderRadius: 'var(--radius-md)',
          padding: 'var(--space-3)',
        }}>
          <div style={{
            fontFamily: 'var(--font-button)',
            fontSize: 'var(--fs-11)',
            fontWeight: 700,
            letterSpacing: '0.16em',
            textTransform: 'uppercase',
            color: 'var(--fg-muted)',
            marginBottom: 'var(--space-2)',
          }}>
            {mfgCategoryLabel(l.category)} Variants
          </div>

          <PcVariantEditor
            category={l.category ?? ''}
            variants={l.variants}
            onChange={onSetVariant}
            fabrics={fabrics}
            maint={maint!}
            disabled={disabled}
            sourceLinked={identityReadOnly}
            sourceLabel="Purchase Consignment Order"
          />
        </div>
      )}

      <div className={styles.formGrid4} style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Qty</span>
          <NumberInput
            value={l.qty}
            sign="unsigned"
            decimal={false}
            disabled={disabled}
            onValueChange={(n) => onChange({ qty: n ?? 0 })}
            className={styles.fieldInput}
            style={{ textAlign: 'right' }}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Unit Price ({currency})</span>
          <MoneyInput
            bare
            valueSen={l.unitPriceSen}
            disabled={disabled}
            onCommit={(sen) => onChange({ unitPriceSen: sen ?? 0, priceTouched: true })}
            inputClassName={styles.fieldInput}
            selectOnFocus
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Discount ({currency})</span>
          <DiscountInput
            bare
            valueSen={l.discountSen ?? 0}
            baseSen={l.qty * l.unitPriceSen}
            disabled={disabled}
            onCommit={(sen) => onChange({ discountSen: sen ?? 0 })}
            inputClassName={styles.fieldInput}
            selectOnFocus
            currency={currency}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Delivery Date</span>
          <DateField
            fullWidth
            value={l.deliveryDate ?? ''}
            disabled={disabled}
            onChange={(iso) => onChange({ deliveryDate: iso })}
            className={styles.fieldInput}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Ship-to Location</span>
          <select
            value={l.warehouseId ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ warehouseId: e.target.value })}
            className={styles.fieldInput}
          >
            <option value="">— Inherit Purchase Location —</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.code}</option>
            ))}
          </select>
        </label>
      </div>

      <div className={styles.formGrid4} style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Supplier Date 2</span>
          <DateField
            fullWidth
            value={l.supplierDeliveryDate2 ?? ''}
            disabled={disabled}
            onChange={(iso) => onChange({ supplierDeliveryDate2: iso })}
            className={styles.fieldInput}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Supplier Date 3</span>
          <DateField
            fullWidth
            value={l.supplierDeliveryDate3 ?? ''}
            disabled={disabled}
            onChange={(iso) => onChange({ supplierDeliveryDate3: iso })}
            className={styles.fieldInput}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Supplier Date 4</span>
          <DateField
            fullWidth
            value={l.supplierDeliveryDate4 ?? ''}
            disabled={disabled}
            onChange={(iso) => onChange({ supplierDeliveryDate4: iso })}
            className={styles.fieldInput}
          />
        </label>
      </div>
    </div>
  );
};
