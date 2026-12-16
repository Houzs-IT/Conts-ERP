// ----------------------------------------------------------------------------
// The view scm.v_po_line_projects (migration 0491) over the in-memory tables of
// fake-postgrest.ts, worked out afresh each time it is read, so a test sees what
// its own writes did. TEST HELPER ONLY — nothing the Worker ships imports it.
// tests-pg/poLineProjects.pg.test.ts holds it to the SQL on the same rows.
// ----------------------------------------------------------------------------
import type { Row } from './fake-postgrest';

export function poLineProjectRows(tables: Partial<Record<string, Row[]>>): Row[] {
  const find = (table: string, key: string, value: unknown): Row | undefined =>
    value == null ? undefined : tables[table]?.find((r) => String(r[key]) === String(value));
  return (tables.purchase_order_items ?? []).flatMap((i) => {
    const po = find('purchase_orders', 'id', i.purchase_order_id);
    if (!po) return [];
    const so = find('mfg_sales_orders', 'doc_no', find('mfg_sales_order_items', 'id', i.so_item_id)?.doc_no);
    const material = find('production_order_materials', 'id', i.production_material_id);
    /* A suite that seeds the order inside its material (an embedded read) needs no table of them. */
    const order = find('production_orders', 'id', material?.production_order_id) ?? material?.order;
    const from = so?.project_id != null ? 'sales order' : order?.project_id != null ? 'production order'
      : i.project_id != null ? 'line' : po.project_id != null ? 'po' : null;
    return [{
      po_item_id: i.id, purchase_order_id: i.purchase_order_id, company_id: po.company_id, line_no: i.line_no ?? null, line_total_sen: i.line_total_sen ?? null,
      project_id: so?.project_id ?? order?.project_id ?? i.project_id ?? po.project_id ?? null, project_from: from,
    }];
  });
}

/** Adds the view to a fake's tables. */
export function withPoLineProjects<T extends Record<string, Row[]>>(tables: T): T {
  Object.defineProperty(tables, 'v_po_line_projects', { enumerable: true, get: () => poLineProjectRows(tables) });
  return tables;
}
