export const PO_DEAD_FOR_RECEIPT: readonly string[] = ['DRAFT', 'CANCELLED'];

export const poDeadForReceiptSql = (): string =>
  `(${PO_DEAD_FOR_RECEIPT.map((s) => `"${s}"`).join(',')})`;

export const OUTSTANDING_PAGE = 1000;
export const OUTSTANDING_MAX_PAGES = 20;

type QueryError = { message: string; code?: string } | null;

export type RawPage = PromiseLike<{ data: unknown[] | null; error: QueryError }>;

export type OutstandingPageResult<T> = { data: T[] | null; error: QueryError; truncated: boolean };

export async function pageWithTruncation<T>(
  makeQuery: (from: number, to: number) => RawPage,
): Promise<OutstandingPageResult<T>> {
  const all: T[] = [];
  for (let page = 0; page < OUTSTANDING_MAX_PAGES; page++) {
    const from = page * OUTSTANDING_PAGE;
    const { data, error } = await makeQuery(from, from + OUTSTANDING_PAGE - 1);
    if (error) return { data: null, error, truncated: false };
    const rows = (data ?? []) as T[];
    all.push(...rows);
    if (rows.length < OUTSTANDING_PAGE) return { data: all, error: null, truncated: false };
  }
  return { data: all, error: null, truncated: true };
}

export function parsePoIdScope(raw: string | undefined | null): string[] {
  return [...new Set((raw ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
}

export type ScopedPo = {
  poId: string;
  poDocNo: string | null;
  status: string | null;
  onHold: boolean | null;
  receivable: boolean;
  candidateLines: number;
  outstandingLines: number;
  /** An in-house PO received by completing its production order: no line goes on a goods receipt. */
  inHouse?: boolean;
};

export type OutstandingScope = {
  requestedPoIds: string[];
  pos: ScopedPo[];
  unknownPoIds: string[];
  truncated: boolean;
  headerReadFailed?: boolean;
  scanned: number;
};

export type CountableRow = {
  purchase_order_id: string;
  qty: number;
  received_qty: number | null;
  po: { po_number?: string | null; status?: string | null; on_hold?: boolean | null } | null;
};

export type OutstandingPoRow = {
  id: string; purchase_order_id: string; material_kind: string; item_code: string;
  material_name: string; supplier_sku: string | null; item_group: string | null;
  description: string | null;
  qty: number; received_qty: number | null; unit_price_sen: number;
  warehouse_id: string | null; variants: unknown; delivery_date: string | null;
  supplier_delivery_date_2: string | null;
  supplier_delivery_date_3: string | null;
  supplier_delivery_date_4: string | null;
  po: {
    id: string; po_number: string; supplier_id: string; status: string;
    po_date: string; expected_at: string | null; purchase_location_id: string | null;
    supplier_delivery_date_2: string | null;
    supplier_delivery_date_3: string | null;
    supplier_delivery_date_4: string | null;
    supplier: { code: string; name: string } | null;
  };
};

const OUTSTANDING_SELECT = `
      id, purchase_order_id, material_kind, item_code, material_name, supplier_sku, item_group,
      description, qty, received_qty, unit_price_sen, warehouse_id, variants, delivery_date,
      supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4,
      po:purchase_orders!inner ( id, po_number, supplier_id, status, on_hold, po_date, expected_at,
        supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4,
        purchase_location_id, supplier:suppliers ( code, name ) )
    `;

/**
 * The whole read: paged, scoped in SQL, filtered, and explained.
 *
 * `scopeQuery` is the CALLER's company predicate, passed in rather than imported,
 * so this module cannot be the place a company scope goes missing — it has no
 * `Context` and cannot silently degrade to no predicate. The SCM client is
 * service-role and bypasses RLS, so that predicate is the entire tenant
 * boundary (CLAUDE.md).
 *
 * `isReceivable` is likewise the caller's, so the picker and the converter cannot
 * disagree about which statuses accept a receipt.
 */
export async function loadOutstandingPoLines(args: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped supabase-js client this tree passes around
  sb: any;
  scopeQuery: <Q>(q: Q) => Q;
  requestedPoIds: string[];
  isReceivable: (po: { status?: string | null; on_hold?: boolean | null } | null) => boolean;
}): Promise<
  | { error: string }
  | { error: null; rows: OutstandingPoRow[]; scope: OutstandingScope }
> {
  const { sb, scopeQuery, requestedPoIds, isReceivable } = args;

  const { data, error, truncated } = await pageWithTruncation<OutstandingPoRow>((from, to) => {
    let q = scopeQuery(
      sb.from('purchase_order_items').select(OUTSTANDING_SELECT)
        .not('po.status', 'in', poDeadForReceiptSql()),
    );
    if (requestedPoIds.length > 0) q = q.in('purchase_order_id', requestedPoIds);
    return q.order('id').range(from, to);
  });
  if (error) return { error: error.message };

  const candidates = data ?? [];
  const rows = candidates
    .filter((r) => isReceivable(r.po))
    .filter((r) => remainingOf(r) > 0);

  const headerStatuses = new Map<string, { poDocNo: string | null; status: string | null; onHold: boolean | null }>();
  const missing = requestedPoIds.filter((id) => !candidates.some((r) => r.purchase_order_id === id));
  let headerReadFailed = false;
  if (missing.length > 0) {
    const { data: hdrs, error: hdrErr } = await scopeQuery(
      sb.from('purchase_orders').select('id, po_number, status, on_hold'),
    ).in('id', missing);
    if (hdrErr) {
      headerReadFailed = true;
    } else {
      for (const h of (hdrs ?? []) as Array<{ id: string; po_number: string | null; status: string | null; on_hold: boolean | null }>) {
        headerStatuses.set(h.id, { poDocNo: h.po_number, status: h.status, onHold: h.on_hold ?? null });
      }
    }
  }

  return {
    error: null,
    rows,
    scope: {
      ...explainOutstanding(requestedPoIds, candidates, headerStatuses, truncated, isReceivable),
      headerReadFailed,
    },
  };
}

export const remainingOf = (r: { qty: number; received_qty: number | null }): number =>
  r.qty - (r.received_qty ?? 0);

export function explainOutstanding(
  requestedPoIds: string[],
  rows: CountableRow[],
  headerStatuses: Map<string, { poDocNo: string | null; status: string | null; onHold: boolean | null }>,
  truncated: boolean,
  isReceivable: (po: { status?: string | null; on_hold?: boolean | null } | null) => boolean,
): OutstandingScope {
  const byPo = new Map<string, { docNo: string | null; status: string | null; onHold: boolean | null; candidate: number; outstanding: number }>();
  for (const r of rows) {
    const e = byPo.get(r.purchase_order_id) ?? {
      docNo: r.po?.po_number ?? null, status: r.po?.status ?? null,
      onHold: r.po?.on_hold ?? null, candidate: 0, outstanding: 0,
    };
    e.candidate += 1;
    if (remainingOf(r) > 0) e.outstanding += 1;
    byPo.set(r.purchase_order_id, e);
  }

  const pos: ScopedPo[] = [];
  const unknownPoIds: string[] = [];
  for (const id of requestedPoIds) {
    const seen = byPo.get(id);
    const header = headerStatuses.get(id);
    if (!seen && !header) { unknownPoIds.push(id); continue; }
    const status = seen?.status ?? header?.status ?? null;
    const onHold = seen?.onHold ?? header?.onHold ?? null;
    pos.push({
      poId: id,
      poDocNo: seen?.docNo ?? header?.poDocNo ?? null,
      status,
      onHold,
      receivable: isReceivable({ status, on_hold: onHold }),
      candidateLines: seen?.candidate ?? 0,
      outstandingLines: seen?.outstanding ?? 0,
    });
  }

  return { requestedPoIds, pos, unknownPoIds, truncated, scanned: rows.length };
}

export async function toOutstandingPoItems(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped supabase-js client this tree passes around
  sb: any,
  rows: OutstandingPoRow[],
  effectiveDelivery: (...dates: Array<string | null>) => string | null,
) {
  const effWh = (r: OutstandingPoRow): string | null => r.warehouse_id ?? r.po.purchase_location_id ?? null;

  const whIds = [...new Set(rows.map((r) => effWh(r)).filter((x): x is string => Boolean(x)))];
  const whById = new Map<string, { code: string; name: string }>();
  if (whIds.length > 0) {
    const { data: whs, error: whErr } = await sb.from('warehouses').select('id, code, name').in('id', whIds);
    if (whErr) console.error(`outstanding-po-items: warehouse lookup failed, names will be blank: ${whErr.message}`);
    for (const w of (whs ?? []) as Array<{ id: string; code: string; name: string }>) {
      whById.set(w.id, { code: w.code, name: w.name });
    }
  }

  const outstanding = rows.map((r) => {
    const effWhId = effWh(r);
    const wh = effWhId ? whById.get(effWhId) ?? null : null;
    return {
      poItemId:        r.id,
      poId:            r.po.id,
      poDocNo:         r.po.po_number,
      itemCode:        r.item_code,
      supplierSku:     r.supplier_sku ?? null,
      description:     r.description ?? r.material_name,
      itemGroup:       r.item_group ?? '',
      qty:             r.qty,
      receivedQty:     r.received_qty ?? 0,
      remainingQty:    r.qty - (r.received_qty ?? 0),
      unitPriceSen:  r.unit_price_sen,
      warehouseId:     r.warehouse_id,
      variants:        r.variants,
      deliveryDate:    effectiveDelivery(
        r.delivery_date,
        r.supplier_delivery_date_2,
        r.supplier_delivery_date_3,
        r.supplier_delivery_date_4,
      ),
      supplierId:      r.po.supplier_id,
      supplierCode:    r.po.supplier?.code ?? '',
      supplierName:    r.po.supplier?.name ?? '',
      poDate:          r.po.po_date,
      expectedAt:      effectiveDelivery(
        r.po.expected_at,
        r.po.supplier_delivery_date_2,
        r.po.supplier_delivery_date_3,
        r.po.supplier_delivery_date_4,
      ),
      warehouseLocationId:   effWhId,
      warehouseLocationCode: wh?.code ?? null,
      warehouseLocationName: wh?.name ?? null,
    };
  });
  return outstanding;
}
