export const NON_SELLING_WAREHOUSE_TYPES: ReadonlySet<string> = new Set([
  'showroom',
  'display',
  'service',
]);

export const ON_SITE_WAREHOUSE_CODE = 'ONSITE';
export const isOnSiteWarehouse = (code: string | null | undefined): boolean => String(code ?? '').trim().toUpperCase() === ON_SITE_WAREHOUSE_CODE;

export function isNonSellingWarehouseType(type: string | null | undefined): boolean {
  return NON_SELLING_WAREHOUSE_TYPES.has(String(type ?? '').toLowerCase());
}

export type NonSellingWarehouse = {
  id: string;
  code: string | null;
  name: string | null;
  type: string | null;
};

export async function loadNonSellingWarehouses(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
): Promise<Map<string, NonSellingWarehouse>> {
  const { data, error } = await sb.from('warehouses').select('id, code, name, type');
  if (error) throw new Error(`non-selling warehouse load failed: ${error.message}`);
  const out = new Map<string, NonSellingWarehouse>();
  for (const w of (data ?? []) as Array<Record<string, unknown>>) {
    const type = (w.type ?? null) as string | null;
    if (!isNonSellingWarehouseType(type) && !isOnSiteWarehouse(w.code as string | null)) continue;
    const id = String(w.id ?? '');
    if (!id) continue;
    out.set(id, {
      id,
      code: (w.code ?? null) as string | null,
      name: (w.name ?? null) as string | null,
      type,
    });
  }
  return out;
}

export function exceptOnSite(all: ReadonlyMap<string, NonSellingWarehouse>): Map<string, NonSellingWarehouse> {
  return new Map([...all].filter(([, w]) => !isOnSiteWarehouse(w.code)));
}

export function warehouseCanPromise(
  warehouseId: string | null,
  nonSelling: ReadonlySet<string>,
): boolean {
  if (warehouseId === null) return true;
  return !nonSelling.has(warehouseId);
}

export function nonSellingWarehouseNotice(w: {
  code: string | null;
  name: string | null;
  type: string | null;
}): string {
  const where = w.code ?? w.name ?? 'This warehouse';
  const kind = (w.type ?? '').toLowerCase() === 'service'
    ? 'a service warehouse (goods are away at the supplier)'
    : `a ${(w.type ?? 'display').toLowerCase()} warehouse`;
  return `${where} is ${kind}, so its stock is never promised to a customer. `
    + 'To sell this piece, raise a stock transfer into a selling warehouse first.';
}
