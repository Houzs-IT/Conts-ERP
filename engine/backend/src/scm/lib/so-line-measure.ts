import { formatMeasure, MEASURE_SCALE, parseMeasureMilli, roundDiv } from '../shared/renovation-money';

export const MEASURED_UOMS: ReadonlySet<string> = new Set(['FT', 'SQFT', 'M', 'SQM', 'MM', 'CM', 'INCH', 'SQIN']);

export const isMeasuredUom = (uom: string | null | undefined): boolean => MEASURED_UOMS.has(String(uom ?? '').trim().toUpperCase());

export interface LineMeasure { milli: number; uom: string }

export function requestedMeasure(raw: unknown, skuUom: string | null | undefined): LineMeasure | null | undefined | { error: string } {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const milli = parseMeasureMilli(raw as string | number);
  if (milli === null) return null;
  if (!Number.isFinite(milli) || milli <= 0) return { error: 'The size must be a positive number with up to 3 decimals.' };
  const uom = String(skuUom ?? '').trim().toUpperCase();
  if (!isMeasuredUom(uom)) return { error: `This item is counted in ${uom || 'pieces'}, so its quantity must be a whole number.` };
  return { milli, uom };
}

export const isMeasureError = (m: unknown): m is { error: string } => typeof m === 'object' && m !== null && 'error' in m;

export const measuredSen = (milli: number, perUnitSen: number): number => roundDiv(milli * perUnitSen, MEASURE_SCALE);

export function measuredLineFields(m: LineMeasure, rateSen: number, unitCostSen: number) {
  return {
    qty: 1,
    unit_price_sen: measuredSen(m.milli, rateSen),
    line_cost_sen: measuredSen(m.milli, unitCostSen),
    unit_cost_sen: measuredSen(m.milli, unitCostSen),
    measure: formatMeasure(m.milli),
    measure_uom: m.uom,
    measure_rate_sen: rateSen,
  };
}

export const NO_MEASURE = { measure: null, measure_uom: null, measure_rate_sen: null } as const;

export function measureLabel(measure: string | number | null | undefined, uom: string | null | undefined): string | null {
  if (measure === null || measure === undefined || measure === '') return null;
  const milli = parseMeasureMilli(String(Number(measure)));
  if (milli === null || !Number.isFinite(milli)) return null;
  return `${formatMeasure(milli)} ${String(uom ?? '').toUpperCase()}`.trim();
}

export async function measuresForLines(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped
  sb: any,
  companyId: number | null | undefined,
  lines: ReadonlyArray<{ itemCode?: unknown; measure?: unknown } | undefined>,
): Promise<{ ok: true; byIdx: Map<number, LineMeasure> } | { ok: false; lineIdx: number; itemCode: string; reason: string }> {
  const byIdx = new Map<number, LineMeasure>();
  const asking = lines.map((l, i) => ({ l, i })).filter(({ l }) => l && l.measure !== undefined && l.measure !== null && l.measure !== '');
  if (asking.length === 0) return { ok: true, byIdx };
  const codes = [...new Set(asking.map(({ l }) => String(l?.itemCode ?? '').trim()).filter(Boolean))];
  let q = sb.from('mfg_products').select('code, uom').in('code', codes);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q;
  if (error) throw new Error(`sku_uom_load_failed: ${error.message}`);
  const uomOf = new Map(((data ?? []) as Array<{ code: string; uom: string | null }>).map((p) => [p.code, p.uom]));
  for (const { l, i } of asking) {
    const itemCode = String(l?.itemCode ?? '').trim();
    const m = requestedMeasure(l?.measure, uomOf.get(itemCode));
    if (isMeasureError(m)) return { ok: false, lineIdx: i, itemCode, reason: m.error };
    if (m) byIdx.set(i, m);
  }
  return { ok: true, byIdx };
}

export async function measureForApply(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped
  sb: any,
  companyId: number | null | undefined,
  itemCode: string,
  raw: unknown,
): Promise<LineMeasure | undefined> {
  if (raw === null || raw === undefined) return undefined;
  const r = await measuresForLines(sb, companyId, [{ itemCode, measure: raw }]);
  return r.ok ? r.byIdx.get(0) : undefined;
}
