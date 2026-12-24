export type SoSourceLine = {
  id: string;
  doc_no: string | null;
  item_code: string | null;
  qty: number;
  po_qty_picked: number;
};

const norm = (v: unknown) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

export type SoLinkMismatch = {
  error: 'so_link_material_mismatch';
  reason: string;
  soItemCode: string | null;
  itemCode: string | null;
  soItemId: string;
};

/**
 * The FIRST line whose `soItemId` names a sales-order line for a different
 * product, or null when every linked line agrees with its source.
 *
 * A line with no `soItemId` is a manual purchase and is not this function's
 * business. A `soItemId` that resolves to nothing is not this function's
 * business either — the caller's company-scope check refuses that with 404
 * `so_line_not_found` before this runs; if one reaches here anyway it is
 * refused, because an unresolvable source cannot be asserted equal to anything.
 */
export function soLinkItemMismatch(
  items: Array<Record<string, unknown>>,
  soRows: SoSourceLine[],
): SoLinkMismatch | null {
  const byId = new Map(soRows.map((r) => [r.id, r]));
  for (const it of items) {
    const soItemId = it.soItemId as string | undefined;
    if (!soItemId) continue;
    const soRow = byId.get(soItemId);
    const soCode = norm(soRow?.item_code);
    const poCode = norm(it.itemCode);
    if (soCode && soCode === poCode) continue;
    return {
      error: 'so_link_material_mismatch',
      reason: `This line orders ${String(it.itemCode ?? '')}, but the picked Sales Order line is for ${soRow?.item_code ?? '(no item)'}. Pick the matching line, or leave the source blank.`,
      soItemCode: soRow?.item_code ?? null,
      itemCode: (it.itemCode as string | undefined) ?? null,
      soItemId,
    };
  }
  return null;
}
