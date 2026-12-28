import { useMemo } from 'react';
import { activeOptions, maintPickerValues, restrictPricedToPool, restrictStringsToPool } from '@2990s/shared';
import { useSpecialAddons, useModelAllowedOptionsByCode, type MaintenanceConfig, type SpecialAddonRow } from '../lib/mfg-products-queries';
import { fabricOptionLabel, type FabricLite } from '../lib/fabric-queries';
import { sortByNumeric, byText } from '../lib/sort-options';
import { SpecialOrders } from './SpecialOrders';
import styles from '../../../pages/scm-v2/SalesOrderDetail.module.css';

const pickableFabrics = (fabrics: FabricLite[], current: string): FabricLite[] =>
  fabrics.filter((f) => f.is_active !== false || f.fabric_code === current);

export const PcVariantEditor = ({
  category, variants, onChange, fabrics, maint, itemCode,
  disabled = false, sourceLinked = false, sourceLabel,
}: {
  category: string;
  variants: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
  fabrics: FabricLite[];
  maint: MaintenanceConfig;
  itemCode?: string;
  disabled?: boolean;
  sourceLinked?: boolean;
  sourceLabel?: string;
}) => {
  const allowOpts = useModelAllowedOptionsByCode(itemCode || undefined).data ?? null;

  const specialAddonsQ = useSpecialAddons();
  const specialsPool = useMemo<SpecialAddonRow[]>(() => {
    const cat = category === 'bedframe' ? 'BEDFRAME' : category === 'sofa' ? 'SOFA' : null;
    if (!cat) return [];
    return (specialAddonsQ.data ?? [])
      .filter((r) => r.active && r.categories.includes(cat))
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.code ?? '').localeCompare(b.code ?? ''));
  }, [specialAddonsQ.data, category]);

  const applySpecialsPatch = (patch: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(patch)) onChange(k, v);
  };

  const locked = disabled || sourceLinked;

  const specialsBlock = (
    <SpecialOrders
      options={specialsPool}
      variants={variants}
      onPatch={applySpecialsPatch}
      showPrices={false}
      disabled={disabled}
      sourceLinked={sourceLinked}
      sourceLabel={sourceLabel}
    />
  );

  if (category === 'bedframe') {
    return (
      <>
        <div className={styles.formGrid4}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Fabrics</span>
            <select
              className={styles.fieldSelect}
              value={String(variants.fabricCode ?? '')}
              disabled={locked}
              onChange={(e) => onChange('fabricCode', e.target.value)}
            >
              <option value="" disabled>Select…</option>
              {[...pickableFabrics(fabrics, String(variants.fabricCode ?? ''))].sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b))).map((f) => (
                <option key={f.id} value={f.fabric_code}>
                  {fabricOptionLabel(f)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Gaps</span>
            <select
              className={styles.fieldSelect}
              value={String(variants.gap ?? '')}
              disabled={locked}
              onChange={(e) => onChange('gap', e.target.value)}
            >
              <option value="" disabled>Select…</option>
              {sortByNumeric(restrictStringsToPool(maintPickerValues(maint.gaps, String(variants.gap ?? '')), allowOpts?.gaps, String(variants.gap ?? ''))).map((g) => (<option key={g} value={g}>{g}</option>))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Divan Heights</span>
            <select
              className={styles.fieldSelect}
              value={String(variants.divanHeight ?? '')}
              disabled={locked}
              onChange={(e) => onChange('divanHeight', e.target.value)}
            >
              <option value="" disabled>Select…</option>
              {sortByNumeric(restrictPricedToPool(activeOptions(maint.divanHeights, String(variants.divanHeight ?? '')), allowOpts?.divan_heights, String(variants.divanHeight ?? ''))).map((o) => (<option key={o.value} value={o.value}>{o.value}</option>))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Leg Heights</span>
            <select
              className={styles.fieldSelect}
              value={String(variants.legHeight ?? '')}
              disabled={locked}
              onChange={(e) => onChange('legHeight', e.target.value)}
            >
              <option value="" disabled>Select…</option>
              {sortByNumeric(restrictPricedToPool(activeOptions(maint.legHeights, String(variants.legHeight ?? '')), allowOpts?.leg_heights, String(variants.legHeight ?? ''))).map((o) => (<option key={o.value} value={o.value}>{o.value}</option>))}
            </select>
          </label>
        </div>
        {specialsBlock}
      </>
    );
  }

  if (category === 'fabric_accessory') {
    return (
      <div className={styles.formGrid4}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Fabrics</span>
          <select
            className={styles.fieldSelect}
            value={String(variants.fabricCode ?? '')}
            disabled={locked}
            onChange={(e) => onChange('fabricCode', e.target.value)}
          >
            <option value="" disabled>Select…</option>
            {[...pickableFabrics(fabrics, String(variants.fabricCode ?? ''))].sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b))).map((f) => (
              <option key={f.id} value={f.fabric_code}>{fabricOptionLabel(f)}</option>
            ))}
          </select>
        </label>
      </div>
    );
  }

  if (category === 'sofa') {
    return (
      <>
        <div className={styles.formGrid4}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Fabrics</span>
            <select
              className={styles.fieldSelect}
              value={String(variants.fabricCode ?? '')}
              disabled={locked}
              onChange={(e) => onChange('fabricCode', e.target.value)}
            >
              <option value="" disabled>Select…</option>
              {[...pickableFabrics(fabrics, String(variants.fabricCode ?? ''))].sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b))).map((f) => (
                <option key={f.id} value={f.fabric_code}>
                  {fabricOptionLabel(f)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Seat Size</span>
            <select
              className={styles.fieldSelect}
              value={String(variants.seatHeight ?? '')}
              disabled={locked}
              onChange={(e) => onChange('seatHeight', e.target.value)}
            >
              <option value="" disabled>Select…</option>
              {sortByNumeric(restrictStringsToPool(maintPickerValues(maint.sofaSizes, String(variants.seatHeight ?? '')), allowOpts?.sizes, String(variants.seatHeight ?? ''))).map((s) => (<option key={s} value={s}>{s}</option>))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Leg Heights</span>
            <select
              className={styles.fieldSelect}
              value={String(variants.legHeight ?? '')}
              disabled={locked}
              onChange={(e) => onChange('legHeight', e.target.value)}
            >
              <option value="" disabled>Select…</option>
              {sortByNumeric(restrictPricedToPool(activeOptions(maint.sofaLegHeights, String(variants.legHeight ?? '')), allowOpts?.leg_heights, String(variants.legHeight ?? ''))).map((o) => (<option key={o.value} value={o.value}>{o.value}</option>))}
            </select>
          </label>
          <span />
        </div>
        {specialsBlock}
      </>
    );
  }

  return null;
};
