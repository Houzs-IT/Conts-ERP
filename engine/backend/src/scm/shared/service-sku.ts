export const SVC_DELIVERY = 'SVC-DELIVERY';
export const SVC_DELIVERY_CROSS = 'SVC-DELIVERY-CROSS';
export const SVC_DELIVERY_ADD = 'SVC-DELIVERY-ADD';
export const SVC_DISPOSE_MATTRESS = 'SVC-DISPOSE-MATTRESS';
export const SVC_DISPOSE_BEDFRAME = 'SVC-DISPOSE-BEDFRAME';
export const SVC_LIFT_CARRY = 'SVC-LIFT-CARRY';

/* Loo 2026-06-10 — per-floor lift tiers. Each floor 1..5 is its own SKU so a
   Backend-keyed SO prices itself (pick the floor, qty = pieces carried) and
   the free band (floors 1–2) still SHOWS on the SO as an RM0 line instead of
   silently vanishing. The legacy SVC-LIFT-CARRY stays in the catalog for
   history and as the fallback above the tier ceiling. Seeded by migration
   0163 — F1/F2 at 0, F3 RM100, F4 RM200, F5 RM300 per item (matches
   max(floors−2,0) × the addons rate). */
export const MAX_LIFT_TIER_FLOOR = 5;
const FLOOR_ORDINALS = ['', '1st', '2nd', '3rd', '4th', '5th'];
export const svcLiftCarryTierSku = (floors: number): string =>
  `${SVC_LIFT_CARRY}-F${floors}`;
export const svcLiftCarryTierName = (floors: number): string =>
  `Lift access / stair carry — ${FLOOR_ORDINALS[floors] ?? `${floors}th`} floor`;
export const SVC_ADDON = 'SVC-ADDON';

export const SERVICE_DELIVERY_FEE_CODES = [
  SVC_DELIVERY,
  SVC_DELIVERY_CROSS,
  SVC_DELIVERY_ADD,
] as const;

export const SERVICE_EXECUTION_CODES = [
  SVC_DISPOSE_MATTRESS,
  SVC_DISPOSE_BEDFRAME,
  SVC_LIFT_CARRY,
  SVC_ADDON,
] as const;

export const SERVICE_SKU_PREFIX = 'SVC-';

const norm = (v: string | null | undefined): string => (v ?? '').trim().toUpperCase();

export function isServiceItemGroup(itemGroup: string | null | undefined): boolean {
  return norm(itemGroup).includes('SERVICE');
}

export function isServiceCategory(category: string | null | undefined): boolean {
  return norm(category) === 'SERVICE';
}

export function isServiceSkuCode(itemCode: string | null | undefined): boolean {
  const c = norm(itemCode);
  return c.length > SERVICE_SKU_PREFIX.length && c.startsWith(SERVICE_SKU_PREFIX);
}

export interface ServiceLineSignals {
  itemGroup?: string | null;
  itemCode?: string | null;
  category?: string | null;
}

export function isServiceLine(line: ServiceLineSignals): boolean {
  return (
    isServiceItemGroup(line.itemGroup) ||
    isServiceCategory(line.category) ||
    isServiceSkuCode(line.itemCode)
  );
}

export function isDeliveryFeeServiceCode(itemCode: string | null | undefined): boolean {
  return norm(itemCode).startsWith(SVC_DELIVERY);
}

export function isExecutionServiceCode(itemCode: string | null | undefined): boolean {
  return isServiceSkuCode(itemCode) && !isDeliveryFeeServiceCode(itemCode);
}
