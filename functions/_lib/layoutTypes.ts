import { type Env, all } from './db';
import { hasColumn } from './auth';

export interface LayoutTypeRow { key: string; label: string; sortOrder: number; isActive: boolean }

export const BUILT_IN_LAYOUTS: readonly LayoutTypeRow[] = [
  ['studio', 'Studio'], ['1_bedroom', '1 bedroom'], ['2_bedroom', '2 bedroom'], ['3_bedroom', '3 bedroom'], ['4_plus_bedroom', '4+ bedroom'],
  ['duplex', 'Duplex'], ['dual_key', 'Dual key'], ['penthouse', 'Penthouse'], ['other', 'Other'],
].map(([key, label], n) => ({ key, label, sortOrder: key === 'other' ? 1000 : (n + 1) * 10, isActive: true }));

export const layoutTypesReady = (env: Env): Promise<boolean> => hasColumn(env, 'unit_layout_types', 'key');

export async function layoutTypes(env: Env): Promise<LayoutTypeRow[]> {
  if (!(await layoutTypesReady(env))) return [...BUILT_IN_LAYOUTS];
  const rows = await all<{ key: string; label: string; sort_order: number; is_active: boolean }>(env,
    'SELECT key, label, sort_order, is_active FROM unit_layout_types ORDER BY sort_order, label');
  return rows.map(r => ({ key: r.key, label: r.label, sortOrder: Number(r.sort_order), isActive: r.is_active === true }));
}

export const layoutKeyOf = (label: string): string => label.trim().toLowerCase().replace(/\+/g, '_plus').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
