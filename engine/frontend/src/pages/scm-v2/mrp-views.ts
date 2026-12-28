import { isSofaAccessory } from './mrp-sofa-accessory';
import { categoryGroupOf } from '../../vendor/shared/renovation-catalog';


/** The green chip on an SO line: Done for Works or a service whose own PO is received in full (the server's `done`),
 *  else stock when on-hand stock covers it (walk W3-16, 26 Dec 2026: a Works row read "Stock 0" with "stock" lines). */
export function stockChipWord(line: { source: string; done?: boolean }): 'Done' | 'stock' | null {
  if (line.done) return 'Done';
  return line.source === 'stock' ? 'stock' : null;
}

export type MrpView = {
  value: string;
  category: string | null;
  label: string;
  group?: string;
};

const GROUP_PREFIX = 'group-';

const NEVER_A_TAB = new Set(['SERVICE']);

const BASE: readonly MrpView[] = [
  { value: 'sofa', category: 'SOFA', label: 'Sofa' },
  { value: 'bedframe', category: 'BEDFRAME', label: 'Bedframe' },
  { value: 'mattress', category: 'MATTRESS', label: 'Mattress' },
  { value: 'accessory', category: 'ACCESSORY', label: 'Accessories' },
];

const CORE: ReadonlySet<string> = new Set(BASE.map((v) => v.category as string));

const OTHERS: MrpView = { value: 'others', category: null, label: 'Others' };

export function mrpCategoryOf(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (v.startsWith(GROUP_PREFIX)) return null;
  return v === OTHERS.value ? null : value.trim().toUpperCase();
}

export function mrpViews(
  _categories?: readonly (string | null | undefined)[] | undefined,
): MrpView[] {
  return [...BASE, OTHERS].filter((v) => !NEVER_A_TAB.has(v.category as string)).map((v) => ({ ...v }));
}

export function mrpGroupViews(groups: readonly { code: string; label: string }[]): MrpView[] {
  return [
    ...groups.map((g): MrpView => ({ value: `${GROUP_PREFIX}${g.code.toLowerCase()}`, category: null, label: g.label, group: g.code })),
    { value: `${GROUP_PREFIX}others`, category: null, label: 'Others', group: '' },
  ];
}

export function rowBelongsToView(view: MrpView, rowCategory: string | null | undefined): boolean {
  const cat = (rowCategory ?? '').trim().toUpperCase();
  if (view.group !== undefined) {
    if (cat === '') return false;
    return (categoryGroupOf(cat) ?? '') === view.group;
  }
  if (view.category === 'SOFA' && isSofaAccessory(cat)) return true;
  if (view.category !== null) return cat === view.category;
  return cat !== '' && !CORE.has(cat) && !NEVER_A_TAB.has(cat) && !isSofaAccessory(cat);
}
