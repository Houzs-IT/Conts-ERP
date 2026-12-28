import type { CSSProperties } from 'react';
import { maintActiveValues } from '@2990s/shared';
import { useMaintenanceConfig } from '../lib/mfg-products-queries';
import { useRenovationCatalog } from '../lib/renovation-catalog-queries';
import {
  parseSupplierCategories,
  resolveSupplierCategoryPool,
  toggleSupplierCategory,
} from '../lib/supplier-categories';

export function useSupplierCategoryPool(): string[] {
  const resolved = useMaintenanceConfig('master');
  const groups = useRenovationCatalog().query.data?.groups;
  if (groups && groups.length > 0) return groups.map((g) => g.label);
  return resolveSupplierCategoryPool(maintActiveValues(resolved.data?.data?.supplierCategories));
}

const chipStyle = (active: boolean): CSSProperties => ({
  fontFamily: 'var(--font-button)',
  fontSize: 'var(--fs-12)',
  fontWeight: 600,
  letterSpacing: '0.02em',
  padding: '4px var(--space-3)',
  borderRadius: 'var(--radius-pill)',
  border: active ? '1px solid var(--c-ink)' : '1px solid var(--line)',
  background: active ? 'var(--c-ink)' : 'var(--c-paper)',
  color: active ? 'var(--c-cream)' : 'var(--c-ink)',
  cursor: 'pointer',
});

export const SupplyCategoryPicker = ({
  value,
  onChange,
  labelClassName,
  fieldClassName,
}: {
  value: string;
  onChange: (next: string) => void;
  labelClassName?: string;
  fieldClassName?: string;
}) => {
  const pool = useSupplierCategoryPool();
  const picked = parseSupplierCategories(value);
  const pickedLc = picked.map((v) => v.toLowerCase());
  const extras = picked.filter(
    (v) => !pool.some((p) => p.trim().toLowerCase() === v.toLowerCase()),
  );

  return (
    <label className={fieldClassName} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span className={labelClassName}>Supply Category</span>
      <span style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
        {pool.map((p) => {
          const active = pickedLc.includes(p.trim().toLowerCase());
          return (
            <button
              key={p}
              type="button"
              style={chipStyle(active)}
              onClick={() => onChange(toggleSupplierCategory(value, p))}
            >
              {p}
            </button>
          );
        })}
        {extras.map((v) => (
          <button
            key={`extra-${v}`}
            type="button"
            style={chipStyle(true)}
            title="Not in the maintained pool — click to remove"
            onClick={() => onChange(toggleSupplierCategory(value, v))}
          >
            {v}
          </button>
        ))}
      </span>
      <span style={{ fontSize: 'var(--fs-10)', color: 'var(--fg-muted)' }}>
        Pick every category this supplier supplies. Pool is maintained under
        Products → Maintenance → Supplier Categories.
      </span>
    </label>
  );
};
