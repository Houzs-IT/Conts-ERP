import {
  isAdjustmentReasonCode,
  computeVariantKey,
  adjustmentIncreaseErrors,
  buildVariantSummary,
  type VariantAttrs,
} from '../shared';

export type AdjustmentLine = {
  line_no: number;
  item_code: string;
  product_name: string | null;
  item_group: string | null;
  variants: Record<string, unknown> | null;
  description2: string | null;
  variant_key: string;
  batch_no: string | null;
  qty: number;
  unit_cost_sen: number | null;
  reason_code: string;
  notes: string | null;
  increase_errors: string[];
};

export type LinesParse =
  | { ok: true; lines: AdjustmentLine[] }
  | { ok: false; error: string; message: string };

export function linesFromBody(body: Record<string, unknown>): unknown[] | null {
  if (Array.isArray(body.lines)) return body.lines;
  if (body.itemCode != null) return [{ ...body, qty: body.qtyDelta }];
  return null;
}

const str = (v: unknown): string => (v == null ? '' : String(v)).trim();

export function parseAdjustmentLines(raw: unknown[]): LinesParse {
  if (raw.length === 0) return { ok: false, error: 'lines_required', message: 'Add at least one line.' };
  const lines: AdjustmentLine[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const it = (raw[i] ?? {}) as Record<string, unknown>;
    const at = `Line ${i + 1}`;
    const itemCode = str(it.itemCode);
    if (!itemCode) return { ok: false, error: 'invalid_line', message: `${at}: pick a SKU.` };
    const qty = Number(it.qty);
    if (!Number.isInteger(qty) || qty === 0) {
      return { ok: false, error: 'invalid_qty_delta', message: `${at} (${itemCode}): qty must be a whole number other than 0.` };
    }
    const reasonCode = str(it.reasonCode);
    if (!isAdjustmentReasonCode(reasonCode)) {
      return { ok: false, error: 'reason_required', message: `${at} (${itemCode}): pick a reason.` };
    }
    const itemGroup = str(it.itemGroup) || null;
    const variants = (it.variants as Record<string, unknown> | null | undefined) ?? null;
    const batchNo = str(it.batchNo) || null;
    const variantKey = it.variantKey != null
      ? String(it.variantKey)
      : qty > 0 ? computeVariantKey(itemGroup, (variants as VariantAttrs | null) ?? null) : '';
    const cost = Number(it.unitCostSen ?? 0);
    lines.push({
      line_no: i + 1,
      item_code: itemCode,
      product_name: str(it.productName) || null,
      item_group: itemGroup,
      variants,
      description2: buildVariantSummary(String(itemGroup ?? ''), variants) || null,
      variant_key: variantKey,
      batch_no: batchNo,
      qty,
      unit_cost_sen: Number.isFinite(cost) && cost > 0 ? Math.round(cost) : null,
      reason_code: reasonCode,
      notes: str(it.notes) || null,
      increase_errors: qty > 0 ? adjustmentIncreaseErrors(itemGroup, variants, batchNo, itemCode) : [],
    });
  }
  return { ok: true, lines };
}

/** The refusal for codes that are not SKUs (experience walk W4-18: "ACC-HKA-LONG", the SKU is ACC-HKA-LONGPILLOW, took a
    piece of stock no screen shows). Owner decision C6: only a catalogued SKU goes on a document. */
export function notASkuRefusal(codes: readonly string[]): { error: 'unknown_item_code'; message: string; unknown: string[] } {
  const named = codes.length === 1 ? codes[0] : `${codes.slice(0, -1).join(', ')} and ${codes[codes.length - 1]}`;
  return {
    error: 'unknown_item_code',
    message: codes.length === 1 ? `${named} is not a SKU. Pick one from the list.` : `${named} are not SKUs. Pick them from the list.`,
    unknown: [...codes],
  };
}

export type BucketRow = { item_code: string; variant_key: string | null; batch_no: string | null; qty: number };
export type Bucket = { item_code: string; variant_key: string; batch_no: string | null };

export const bucketKeyOf = (r: { item_code: string; variant_key: string | null; batch_no: string | null }): string =>
  JSON.stringify([r.item_code, r.variant_key ?? '', r.batch_no || null]);

export type BucketDelta = { bucket: Bucket; oldNet: number; newNet: number; delta: number };

export function bucketDeltas(moved: readonly BucketRow[], wanted: readonly BucketRow[]): BucketDelta[] {
  const acc = new Map<string, BucketDelta>();
  const touch = (r: BucketRow) => {
    const k = bucketKeyOf(r);
    let d = acc.get(k);
    if (!d) {
      d = { bucket: { item_code: r.item_code, variant_key: r.variant_key ?? '', batch_no: r.batch_no || null }, oldNet: 0, newNet: 0, delta: 0 };
      acc.set(k, d);
    }
    return d;
  };
  for (const r of wanted) touch(r).newNet += Number(r.qty);
  for (const r of moved) touch(r).oldNet += Number(r.qty);
  const out: BucketDelta[] = [];
  for (const d of acc.values()) {
    d.delta = d.newNet - d.oldNet;
    if (d.delta !== 0) out.push(d);
  }
  return out;
}

export function writtenOffUnitCostSen(moved: ReadonlyArray<BucketRow & { unit_cost_sen: number | null }>, key: string): number {
  let qty = 0;
  let sen = 0;
  for (const m of moved) {
    if (bucketKeyOf(m) !== key || Number(m.qty) >= 0) continue;
    const q = Math.abs(Number(m.qty));
    qty += q;
    sen += q * Number(m.unit_cost_sen ?? 0);
  }
  return qty > 0 ? Math.round(sen / qty) : 0;
}

export function bucketLabel(b: Bucket): string {
  return `${b.item_code}${b.variant_key ? ` (${b.variant_key})` : ''}${b.batch_no ? ` batch ${b.batch_no}` : ''}`;
}
