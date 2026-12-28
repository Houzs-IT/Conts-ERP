export const LEAD_CATEGORIES = ['sofa', 'bedframe', 'mattress', 'accessory', 'service'] as const;
export type LeadCategory = (typeof LEAD_CATEGORIES)[number];

const leadCategoryOf = (category: string | null): string => {
  const cat = (category ?? '').toLowerCase();
  return cat === 'fabric_accessory' ? 'sofa' : cat;
};

export interface LeadTimeBase {
  byWhCat: Map<string, number>;
  byCat: Map<string, number>;
}

export interface LeadOverrides {
  bySupplierCat: Map<string, number>;
}

export const NO_OVERRIDES: LeadOverrides = { bySupplierCat: new Map() };

export interface LeadBuffers {
  supplierBufferDays: Record<string, number>;
  seasonBufferDays: Record<string, number>;
}

export const NO_BUFFERS: LeadBuffers = { supplierBufferDays: {}, seasonBufferDays: {} };

export interface LeadTimeInput {
  warehouseId: string | null;
  category: string | null;
  supplierId?: string | null;
  supplierCode?: string | null;
  deliveryDate?: string | null;
}

export interface LeadTimeBreakdown {
  base: number;
  supplier: number;
  season: number;
  total: number;
}

type LeadRow = { warehouse_id: string | null; category: string; lead_days: number };

export async function loadLeadTimeBase(
  query: PromiseLike<{ data: unknown; error: { message?: string } | null }>,
): Promise<LeadTimeBase> {
  const { data, error } = await query;
  if (error) throw new Error(`mrp_lead_times_load_failed: ${error.message ?? 'unknown'}`);

  const byWhCat = new Map<string, number>();
  const byCat = new Map<string, number>();
  for (const r of (data ?? []) as LeadRow[]) {
    const cat = (r.category ?? '').toLowerCase();
    const days = Number(r.lead_days);
    if (!Number.isFinite(days)) continue;
    if (r.warehouse_id) byWhCat.set(`${r.warehouse_id}|${cat}`, days);
    else byCat.set(cat, days);
  }
  return { byWhCat, byCat };
}

export const LEAD_TIME_SELECT = 'warehouse_id, category, lead_days';

export const LEAD_OVERRIDE_SELECT = 'supplier_id, category, lead_days';

type OverrideRow = { supplier_id: string | null; category: string; lead_days: number };

export async function loadSupplierCategoryOverrides(
  query: PromiseLike<{ data: unknown; error: { message?: string } | null }>,
): Promise<LeadOverrides> {
  const { data, error } = await query;
  if (error) throw new Error(`mrp_supplier_lead_overrides_load_failed: ${error.message ?? 'unknown'}`);

  const bySupplierCat = new Map<string, number>();
  for (const r of (data ?? []) as OverrideRow[]) {
    const cat = (r.category ?? '').toLowerCase();
    const days = Number(r.lead_days);
    if (!r.supplier_id || !cat || !Number.isFinite(days) || days < 0) continue;
    bySupplierCat.set(`${r.supplier_id}|${cat}`, days);
  }
  return { bySupplierCat };
}

function baseLeadDays(base: LeadTimeBase, warehouseId: string | null, category: string | null): number {
  const cat = leadCategoryOf(category);
  return (
    (warehouseId ? base.byWhCat.get(`${warehouseId}|${cat}`) : undefined) ??
    base.byCat.get(cat) ??
    0
  );
}

function overrideLeadDays(
  overrides: LeadOverrides,
  supplierId: string | null | undefined,
  category: string | null,
): number | undefined {
  if (!supplierId) return undefined;
  const cat = leadCategoryOf(category);
  return overrides.bySupplierCat.get(`${supplierId}|${cat}`);
}

function safeBuffer(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

export function resolveLeadDays(
  base: LeadTimeBase,
  overrides: LeadOverrides,
  buffers: LeadBuffers,
  input: LeadTimeInput,
): LeadTimeBreakdown {
  const b =
    overrideLeadDays(overrides, input.supplierId, input.category) ??
    baseLeadDays(base, input.warehouseId, input.category);

  const supplier = input.supplierCode
    ? safeBuffer(buffers.supplierBufferDays[input.supplierCode])
    : 0;

  const month = monthOf(input.deliveryDate);
  const season = month ? safeBuffer(buffers.seasonBufferDays[month]) : 0;

  return { base: b, supplier, season, total: b + supplier + season };
}

function monthOf(dateStr: string | null | undefined): string | null {
  const s = (dateStr ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return s.slice(5, 7);
}

export function subtractCalendarDays(dateStr: string | null | undefined, days: number): string | null {
  if (!dateStr) return null;
  if (!Number.isFinite(days) || days <= 0) return dateStr;
  const ms = Date.parse(`${String(dateStr).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(ms)) return dateStr;
  return new Date(ms - days * 86_400_000).toISOString().slice(0, 10);
}

export function addCalendarDays(dateStr: string | null | undefined, days: number): string | null {
  if (!dateStr) return null;
  if (!Number.isFinite(days) || days <= 0) return dateStr;
  const ms = Date.parse(`${String(dateStr).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(ms)) return dateStr;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}
