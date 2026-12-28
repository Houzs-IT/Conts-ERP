import { isHardBoundLine, HARD_BOUND_COMPANY_ID } from './so-stock-allocation';
import { skuCategoryResolver } from './sku-category';

const group = (g: unknown): string => String(g ?? '').trim().toLowerCase();
const sameCode = (a: unknown, b: unknown): boolean => String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
const RENOVATION_CONTRACT_GROUP = 'renovation';

export type SoLinkCategoryMismatch = {
  error: 'so_link_category_mismatch';
  message: string;
  itemGroup: string | null;
  soItemGroup: string | null;
};

export function soLinkCategoryMismatch(
  po: { itemCode: unknown; itemGroup: unknown },
  so: { item_code: string | null; item_group: string | null },
): SoLinkCategoryMismatch | null {
  if (group(po.itemGroup) === group(so.item_group)) return null;
  const isRenovationContractLineOfSameSku = group(so.item_group) === RENOVATION_CONTRACT_GROUP && sameCode(po.itemCode, so.item_code);
  if (isRenovationContractLineOfSameSku) return null;
  const poBound = isHardBoundLine(po.itemGroup as string | null, po.itemCode as string | null);
  if (!poBound && !isHardBoundLine(so.item_group, so.item_code)) return null;
  const poG = (po.itemGroup as string | null) ?? null;
  return {
    error: 'so_link_category_mismatch',
    message: `${String(po.itemCode ?? so.item_code ?? '').trim() || 'This line'} is ${poG ?? 'uncategorised'} here but ${so.item_group ?? 'uncategorised'} on its Sales Order line. Correct the category on one of them, then link it.`,
    itemGroup: poG,
    soItemGroup: so.item_group ?? null,
  };
}

export function firstSoLinkCategoryMismatch(
  items: Array<Record<string, unknown>>,
  soRows: Array<{ id: string; item_code: string | null; item_group: string | null }>,
  groupOf: (it: Record<string, unknown>) => string | null,
): (SoLinkCategoryMismatch & { soItemId: string }) | null {
  const byId = new Map(soRows.map((r) => [r.id, r]));
  for (const it of items) {
    const soItemId = it.soItemId as string | undefined;
    const so = soItemId ? byId.get(soItemId) : undefined;
    if (!soItemId || !so) continue;
    const bad = soLinkCategoryMismatch({ itemCode: it.itemCode, itemGroup: groupOf(it) }, so);
    if (bad) return { ...bad, soItemId };
  }
  return null;
}

const bound = (companyId: number | null, line: { item_group: string | null; item_code: string | null }, unitBound: ReadonlySet<string>) =>
  companyId === HARD_BOUND_COMPANY_ID && (isHardBoundLine(line.item_group, line.item_code) || unitBound.has(line.item_code ?? ''));

export function hardBoundUnlinkRefusal(
  companyId: number | null,
  line: { item_group: string | null; item_code: string | null },
  prevSoItemId: string | null,
  nextSoItemId: string | null,
  unitBound: ReadonlySet<string>,
): { error: 'hard_bound_unlink_refused'; message: string } | null {
  if (!prevSoItemId || nextSoItemId || !bound(companyId, line, unitBound)) return null;
  return {
    error: 'hard_bound_unlink_refused',
    message: 'This line is ordered for a customer\'s sales order and would count for no order unlinked. Pick the sales order line it is for, or remove the line.',
  };
}

export function hardBoundSplitRefusal(
  companyId: number | null,
  line: { item_group: string | null; item_code: string | null },
  unitBound: ReadonlySet<string>,
): { error: 'hard_bound_line_not_splittable'; message: string } | null {
  if (!bound(companyId, line, unitBound)) return null;
  return {
    error: 'hard_bound_line_not_splittable',
    message: 'A sofa, bedframe, Sofa Accessory, Works or Built-in line is bought for one sales order line and cannot be split. Add a line for each order instead.',
  };
}

export async function editedLineGroup(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped; see lib/sku-category.ts
  sb: any,
  companyId: number | null,
  prev: Record<string, unknown>,
  body: Record<string, unknown>,
): Promise<string | null | undefined> {
  if (body.itemGroup === undefined && body.itemCode === undefined) return undefined;
  const line = {
    materialKind: body.materialKind ?? prev.material_kind ?? 'mfg_product',
    itemCode: body.itemCode ?? prev.item_code,
  };
  const groupOf = await skuCategoryResolver(sb, [line], companyId);
  return groupOf({ ...line, itemGroup: body.itemGroup !== undefined ? body.itemGroup : prev.item_group });
}
