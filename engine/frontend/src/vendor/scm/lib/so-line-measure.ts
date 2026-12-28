/* A sales order line measured by length or area (owner, 2 Dec 2026, option A). The server stores a decimal qty as ONE
   piece with a size (engine/backend/src/scm/lib/so-line-measure.ts): qty 1, unit price = size x rate. The screens keep
   showing the size as the qty and the rate as the unit price; these helpers turn one into the other. */

/** Units whose quantity may be a decimal, the same list as the server's. */
export const MEASURED_UOMS: ReadonlySet<string> = new Set(['FT', 'SQFT', 'M', 'SQM', 'MM', 'CM', 'INCH', 'SQIN']);

export const isMeasuredUom = (uom: string | null | undefined): boolean => MEASURED_UOMS.has(String(uom ?? '').trim().toUpperCase());

/** Why a decimal qty on a counted unit cannot be saved (experience walk W1-17: 2.5 on a PCS item silently became 2; the
    typed qty now stays, red, with this). */
export const wholeQtyWords = (uom: string | null | undefined): string => `${String(uom ?? '').trim().toUpperCase() || 'UNIT'} items take whole numbers.`;

/** The lines of a form whose qty is a decimal on a unit counted in whole pieces, as save problems. `takesDecimal` is
    the page's own rule for a line (a measured unit, or a quotation line with no unit yet). */
export function wholeQtyProblems<L extends { itemCode: string; uom: string; qty: number }>(
  lines: readonly L[],
  takesDecimal: (line: L) => boolean,
): Array<{ code: string; message: string; line: string; field: string }> {
  return lines.flatMap((l, i) => (l.itemCode.trim() && !Number.isInteger(l.qty) && !takesDecimal(l)
    ? [{ code: 'qty_not_whole', message: `Line ${i + 1} (${l.itemCode.trim()}): ${wholeQtyWords(l.uom)}`, line: String(i + 1), field: 'Qty' }]
    : []));
}

/** The saved line as the form shows it: a measured line's qty is its size, its unit price the rate per unit. */
export function formLineOf(it: { qty?: number | null; unit_price_sen?: number | null; measure?: string | number | null; measure_rate_sen?: number | null }): { qty: number; unitPriceSen: number; measured: boolean } {
  if (it.measure != null && it.measure !== '') {
    return { qty: Number(it.measure), unitPriceSen: it.measure_rate_sen ?? it.unit_price_sen ?? 0, measured: true };
  }
  return { qty: it.qty ?? 1, unitPriceSen: it.unit_price_sen ?? 0, measured: false };
}

/** What a line save sends for the form's qty: a decimal is one measured piece; a whole number on a line that was
    measured clears the size (the line becomes a count); otherwise the qty as it always was. */
export function qtySaveFields(qty: number, wasMeasured: boolean): { qty: number; measure?: number | null } {
  if (!Number.isInteger(qty)) return { qty: 1, measure: Math.round(qty * 1000) / 1000 };
  return wasMeasured ? { qty, measure: null } : { qty };
}

/** The same for an amendment line. A whole qty on a measured line needs no flag: the server clears the size when a
    request moves the qty without one. */
export function amendQtyFields(qty: number): { newQty: number; newMeasure?: number } {
  if (!Number.isInteger(qty)) return { newQty: 1, newMeasure: Math.round(qty * 1000) / 1000 };
  return { newQty: qty };
}

/** "20.5 FT" for a measured line, else the plain count. */
export function qtyText(it: { qty?: number | null; measure?: string | number | null; measure_uom?: string | null }): string {
  if (it.measure != null && it.measure !== '') return `${Number(it.measure)} ${String(it.measure_uom ?? '').toUpperCase()}`.trim();
  return String(it.qty ?? '');
}
