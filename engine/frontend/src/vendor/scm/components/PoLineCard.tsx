import { useState } from 'react';
import { PO_LINE_CONTROL, PO_LINE_IDENTITY_GRID, PO_LINE_PRICING_GRID, PoLineCardBody, PoLineCardFrame, PoLineCategoryBadge, PoLineField, PoLineHeader, PoLineRemoveButton } from './PoLineCardShell';
import type { MfgProductRow, MaintenanceConfig, SpecialAddonRow } from '../lib/mfg-products-queries';
import { useModelAllowedOptionsByCode, mfgCategoryLabel } from '../lib/mfg-products-queries';
import { SpecialOrders } from './SpecialOrders';
import { specialOrderSurface } from '../lib/special-order-surface';
import type { BindingRow, MaterialKind } from '../lib/suppliers-queries';
import { pickableBindings } from '../lib/pickable-bindings';
import { activeOptions, maintPickerValues, restrictPricedToPool, restrictStringsToPool, fmtMoneySen } from '@2990s/shared';
import { fabricOptionLabel, type FabricTrackingRow } from '../lib/fabric-queries';
import { sortByText, sortByNumeric, byText } from '../lib/sort-options';
import type { Warehouse } from '../lib/inventory-queries';
import { MoneyInput } from './MoneyInput';
import { NumberInput } from './NumberInput';
import { DiscountInput } from './DiscountInput';
import { SearchableSelect } from './SearchableSelect';
import { SoLineBinderSelect } from './SoLineBinderSelect';
import styles from '../../../pages/scm-v2/SalesOrderDetail.module.css';
import { DateField } from "./DateField";
import { extraFabricCodesOf, purchaseLineVariantCategory, showsVariantEditor } from '../lib/variant-editor-groups';
import { CurtainExtraFabrics } from './CurtainExtraFabrics';


const fmtRm = (centi: number | null | undefined, currency = 'MYR'): string => {
  const v = centi ?? 0;
  return fmtMoneySen(v, currency);
};

export type PoLineDraft = {
  rid: string;
  bindingId?: string;
  materialKind: MaterialKind;
  itemCode: string;
  materialName: string;
  notes?: string;
  supplierSku?: string;
  qty: number;
  unitPriceSen: number;
  discountSen?: number;
  /** Conts — the total typed in the line's Total box, which a new qty keeps, and the sen of the discount that even it
      out (conts/poLineTotal.ts). Not saved: the PO keeps qty, price and discount. */
  totalSen?: number | null;
  roundingSen?: number;
  deliveryDate?: string;
  supplierDeliveryDate2?: string;
  supplierDeliveryDate3?: string;
  supplierDeliveryDate4?: string;
  warehouseId?: string;
  category?: string;
  variants: Record<string, unknown>;
  priceTouched?: boolean;
  soItemId?: string | null;
  projectId?: number | null;
};

export const emptyPoLine = (): PoLineDraft => ({
  rid: `l${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  materialKind: 'mfg_product',
  itemCode: '',
  materialName: '',
  notes: '',
  qty: 1,
  unitPriceSen: 0,
  variants: {},
});


export const PoLineCard = ({
  index,
  line,
  currency,
  supplierId,
  bindings,
  allSkus,
  warehouses,
  maint,
  fabrics,
  specialsPools,
  onChange,
  onPickBinding,
  onSetVariant,
  onPendingItemPick,
  onRemove,
  disabled = false,
  hidePoFields = false,
  identityReadOnly = false,
  soLinkOptions,
  soLinkBinder,
  showRemarks = false,
  projectBox = null,
  totalBox = null,
  photos = null,
}: {
  index: number;
  line: PoLineDraft;
  photos?: React.ReactNode;
  currency: string;
  supplierId: string;
  bindings: BindingRow[];
  allSkus: MfgProductRow[];
  warehouses: Warehouse[];
  maint: MaintenanceConfig | null;
  fabrics: FabricTrackingRow[];
  specialsPools: { bedframe: SpecialAddonRow[]; sofa: SpecialAddonRow[] };
  onChange: (patch: Partial<PoLineDraft>) => void;
  onPickBinding: (b: BindingRow) => void;
  onSetVariant: (k: string, v: unknown) => void;
  onPendingItemPick: (code: string | null) => void;
  onRemove: () => void;
  disabled?: boolean;
  hidePoFields?: boolean;
  /** T12 — PI reuse: a line that descends from a GRN keeps its identity
      (item code + supplier SKU) and variants READ-ONLY; only qty/price/discount
      stay editable. Defaults off (full Create-style editing). */
  identityReadOnly?: boolean;
  soLinkOptions?: Array<{ value: string; label: string }>;
  soLinkBinder?: { linkedLabel: string | null };
  showRemarks?: boolean;
  projectBox?: React.ReactNode;
  totalBox?: React.ReactNode;
}) => {
  const l = line;
  const showProject = Boolean(projectBox);
  const allowOpts = useModelAllowedOptionsByCode(l.itemCode || undefined).data ?? null;
  const lineTotalSen = Math.max(0, l.qty * l.unitPriceSen - (l.discountSen ?? 0));
  const categoryLabel = l.category?.toUpperCase() ?? 'UNSET';
  const variantCategory = purchaseLineVariantCategory(l.category, allSkus.find((sku) => sku.code === l.itemCode));
  const showVariants = showsVariantEditor(variantCategory) && Boolean(maint);
  const specialSurface = specialOrderSurface({
    category: l.category ?? '',
    hasItemCode: Boolean(l.itemCode),
    pickedSpecialCount: 0,
  });
  const identityLocked = disabled || identityReadOnly;
  const curtainFabricOptions = (selectedCode: string): { value: string; label: string }[] =>
    fabrics.filter((fabric) => fabric.is_active !== false || fabric.fabric_code === selectedCode)
      .sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b)))
      .map((fabric) => ({ value: fabric.fabric_code, label: fabricOptionLabel(fabric) }));
  const pickable = pickableBindings(bindings, allSkus);

  const [isCollapsed, setIsCollapsed] = useState(false);
  const soLinkBadge = l.soItemId ? (
    <span
      title="Bound to a Sales Order line, so this PO can be resolved as that line's incoming supply."
      className="shrink-0 rounded-full bg-primary-soft px-2 py-0.5 text-[length:var(--fs-11)] font-bold tracking-wider text-primary-ink"
    >
      SO LINKED
    </span>
  ) : soLinkOptions && soLinkOptions.length > 0 ? (
    <span
      title="A matching Sales Order line is still short of supply. Bind it below so the drop-ship offer and the incoming-PO match can find it."
      className="shrink-0 rounded-full border border-dashed border-border px-2 py-0.5 text-[length:var(--fs-11)] font-bold tracking-wider text-ink-muted"
    >
      NOT LINKED
    </span>
  ) : null;

  return (
    <PoLineCardFrame
      header={
        <PoLineHeader
          lineNumber={index + 1}
          isCollapsed={isCollapsed}
          onToggleCollapsed={() => setIsCollapsed((wasCollapsed) => !wasCollapsed)}
          badges={<>{l.category && <PoLineCategoryBadge label={categoryLabel} />}{soLinkBadge}</>}
          summary={{
            itemCode: l.itemCode,
            description: l.materialName,
            qty: l.qty,
            unitPriceLabel: fmtRm(l.unitPriceSen, currency),
          }}
          totalLabel={fmtRm(lineTotalSen, currency)}
          removeButton={disabled ? null : <PoLineRemoveButton lineNumber={index + 1} onRemove={onRemove} />}
        />
      }
    >
      {!isCollapsed && (
      <PoLineCardBody>
      <div className={PO_LINE_IDENTITY_GRID}>
        <PoLineField label="Item Code" className={hidePoFields ? 'lg:col-span-6' : 'lg:col-span-3'}>
          <input
            type="text"
            list={`bindings-${l.rid}`}
            value={l.itemCode}
            disabled={identityLocked}
            onChange={(e) => {
              const code = e.target.value;
              const match = supplierId
                ? pickable.find((b) => b.item_code === code)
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
            className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
            style={{ fontFamily: 'var(--font-mono)' }}
          />
          <datalist id={`bindings-${l.rid}`}>
            {supplierId && pickable.length > 0
              ? [...pickable].sort((a, b) => byText(a.material_name, b.material_name)).map((b) => (
                  <option key={b.id} value={b.item_code}>
                    {b.material_name} · {b.supplier_sku} · {fmtRm(b.unit_price_sen, b.currency)}
                  </option>
                ))
              : sortByText(allSkus).map((p) => (
                  <option key={p.id} value={p.code}>
                    {p.name} · {mfgCategoryLabel(p.category)}
                  </option>
                ))
            }
          </datalist>
        </PoLineField>
        {!hidePoFields && (
        <PoLineField label="Supplier SKU" className="lg:col-span-3">
          <input
            type="text"
            list={`supplier-skus-${l.rid}`}
            value={l.supplierSku ?? ''}
            disabled={identityLocked}
            onChange={(e) => {
              const sku = e.target.value;
              if (supplierId) {
                const match = pickable.find((b) => b.supplier_sku === sku);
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
            className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
            style={{ fontFamily: 'var(--font-mono)' }}
          />
          <datalist id={`supplier-skus-${l.rid}`}>
            {supplierId && [...pickable].sort((a, b) => byText(a.item_code, b.item_code)).map((b) => (
              <option key={b.id} value={b.supplier_sku || ''}>
                {b.item_code} · {b.material_name} · {fmtRm(b.unit_price_sen, b.currency)}
              </option>
            ))}
          </datalist>
        </PoLineField>
        )}
        <PoLineField label="Description" className="sm:col-span-2 lg:col-span-6">
          <input
            type="text"
            value={l.materialName}
            disabled={identityLocked}
            onChange={(changeEvent) => onChange({ materialName: changeEvent.target.value })}
            placeholder="(auto-filled if bound, editable for one-off purchases)"
            className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
          />
        </PoLineField>
      </div>
      {soLinkBinder && !soLinkOptions && !hidePoFields && (
        <PoLineField label="Source Sales Order line (optional)">
          <SoLineBinderSelect
            className={`${styles.fieldSelect} ${PO_LINE_CONTROL}`}
            itemCode={l.itemCode}
            value={l.soItemId ?? null}
            linkedLabel={soLinkBinder.linkedLabel}
            disabled={disabled}
            onChange={(v) => onChange({ soItemId: v })}
          />
        </PoLineField>
      )}
      {soLinkOptions && !hidePoFields && (
        <PoLineField label="Source Sales Order line (optional)">
          <SearchableSelect
            className={`${styles.fieldSelect} ${PO_LINE_CONTROL}`}
            value={l.soItemId ?? ''}
            disabled={disabled}
            onChange={(v) => onChange({ soItemId: v || null })}
            options={[
              { value: '', label: l.itemCode.trim()
                ? '— None (stock replenishment) —'
                : '— Pick an item code first —' },
              ...soLinkOptions,
            ]}
          />
        </PoLineField>
      )}

      {specialSurface.block && (
        <div style={{
          background: 'var(--c-cream)',
          border: '1px solid var(--line)',
          borderRadius: 'var(--radius-md)',
          padding: 'var(--space-3)',
        }}>
          <SpecialOrders
            options={[]}
            variants={l.variants}
            onPatch={(patch) => onChange({ variants: { ...l.variants, ...patch } })}
            showPrices={false}
            disabled={identityLocked}
            sourceLinked={Boolean(l.soItemId)}
            sourceLabel="Sales Order"
          />
        </div>
      )}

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
            {mfgCategoryLabel(variantCategory)} Variants
          </div>

          {variantCategory === 'curtain' && (
            <div className={styles.formGrid4}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Fabric 1</span>
                <SearchableSelect
                  className={styles.fieldSelect}
                  value={String(l.variants.fabricCode ?? '')}
                  disabled={identityLocked}
                  onChange={(fabricCode) => onSetVariant('fabricCode', fabricCode)}
                  options={curtainFabricOptions(String(l.variants.fabricCode ?? ''))}
                />
              </label>
              <CurtainExtraFabrics
                codes={extraFabricCodesOf(l.variants)}
                isDisabled={identityLocked}
                onChangeCodes={(codes) => onSetVariant('extraFabricCodes', codes)}
                renderPicker={(code, onPick, label) => (
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>{label}</span>
                    <SearchableSelect
                      className={styles.fieldSelect}
                      value={code}
                      disabled={identityLocked}
                      onChange={onPick}
                      options={curtainFabricOptions(code)}
                    />
                  </label>
                )}
              />
            </div>
          )}

          {l.category === 'bedframe' && (
            <>
              <div className={styles.formGrid4}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Fabrics</span>
                  <SearchableSelect
                    className={styles.fieldSelect}
                    value={String(l.variants.fabricCode ?? '')}
                    disabled={identityLocked}
                    onChange={(v) => onSetVariant('fabricCode', v)}
                    options={[...fabrics.filter((f) => f.is_active !== false || f.fabric_code === String(l.variants.fabricCode ?? ''))].sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b))).map((f) => ({ value: f.fabric_code, label: fabricOptionLabel(f) }))}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Gaps</span>
                  <SearchableSelect
                    className={styles.fieldSelect}
                    value={String(l.variants.gap ?? '')}
                    disabled={identityLocked}
                    onChange={(v) => onSetVariant('gap', v)}
                    options={sortByNumeric(restrictStringsToPool(maintPickerValues(maint!.gaps, String(l.variants.gap ?? '')), allowOpts?.gaps, String(l.variants.gap ?? ''))).map((g) => ({ value: g, label: g }))}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Divan Heights</span>
                  <SearchableSelect
                    className={styles.fieldSelect}
                    value={String(l.variants.divanHeight ?? '')}
                    disabled={identityLocked}
                    onChange={(v) => onSetVariant('divanHeight', v)}
                    options={sortByNumeric(restrictPricedToPool(activeOptions(maint!.divanHeights, String(l.variants.divanHeight ?? '')), allowOpts?.divan_heights, String(l.variants.divanHeight ?? ''))).map((o) => ({ value: o.value, label: o.value }))}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Leg Heights</span>
                  <SearchableSelect
                    className={styles.fieldSelect}
                    value={String(l.variants.legHeight ?? '')}
                    disabled={identityLocked}
                    onChange={(v) => onSetVariant('legHeight', v)}
                    options={sortByNumeric(restrictPricedToPool(activeOptions(maint!.legHeights, String(l.variants.legHeight ?? '')), allowOpts?.leg_heights, String(l.variants.legHeight ?? ''))).map((o) => ({ value: o.value, label: o.value }))}
                  />
                </label>
              </div>
              <SpecialOrders
                options={specialsPools.bedframe}
                variants={l.variants}
                onPatch={(patch) => onChange({ variants: { ...l.variants, ...patch } })}
                showPrices={false}
                disabled={identityLocked}
                sourceLinked={Boolean(l.soItemId)}
                sourceLabel="Sales Order"
              />
            </>
          )}

          {l.category === 'sofa' && (
            <>
              <div className={styles.formGrid4}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Fabrics</span>
                  <SearchableSelect
                    className={styles.fieldSelect}
                    value={String(l.variants.fabricCode ?? '')}
                    disabled={disabled}
                    onChange={(v) => onSetVariant('fabricCode', v)}
                    options={[...fabrics.filter((f) => f.is_active !== false || f.fabric_code === String(l.variants.fabricCode ?? ''))].sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b))).map((f) => ({ value: f.fabric_code, label: fabricOptionLabel(f) }))}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Seat Size</span>
                  <SearchableSelect
                    className={styles.fieldSelect}
                    value={String(l.variants.seatHeight ?? '')}
                    disabled={identityLocked}
                    onChange={(v) => onSetVariant('seatHeight', v)}
                    options={sortByNumeric(restrictStringsToPool(maintPickerValues(maint!.sofaSizes, String(l.variants.seatHeight ?? '')), allowOpts?.sizes, String(l.variants.seatHeight ?? ''))).map((s) => ({ value: s, label: s }))}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Leg Heights</span>
                  <SearchableSelect
                    className={styles.fieldSelect}
                    value={String(l.variants.legHeight ?? '')}
                    disabled={identityLocked}
                    onChange={(v) => onSetVariant('legHeight', v)}
                    options={sortByNumeric(restrictPricedToPool(activeOptions(maint!.sofaLegHeights, String(l.variants.legHeight ?? '')), allowOpts?.leg_heights, String(l.variants.legHeight ?? ''))).map((o) => ({ value: o.value, label: o.value }))}
                  />
                </label>
                <span />
              </div>
              <SpecialOrders
                options={specialsPools.sofa}
                variants={l.variants}
                onPatch={(patch) => onChange({ variants: { ...l.variants, ...patch } })}
                showPrices={false}
                disabled={identityLocked}
                sourceLinked={Boolean(l.soItemId)}
                sourceLabel="Sales Order"
              />
            </>
          )}
        </div>
      )}

      <div className={PO_LINE_PRICING_GRID}>
        <PoLineField label="Qty" className={hidePoFields ? 'lg:col-span-4' : 'lg:col-span-1'}>
          <NumberInput
            value={l.qty}
            sign="unsigned"
            decimal={false}
            disabled={disabled}
            onValueChange={(n) => onChange({ qty: n ?? 0 })}
            className={`${styles.fieldInput} ${PO_LINE_CONTROL} tabular-nums`}
            style={{ textAlign: 'right' }}
          />
        </PoLineField>
        <PoLineField label={`Unit Price (${currency})`} className={hidePoFields ? 'lg:col-span-4' : showProject && !totalBox ? 'lg:col-span-3' : 'lg:col-span-2'}>
          <MoneyInput
            bare
            valueSen={l.unitPriceSen}
            disabled={disabled}
            onCommit={(sen) => onChange({ unitPriceSen: sen ?? 0, priceTouched: true })}
            inputClassName={`${styles.fieldInput} ${PO_LINE_CONTROL} tabular-nums`}
            selectOnFocus
          />
        </PoLineField>
        <PoLineField label={`Discount (${currency})`} className={hidePoFields ? 'lg:col-span-4' : 'lg:col-span-2'}>
          <DiscountInput
            bare
            valueSen={l.discountSen ?? 0}
            baseSen={l.qty * l.unitPriceSen}
            disabled={disabled}
            onCommit={(sen) => onChange({ discountSen: sen ?? 0 })}
            inputClassName={`${styles.fieldInput} ${PO_LINE_CONTROL} tabular-nums`}
            selectOnFocus
            currency={currency}
          />
        </PoLineField>
        {totalBox}
        {!hidePoFields && (
        <PoLineField label="Delivery Date" className={showProject && !totalBox ? 'lg:col-span-3' : 'lg:col-span-2'}>
          <DateField
            fullWidth
            value={l.deliveryDate ?? ''}
            disabled={disabled}
            onChange={(iso) => onChange({ deliveryDate: iso })}
            className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
          />
        </PoLineField>
        )}
        {!hidePoFields && (
        <PoLineField label="Ship-to" className={showRemarks || totalBox ? 'col-span-2 lg:col-span-3' : 'col-span-2 lg:col-span-5'}>
          <SearchableSelect
            className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
            value={l.warehouseId ?? ''}
            disabled={disabled}
            onChange={(v) => onChange({ warehouseId: v })}
            options={[
              { value: '', label: '— Inherit Purchase Location —' },
              ...sortByText(warehouses).map((w) => ({ value: w.id, label: w.code })),
            ]}
          />
        </PoLineField>
        )}
        {projectBox}
        {showRemarks && (
        <PoLineField label="Remarks" className={hidePoFields ? 'col-span-2 lg:col-span-12' : showProject ? 'col-span-2 lg:col-span-7' : 'col-span-2 lg:col-span-2'}>
          <input
            type="text"
            value={l.notes ?? ''}
            disabled={disabled}
            onChange={(changeEvent) => onChange({ notes: changeEvent.target.value })}
            placeholder="Type remarks…"
            className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
          />
        </PoLineField>
        )}
      </div>

      {!hidePoFields && (
      <div className={PO_LINE_PRICING_GRID}>
        <PoLineField label="Supplier Date 2" className="lg:col-span-2">
          <DateField
            fullWidth
            value={l.supplierDeliveryDate2 ?? ''}
            disabled={disabled}
            onChange={(iso) => onChange({ supplierDeliveryDate2: iso })}
            className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
          />
        </PoLineField>
        <PoLineField label="Supplier Date 3" className="lg:col-span-2">
          <DateField
            fullWidth
            value={l.supplierDeliveryDate3 ?? ''}
            disabled={disabled}
            onChange={(iso) => onChange({ supplierDeliveryDate3: iso })}
            className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
          />
        </PoLineField>
        <PoLineField label="Supplier Date 4" className="lg:col-span-2">
          <DateField
            fullWidth
            value={l.supplierDeliveryDate4 ?? ''}
            disabled={disabled}
            onChange={(iso) => onChange({ supplierDeliveryDate4: iso })}
            className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
          />
        </PoLineField>
      </div>
      )}

      {photos}
      </PoLineCardBody>
      )}
    </PoLineCardFrame>
  );
};
