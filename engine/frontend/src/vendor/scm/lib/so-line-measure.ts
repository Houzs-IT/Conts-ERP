export const MEASURED_UOMS: ReadonlySet<string> = new Set(['FT', 'SQFT', 'M', 'SQM', 'MM', 'CM', 'INCH', 'SQIN']);

export const isMeasuredUom = (uom: string | null | undefined): boolean => MEASURED_UOMS.has(String(uom ?? '').trim().toUpperCase());

export function formLineOf(it: { qty?: number | null; unit_price_sen?: number | null; measure?: string | number | null; measure_rate_sen?: number | null }): { qty: number; unitPriceSen: number; measured: boolean } {
  if (it.measure != null && it.measure !== '') {
    return { qty: Number(it.measure), unitPriceSen: it.measure_rate_sen ?? it.unit_price_sen ?? 0, measured: true };
  }
  return { qty: it.qty ?? 1, unitPriceSen: it.unit_price_sen ?? 0, measured: false };
}

export function qtySaveFields(qty: number, wasMeasured: boolean): { qty: number; measure?: number | null } {
  if (!Number.isInteger(qty)) return { qty: 1, measure: Math.round(qty * 1000) / 1000 };
  return wasMeasured ? { qty, measure: null } : { qty };
}

export function amendQtyFields(qty: number): { newQty: number; newMeasure?: number } {
  if (!Number.isInteger(qty)) return { newQty: 1, newMeasure: Math.round(qty * 1000) / 1000 };
  return { newQty: qty };
}

export function qtyText(it: { qty?: number | null; measure?: string | number | null; measure_uom?: string | null }): string {
  if (it.measure != null && it.measure !== '') return `${Number(it.measure)} ${String(it.measure_uom ?? '').toUpperCase()}`.trim();
  return String(it.qty ?? '');
}
