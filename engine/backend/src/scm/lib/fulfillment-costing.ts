/* ── The freeze decision (the money-path half) ──────────────────────────────
   restampDoActualCost overwrites delivery_order_items.unit_cost_sen IN PLACE
   every time it runs — at ship, at line-set change, and (via recost.ts) when a
   supplier PI lands. That in-place overwrite is exactly what collapses ② into ③
   after a PI, destroying the three-way split. ship_cost_sen (mig 0143) is the
   snapshot that survives it: freeze the ship-time FIFO unit cost ONCE, the first
   time a DO is costed after shipping (ship_cost_sen still NULL), and NEVER
   overwrite it — so a later recost re-running the same path leaves the frozen ②
   untouched. Returning `undefined` means "do not write the column", which keeps
   the freeze idempotent by construction rather than by a caller remembering to
   guard. */
export function freezeShipCost(current: number | null | undefined, unitCost: number): number | undefined {
  return current == null ? unitCost : undefined;
}

export type DoLineCost = {
  qty: number | null;
  unit_cost_sen: number | null;
  line_cost_sen: number | null;
  ship_cost_sen: number | null;
};

export type SiLineCost = {
  qty: number | null;
  unit_cost_sen: number | null;
  line_cost_sen: number | null;
};

const n = (v: number | null | undefined): number => Number(v ?? 0);
const roundUnit = (line: number, qty: number): number | null => (qty > 0 ? Math.round(line / qty) : null);

export type DoAggregate = {
  present: boolean;
  qty: number;
  shipUnitSen: number | null;
  shipLineSen: number;
  liveUnitSen: number | null;
  liveLineSen: number;
  isLegacy: boolean;
};

export function aggregateDoLines(lines: DoLineCost[]): DoAggregate {
  if (lines.length === 0) {
    return { present: false, qty: 0, shipUnitSen: null, shipLineSen: 0, liveUnitSen: null, liveLineSen: 0, isLegacy: false };
  }
  let qty = 0;
  let liveLine = 0;
  let shipLine = 0;
  let anyShipNull = false;
  for (const l of lines) {
    const q = n(l.qty);
    qty += q;
    // line_cost_sen is authoritative when present; unit*qty is the fall-back
    // for a row the writer only stamped a unit cost onto.
    liveLine += l.line_cost_sen != null ? n(l.line_cost_sen) : n(l.unit_cost_sen) * q;
    if (l.ship_cost_sen == null) anyShipNull = true;
    else shipLine += n(l.ship_cost_sen) * q;
  }
  const liveUnit = roundUnit(liveLine, qty);
  if (anyShipNull) {
    return { present: true, qty, shipUnitSen: liveUnit, shipLineSen: liveLine, liveUnitSen: liveUnit, liveLineSen: liveLine, isLegacy: true };
  }
  return { present: true, qty, shipUnitSen: roundUnit(shipLine, qty), shipLineSen: shipLine, liveUnitSen: liveUnit, liveLineSen: liveLine, isLegacy: false };
}

export type SiAggregate = { present: boolean; qty: number; unitSen: number | null; lineSen: number };

export function aggregateSiLines(lines: SiLineCost[]): SiAggregate {
  if (lines.length === 0) return { present: false, qty: 0, unitSen: null, lineSen: 0 };
  let qty = 0;
  let line = 0;
  for (const l of lines) {
    const q = n(l.qty);
    qty += q;
    line += l.line_cost_sen != null ? n(l.line_cost_sen) : n(l.unit_cost_sen) * q;
  }
  return { present: true, qty, unitSen: roundUnit(line, qty), lineSen: line };
}

export type LineDims = {
  so_item_id: string;
  doc_no: string;
  item_code: string;
  item_name: string | null;
  category: string | null;
  customer_state: string | null;
  menu: string | null;
  qty: number;
};

export type LineComparison = LineDims & {
  order_unit_sen: number;
  order_line_sen: number;
  do_present: boolean;
  do_unit_sen: number | null;
  do_line_sen: number;
  do_cost_is_legacy: boolean;
  si_present: boolean;
  si_unit_sen: number | null;
  si_line_sen: number;
  var_do_order_sen: number | null;
  var_do_order_pct: number | null;
  var_si_do_sen: number | null;
  var_si_do_pct: number | null;
  var_si_order_sen: number | null;
  var_si_order_pct: number | null;
  pending: boolean;
  max_abs_var_pct: number;
};

const pct = (delta: number, base: number | null): number | null =>
  base != null && base !== 0 ? (delta / base) * 100 : null;

export function computeLineComparison(input: {
  dims: LineDims;
  order: { unitSen: number; lineSen: number };
  doAgg: DoAggregate;
  siAgg: SiAggregate;
}): LineComparison {
  const { dims, order, doAgg, siAgg } = input;
  const oUnit = order.unitSen;
  const dUnit = doAgg.shipUnitSen;
  const sUnit = siAgg.unitSen;

  const varDoOrder = dUnit != null ? dUnit - oUnit : null;
  const varSiDo = sUnit != null && dUnit != null ? sUnit - dUnit : null;
  const varSiOrder = sUnit != null ? sUnit - oUnit : null;

  const doOrderPct = varDoOrder != null ? pct(varDoOrder, oUnit) : null;
  const siDoPct = varSiDo != null ? pct(varSiDo, dUnit) : null;
  const siOrderPct = varSiOrder != null ? pct(varSiOrder, oUnit) : null;

  const absPcts = [doOrderPct, siDoPct].filter((p): p is number => p != null).map(Math.abs);
  const maxAbs = absPcts.length > 0 ? Math.max(...absPcts) : 0;

  return {
    ...dims,
    order_unit_sen: oUnit,
    order_line_sen: order.lineSen,
    do_present: doAgg.present,
    do_unit_sen: dUnit,
    do_line_sen: doAgg.shipLineSen,
    do_cost_is_legacy: doAgg.isLegacy,
    si_present: siAgg.present,
    si_unit_sen: sUnit,
    si_line_sen: siAgg.lineSen,
    var_do_order_sen: varDoOrder,
    var_do_order_pct: doOrderPct,
    var_si_do_sen: varSiDo,
    var_si_do_pct: siDoPct,
    var_si_order_sen: varSiOrder,
    var_si_order_pct: siOrderPct,
    pending: !siAgg.present,
    max_abs_var_pct: maxAbs,
  };
}

export type FulfilmentCostingFilterOpts = {
  minVariancePct?: number | null;
  pendingOnly?: boolean;
};

export function filterRows(rows: LineComparison[], opts: FulfilmentCostingFilterOpts): LineComparison[] {
  let out = rows;
  if (opts.pendingOnly) out = out.filter((r) => r.pending);
  if (opts.minVariancePct != null) {
    const min = opts.minVariancePct;
    out = out.filter((r) => r.max_abs_var_pct >= min);
  }
  return out;
}

export type CostingSummary = {
  lines: number;
  order_cost_sen: number;
  do_cost_sen: number;
  si_cost_sen: number;
  variance_sen: number;
  variance_pct: number | null;
  pending_count: number;
  legacy_count: number;
};

export function summarize(rows: LineComparison[]): CostingSummary {
  let order = 0;
  let doC = 0;
  let si = 0;
  let pending = 0;
  let legacy = 0;
  for (const r of rows) {
    order += r.order_line_sen;
    doC += r.do_line_sen;
    si += r.si_line_sen;
    if (r.pending) pending += 1;
    if (r.do_cost_is_legacy) legacy += 1;
  }
  const variance = si - order;
  return {
    lines: rows.length,
    order_cost_sen: order,
    do_cost_sen: doC,
    si_cost_sen: si,
    variance_sen: variance,
    variance_pct: order !== 0 ? (variance / order) * 100 : null,
    pending_count: pending,
    legacy_count: legacy,
  };
}

export type CostingDimension = 'item' | 'category' | 'menu' | 'state';

const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  sofa: 'Sofa',
  bedframe: 'Bedframe',
  mattress: 'Mattress',
  accessory: 'Accessory',
  service: 'Service',
  others: 'Others (uncategorised)',
};

/** Escape the LIKE metacharacters so a value can be handed to `ilike` and mean
 *  "equals, ignoring case" instead of "matches this pattern". Without it a
 *  category containing `%` or `_` would silently match unrelated rows. */
export function escapeLikeLiteral(value: string): string {
  return value.replace(/([\\%_])/g, '\\$1');
}

export function normaliseCategoryKey(raw: string | null | undefined): string {
  return String(raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function categoryLabel(raw: string | null | undefined): string {
  const key = normaliseCategoryKey(raw);
  if (!key) return 'Unspecified';
  return CATEGORY_LABELS[key] ?? String(raw).trim();
}

export function dimensionKeyLabel(row: LineComparison, dim: CostingDimension): { key: string; label: string } {
  switch (dim) {
    case 'item':     return { key: row.item_code, label: row.item_name ? `${row.item_code} — ${row.item_name}` : row.item_code };
    case 'category': return { key: normaliseCategoryKey(row.category), label: categoryLabel(row.category) };
    case 'menu':     return { key: row.menu ?? '', label: row.menu ?? 'Unspecified' };
    case 'state':    return { key: row.customer_state ?? '', label: row.customer_state ?? 'Unspecified' };
  }
}

export type CostingGroup = CostingSummary & { key: string; label: string };

export function groupRows(rows: LineComparison[], dim: CostingDimension): CostingGroup[] {
  const buckets = new Map<string, { label: string; rows: LineComparison[] }>();
  for (const r of rows) {
    const { key, label } = dimensionKeyLabel(r, dim);
    let b = buckets.get(key);
    if (!b) { b = { label, rows: [] }; buckets.set(key, b); }
    b.rows.push(r);
  }
  return [...buckets.entries()]
    .map(([key, b]) => ({ key, label: b.label, ...summarize(b.rows) }))
    .sort((a, z) => Math.abs(z.variance_sen) - Math.abs(a.variance_sen));
}
