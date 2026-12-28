export type AuditFieldMap = Array<[camel: string, snake: string]>;

/* ── GRN line ──────────────────────────────────────────────────────────────
   unit_price_sen is the SUPPLIER's price on a receipt and is deliberately NOT
   a finance-gated key — the same call the already-shipped GRN POST row makes
   when it records totalSen ungated. unit_cost_sen IS gated, and is spelled
   to match AUDIT_FINANCE_FIELDS. */
export const GRN_LINE_AUDIT_FIELDS: AuditFieldMap = [
  ['qtyReceived', 'qty_received'],
  ['qtyAccepted', 'qty_accepted'],
  ['qtyRejected', 'qty_rejected'],
  ['rejectionReason', 'rejection_reason'],
  ['unitPriceSen', 'unit_price_sen'],
  ['discountSen', 'discount_sen'],
  ['unitCostSen', 'unit_cost_sen'],
  ['lineTotalSen', 'line_total_sen'],
  ['itemCode', 'item_code'],
  ['materialName', 'material_name'],
  ['supplierSku', 'supplier_sku'],
  ['itemGroup', 'item_group'],
  ['description', 'description'],
  ['uom', 'uom'],
  ['notes', 'notes'],
  ['deliveryDate', 'delivery_date'],
  ['rackId', 'rack_id'],
];

export const GRN_LINE_AUDIT_SELECT =
  'qty_received, qty_accepted, qty_rejected, rejection_reason, unit_price_sen, ' +
  'discount_sen, unit_cost_sen, line_total_sen, item_code, material_name, ' +
  'supplier_sku, item_group, description, uom, notes, delivery_date, rack_id';

/* ── Sales Invoice line ────────────────────────────────────────────────────
   unitCostSen / lineCostSen / lineMarginSen are the three keys
   AUDIT_FINANCE_FIELDS strips. lineTotalSen (what the customer is charged) is
   NOT one of them — that is the line #625 drew and this keeps. */
export const SI_LINE_AUDIT_FIELDS: AuditFieldMap = [
  ['qty', 'qty'],
  ['unitPriceSen', 'unit_price_sen'],
  ['discountSen', 'discount_sen'],
  ['taxSen', 'tax_sen'],
  ['unitCostSen', 'unit_cost_sen'],
  ['lineTotalSen', 'line_total_sen'],
  ['lineCostSen', 'line_cost_sen'],
  ['lineMarginSen', 'line_margin_sen'],
  ['itemCode', 'item_code'],
  ['itemGroup', 'item_group'],
  ['description', 'description'],
  ['uom', 'uom'],
  ['notes', 'notes'],
];

export const SI_LINE_AUDIT_SELECT =
  'qty, unit_price_sen, discount_sen, tax_sen, unit_cost_sen, ' +
  'line_total_sen, line_cost_sen, line_margin_sen, item_code, item_group, ' +
  'description, uom, notes';

export const PO_LINE_AUDIT_FIELDS: AuditFieldMap = [
  ['qty', 'qty'],
  ['unitPriceSen', 'unit_price_sen'],
  ['discountSen', 'discount_sen'],
  ['unitCostSen', 'unit_cost_sen'],
  ['lineTotalSen', 'line_total_sen'],
  ['itemCode', 'item_code'],
  ['materialName', 'material_name'],
  ['supplierSku', 'supplier_sku'],
  ['itemGroup', 'item_group'],
  ['description', 'description'],
  ['uom', 'uom'],
  ['notes', 'notes'],
  ['deliveryDate', 'delivery_date'],
  ['warehouseId', 'warehouse_id'],
  ['supplierDeliveryDate2', 'supplier_delivery_date_2'],
  ['supplierDeliveryDate3', 'supplier_delivery_date_3'],
  ['supplierDeliveryDate4', 'supplier_delivery_date_4'],
];

export const PO_LINE_AUDIT_SELECT =
  'qty, unit_price_sen, discount_sen, unit_cost_sen, line_total_sen, ' +
  'item_code, material_name, supplier_sku, item_group, description, uom, notes, ' +
  'delivery_date, warehouse_id, supplier_delivery_date_2, supplier_delivery_date_3, ' +
  'supplier_delivery_date_4';

export const PI_LINE_AUDIT_FIELDS: AuditFieldMap = [
  ['qty', 'qty'],
  ['unitPriceSen', 'unit_price_sen'],
  ['discountSen', 'discount_sen'],
  ['unitCostSen', 'unit_cost_sen'],
  ['lineTotalSen', 'line_total_sen'],
  ['itemCode', 'item_code'],
  ['materialName', 'material_name'],
  ['itemGroup', 'item_group'],
  ['description', 'description'],
  ['uom', 'uom'],
  ['notes', 'notes'],
  ['accountCode', 'account_code'],
];

export const PI_LINE_AUDIT_SELECT =
  'qty, unit_price_sen, discount_sen, unit_cost_sen, line_total_sen, ' +
  'item_code, material_name, item_group, description, uom, notes, account_code';

export function auditSelectGaps(fields: AuditFieldMap, select: string): string[] {
  const present = new Set(select.split(',').map((s) => s.trim()));
  return fields.map(([, snake]) => snake).filter((snake) => !present.has(snake));
}
