import { maintActiveValues, maintValues, type MaintPoolEntry } from '@2990s/shared';

export const DEFAULT_SUPPLIER_CATEGORIES = [
  'Sofa',
  'Bedframe',
  'Mattress',
  'Accessory',
  'Service',
] as const;

export function resolveSupplierCategoryPool(
  maintained: MaintPoolEntry[] | undefined | null,
): string[] {
  const all = maintValues(maintained).map((v) => v.trim()).filter(Boolean);
  if (all.length === 0) return [...DEFAULT_SUPPLIER_CATEGORIES];
  return maintActiveValues(maintained).map((v) => v.trim()).filter(Boolean);
}

export function parseSupplierCategories(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

export function joinSupplierCategories(values: string[]): string {
  return values.map((v) => v.trim()).filter(Boolean).join(', ');
}

function inPool(value: string, pool: string[]): boolean {
  const lc = value.trim().toLowerCase();
  return pool.some((p) => p.trim().toLowerCase() === lc);
}

export function supplierMatchesCategory(
  text: string | null | undefined,
  chipValue: string,
): boolean {
  const lc = chipValue.trim().toLowerCase();
  return parseSupplierCategories(text).some((v) => v.toLowerCase() === lc);
}

export function supplierIsMixedOrOther(
  text: string | null | undefined,
  pool: string[],
): boolean {
  const list = parseSupplierCategories(text);
  if (list.length === 0) return false;
  if (list.length >= 2) return true;
  return !inPool(list[0]!, pool);
}

export function displaySupplierCategories(
  text: string | null | undefined,
  pool: string[],
): string {
  return parseSupplierCategories(text)
    .map((v) => {
      const hit = pool.find((p) => p.trim().toLowerCase() === v.toLowerCase());
      if (hit) return hit;
      if (v.toUpperCase() === 'MIXED') return 'Mixed / Other';
      return v;
    })
    .join(', ');
}

export function toggleSupplierCategory(
  text: string | null | undefined,
  value: string,
): string {
  const list = parseSupplierCategories(text);
  const lc = value.trim().toLowerCase();
  const without = list.filter((v) => v.toLowerCase() !== lc);
  if (without.length !== list.length) return joinSupplierCategories(without);
  return joinSupplierCategories([...list, value]);
}
