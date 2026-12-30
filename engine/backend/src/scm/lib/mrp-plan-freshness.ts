import { chunkIn } from './paginate-all';

const PO_NOT_SUPPLY = new Set(['CANCELLED', 'DRAFT']);

type PoLineSince = { so_item_id: string | null; po: { status: string | null } | null };

/**
 * The refusal when the MRP plan a buyer is ordering from is older than a purchase order already raised for the same
 * sales order lines, else null. An order from MRP has no quantity cap on pooled items, so a second buyer (or a second
 * tab) still looking at the old plan would order the same goods twice.
 *
 * `planAsOf` is the plan's own time as the page received it. A caller that sends none (an older page, the AI agent) is
 * let through as before. Call it before the first write.
 */
export async function mrpPlanStaleRefusal(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped
  sb: any,
  companyId: number | null,
  soItemIds: readonly string[],
  planAsOf: unknown,
): Promise<{ body: Record<string, unknown>; status: 409 | 503 } | null> {
  const asOf = typeof planAsOf === 'string' ? Date.parse(planAsOf) : NaN;
  const ids = [...new Set(soItemIds)];
  if (companyId === null || !Number.isFinite(asOf) || ids.length === 0) return null;
  const { data, error } = await chunkIn<PoLineSince>(ids, (batch, from, to) => sb
    .from('purchase_order_items')
    .select('so_item_id, po:purchase_orders!inner(status)')
    .eq('company_id', companyId)
    .in('so_item_id', batch)
    .gt('created_at', new Date(asOf).toISOString())
    .order('id')
    .range(from, to));
  if (error) {
    return {
      status: 503,
      body: { error: 'mrp_plan_check_failed', message: 'Could not check what was already ordered, so no PO was created. Please try again.' },
    };
  }
  const ordered = new Set(data
    .filter((line) => !PO_NOT_SUPPLY.has(String(line.po?.status ?? '').toUpperCase()))
    .map((line) => String(line.so_item_id)));
  if (ordered.size === 0) return null;
  return {
    status: 409,
    body: {
      error: 'mrp_plan_stale',
      message: 'Some of these lines were put on a PO after this list was worked out. Refresh the list and order what is still short.',
      soItemIds: [...ordered],
    },
  };
}

/** Refusals POST /from-sos gives before it writes anything, so its request key can be used again. */
export const FROM_SOS_NO_WRITE: ReadonlySet<string> = new Set([
  'mrp_plan_stale', 'mrp_plan_check_failed', 'so_line_cancelled', 'qty_exceeds_remaining', 'so_not_orderable', 'missing_bindings',
  'po_not_editable', 'supplier_mismatch', 'one_so_per_po',
]);
