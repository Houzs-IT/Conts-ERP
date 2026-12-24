import { type Env, all, one } from './db';
import { hasColumn } from './auth';
import { hasServicePrices, serviceBook, mytDay } from './servicePrices';

export const PRICE_KINDS = ['turnover', 'deep_clean', 'light_clean'] as const;
export const LAYOUTS = ['studio', '1_bedroom', '2_bedroom', '3_bedroom', '4_plus_bedroom', 'duplex', 'dual_key', 'penthouse', 'other'] as const;

export const hasCleanPrices = (env: Env) => hasColumn(env, 'tasks', 'amount');

export function layoutKey(layoutType: unknown, bedrooms: unknown): string {
  if (typeof layoutType === 'string' && layoutType.trim()) return layoutType;
  const n = bedrooms == null || bedrooms === '' ? NaN : Number(bedrooms);
  if (!Number.isFinite(n)) return 'other';
  return n <= 0 ? 'studio' : n >= 4 ? '4_plus_bedroom' : `${n}_bedroom`;
}

export interface CleanAmounts { internal: number | null; external: number | null; guest?: number | null; source: 'unit' | 'table' | null; itemId?: string | null }
const priceKind = (kind: string) => ((PRICE_KINDS as readonly string[]).includes(kind) ? kind : 'turnover');

export async function priceBook(env: Env, unitIds: string[]): Promise<(unitId: string, kind: string, layout: string, day?: string | null) => CleanAmounts> {
  if (!(await hasCleanPrices(env))) return () => ({ internal: null, external: null, source: null });
  if (await hasServicePrices(env)) {
    const book = await serviceBook(env, unitIds);
    return (unitId, kind, layout, day) => {
      const a = book.amounts(book.itemForKind(priceKind(kind))?.id ?? null, unitId, layout, mytDay(day));
      return { internal: a.internal, external: a.owner, guest: a.guest, source: a.source, itemId: a.itemId };
    };
  }
  const table = await all<{ kind: string; layout: string; internal_cost: number | null; external_charge: number | null }>(env,
    'SELECT kind, layout, internal_cost, external_charge FROM cleaning_prices');
  const ids = [...new Set(unitIds.filter(Boolean))];
  const own = ids.length ? await all<{ unit_id: string; kind: string; internal_cost: number | null; external_charge: number | null }>(env,
    'SELECT unit_id, kind, internal_cost, external_charge FROM unit_cleaning_prices WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))', JSON.stringify(ids)) : [];
  const t = new Map(table.map(r => [`${r.kind}:${r.layout}`, r]));
  const u = new Map(own.map(r => [`${r.unit_id}:${r.kind}`, r]));
  return (unitId, kind, layout) => {
    const k = priceKind(kind);
    const o = u.get(`${unitId}:${k}`), d = t.get(`${k}:${layout}`);
    const internal = o?.internal_cost ?? d?.internal_cost ?? null, external = o?.external_charge ?? d?.external_charge ?? null;
    const source = (o && (o.internal_cost != null || o.external_charge != null)) ? 'unit' : (internal != null || external != null) ? 'table' : null;
    return { internal: internal == null ? null : Number(internal), external: external == null ? null : Number(external), source };
  };
}

export async function cleanAmounts(env: Env, unitId: string, kind: string, day?: string | null): Promise<CleanAmounts> {
  const u = await one<{ layout: string | null; bedrooms: number | null }>(env,
    `SELECT ${(await hasColumn(env, 'units', 'layout_type')) ? 'layout_type' : 'NULL::text'} AS layout, bedrooms FROM units WHERE id = ?`, unitId);
  if (!u) return { internal: null, external: null, source: null };
  return (await priceBook(env, [unitId]))(unitId, kind, layoutKey(u.layout, u.bedrooms), day);
}
