import { scopeToCompanyId } from './companyScope';

export type WarehouseRow = { id: string; code?: string | null; name?: string | null; is_default?: boolean | null };
export type StateWarehouseMappingRow = { state?: string | null; warehouse_id?: string | null };

export type SoWarehouseSource = {
  sales_location?: string | null;
  customer_state?: string | null;
};

export type SoWarehouseMasters = {
  warehouses: WarehouseRow[];
  stateMappings: StateWarehouseMappingRow[];
};

const STATE_ALIASES: Record<string, string> = {
  'wilayah persekutuan kuala lumpur': 'kuala lumpur',
  'wp kuala lumpur': 'kuala lumpur',
  kl: 'kuala lumpur',
  penang: 'pulau pinang',
  malacca: 'melaka',
};

export function canonicalizeStateKey(s: string | null | undefined): string {
  if (!s) return '';
  const t = String(s).trim().toLowerCase().replace(/\s+/g, ' ');
  return STATE_ALIASES[t] ?? t;
}

export function warehouseIdFromSalesLocation(
  salesLocation: string | null | undefined,
  warehouses: WarehouseRow[],
): string | null {
  const needle = (salesLocation ?? '').trim().toLowerCase();
  if (!needle) return null;
  const hit = (warehouses ?? []).find(
    (w) =>
      (w.code ?? '').trim().toLowerCase() === needle ||
      (w.name ?? '').trim().toLowerCase() === needle,
  );
  return hit?.id ?? null;
}

export function warehouseIdFromState(
  state: string | null | undefined,
  mappings: StateWarehouseMappingRow[],
): string | null {
  const want = canonicalizeStateKey(state);
  if (!want) return null;
  for (const m of mappings ?? []) {
    if (m.warehouse_id && canonicalizeStateKey(m.state) === want) return m.warehouse_id;
  }
  return null;
}

export function resolveSoWarehouseId(
  so: SoWarehouseSource | null | undefined,
  masters: SoWarehouseMasters,
): string | null {
  if (!so) return null;
  return (
    warehouseIdFromSalesLocation(so.sales_location, masters.warehouses) ??
    warehouseIdFromState(so.customer_state, masters.stateMappings) ??
    (masters.warehouses ?? []).find((w) => w.is_default)?.id ??
    null
  );
}

export function resolveLineWarehouseId(
  lineWarehouseId: string | null | undefined,
  so: SoWarehouseSource | null | undefined,
  masters: SoWarehouseMasters,
): string | null {
  return lineWarehouseId ?? resolveSoWarehouseId(so, masters);
}

export function warehousesDiffer(
  aWarehouseId: string | null | undefined,
  bWarehouseId: string | null | undefined,
): boolean {
  const a = aWarehouseId ?? null;
  const b = bWarehouseId ?? null;
  return a != null && b != null && a !== b;
}

export function chooseCreateWarehouseDefault(i: {
  explicitSalesLocation: string | null;
  salesLocationWarehouseId: string | null;
  stateWarehouseId: string | null;
  operatorStoreWarehouseId: string | null;
}): { warehouseId: string | null; usedOperatorStore: boolean } {
  const derived = i.salesLocationWarehouseId ?? i.stateWarehouseId;
  if (derived) return { warehouseId: derived, usedOperatorStore: false };
  if (i.explicitSalesLocation) return { warehouseId: null, usedOperatorStore: false };
  if (i.operatorStoreWarehouseId) {
    return { warehouseId: i.operatorStoreWarehouseId, usedOperatorStore: true };
  }
  return { warehouseId: null, usedOperatorStore: false };
}

type Scope = <T>(q: T) => T;

export async function loadSoWarehouseMasters(
  sb: any,
  scope: Scope,
): Promise<SoWarehouseMasters> {
  const { data: warehouses } = await scope(sb.from('warehouses').select('id, code, name, is_default'));
  const { data: stateMappings } = await scope(
    sb.from('state_warehouse_mappings').select('state, warehouse_id'),
  );
  return {
    warehouses: (warehouses ?? []) as WarehouseRow[],
    stateMappings: (stateMappings ?? []) as StateWarehouseMappingRow[],
  };
}

/** One-shot: the warehouse a NEW line of `docNo` should inherit. Used by the
 *  write paths that previously inserted warehouse_id NULL. Fail-soft — a
 *  missing header, master or company simply yields null, which is the
 *  behaviour those paths had before. Null company never reads wide. */
export async function soWarehouseIdForDoc(
  sb: any,
  docNo: string,
  companyId: number | null,
): Promise<string | null> {
  if (companyId == null) return null;
  const scope: Scope = (q) => scopeToCompanyId(q, companyId);
  try {
    const { data: hdr } = await scope(sb
      .from('mfg_sales_orders')
      .select('sales_location, customer_state')
      .eq('doc_no', docNo))
      .maybeSingle();
    if (!hdr) return null;
    const masters = await loadSoWarehouseMasters(sb, scope);
    return resolveSoWarehouseId(hdr as SoWarehouseSource, masters);
  } catch {
    return null;
  }
}
