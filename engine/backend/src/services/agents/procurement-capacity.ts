export interface ReceiptUnit {
  supplierCode: string;
  category: string;
  receivedDate: string;
  qty: number;
  slipDays: number;
}

export interface LoadUnit {
  supplierCode: string;
  category: string;
  dueDate: string;
  qty: number;
}

export interface CapacityEstimate {
  supplierCode: string;
  category: string;
  unitsPerWeek: number;
  weeksObserved: number;
  weeksAtCeiling: number;
  isLowerBound: boolean;
}

export interface OverloadFinding {
  supplierCode: string;
  category: string;
  weekStart: string;
  loadUnits: number;
  capacityUnitsPerWeek: number;
  overloadUnits: number;
  expectedSlipWeeks: number;
  capacityIsLowerBound: boolean;
  reason: string;
}

export interface SlackFinding {
  supplierCode: string;
  category: string;
  capacityUnitsPerWeek: number;
  loadUnits: number;
  spareUnits: number;
}

export interface CapacityConfig {
  minWeeks: number;
  percentile: number;
  ceilingSlipDays: number;
  minOverloadUnits: number;
}

export const DEFAULT_CAPACITY_CONFIG: CapacityConfig = {
  minWeeks: 6,
  percentile: 75,
  ceilingSlipDays: 1,
  minOverloadUnits: 1,
};

const DAY_MS = 86_400_000;
const MONDAY_EPOCH_MS = Date.parse('1970-01-05T00:00:00Z');

const SEP = '\u0000';
const pairKey = (supplier: string, category: string) => `${supplier}${SEP}${category}`;

export function weekStartOf(dateStr: string | null | undefined): string | null {
  const s = (dateStr ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const ms = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  const weeks = Math.floor((ms - MONDAY_EPOCH_MS) / (7 * DAY_MS));
  return new Date(MONDAY_EPOCH_MS + weeks * 7 * DAY_MS).toISOString().slice(0, 10);
}

function percentileOf(values: number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((Math.min(100, Math.max(0, pct)) / 100) * sorted.length);
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank - 1))];
}

export function estimateCapacity(
  receipts: ReceiptUnit[],
  cfg: CapacityConfig = DEFAULT_CAPACITY_CONFIG,
): CapacityEstimate[] {
  const byPair = new Map<string, Map<string, { qty: number; maxSlip: number }>>();

  for (const r of receipts) {
    const supplier = (r.supplierCode ?? '').trim();
    const category = (r.category ?? '').trim().toLowerCase();
    const week = weekStartOf(r.receivedDate);
    const qty = Number(r.qty);
    if (!supplier || !category || !week || !Number.isFinite(qty) || qty <= 0) continue;

    const k = pairKey(supplier, category);
    const weeks = byPair.get(k) ?? new Map<string, { qty: number; maxSlip: number }>();
    const cell = weeks.get(week) ?? { qty: 0, maxSlip: Number.NEGATIVE_INFINITY };
    cell.qty += qty;
    const slip = Number(r.slipDays);
    if (Number.isFinite(slip) && slip > cell.maxSlip) cell.maxSlip = slip;
    weeks.set(week, cell);
    byPair.set(k, weeks);
  }

  const out: CapacityEstimate[] = [];
  for (const [k, weeks] of byPair) {
    if (weeks.size < cfg.minWeeks) continue;
    const [supplierCode, category] = k.split(SEP);

    const cells = [...weeks.values()];
    const ceilingWeeks = cells.filter((c) => c.maxSlip >= cfg.ceilingSlipDays);
    const basis = ceilingWeeks.length > 0 ? ceilingWeeks : cells;

    const unitsPerWeek = percentileOf(basis.map((c) => c.qty), cfg.percentile);
    if (unitsPerWeek <= 0) continue;

    out.push({
      supplierCode,
      category,
      unitsPerWeek,
      weeksObserved: weeks.size,
      weeksAtCeiling: ceilingWeeks.length,
      isLowerBound: ceilingWeeks.length === 0,
    });
  }

  return out.sort((a, b) => b.unitsPerWeek - a.unitsPerWeek);
}

export function detectOverload(
  capacity: CapacityEstimate[],
  load: LoadUnit[],
  cfg: CapacityConfig = DEFAULT_CAPACITY_CONFIG,
): OverloadFinding[] {
  const capByPair = new Map(capacity.map((c) => [pairKey(c.supplierCode, c.category), c]));

  const loadByCell = new Map<string, number>();
  for (const l of load) {
    const supplier = (l.supplierCode ?? '').trim();
    const category = (l.category ?? '').trim().toLowerCase();
    const week = weekStartOf(l.dueDate);
    const qty = Number(l.qty);
    if (!supplier || !category || !week || !Number.isFinite(qty) || qty <= 0) continue;
    const k = `${pairKey(supplier, category)}${SEP}${week}`;
    loadByCell.set(k, (loadByCell.get(k) ?? 0) + qty);
  }

  const out: OverloadFinding[] = [];
  for (const [k, loadUnits] of loadByCell) {
    const [supplierCode, category, weekStart] = k.split(SEP);
    const cap = capByPair.get(pairKey(supplierCode, category));
    if (!cap) continue;

    const overloadUnits = loadUnits - cap.unitsPerWeek;
    if (overloadUnits < cfg.minOverloadUnits) continue;

    const expectedSlipWeeks = Math.ceil(overloadUnits / cap.unitsPerWeek);
    out.push({
      supplierCode,
      category,
      weekStart,
      loadUnits,
      capacityUnitsPerWeek: cap.unitsPerWeek,
      overloadUnits,
      expectedSlipWeeks,
      capacityIsLowerBound: cap.isLowerBound,
      reason:
        `${supplierCode} / ${category}, week of ${weekStart}: ${loadUnits} units due against a ` +
        `demonstrated ${cap.unitsPerWeek}/week` +
        (cap.isLowerBound
          ? ' (never observed late, so this is a FLOOR on their capacity — weak signal)'
          : ` (witnessed over ${cap.weeksAtCeiling} week(s) running flat out)`) +
        `. ${overloadUnits} units over; expect roughly ${expectedSlipWeeks} week(s) late. ` +
        `Pull the order forward, split it to another supplier, or move the customer date.`,
    });
  }

  return out.sort((a, b) => b.overloadUnits - a.overloadUnits);
}

export function detectSlack(
  capacity: CapacityEstimate[],
  load: LoadUnit[],
  weekStart: string,
): SlackFinding[] {
  const loadByPair = new Map<string, number>();
  for (const l of load) {
    if (weekStartOf(l.dueDate) !== weekStart) continue;
    const qty = Number(l.qty);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const k = pairKey((l.supplierCode ?? '').trim(), (l.category ?? '').trim().toLowerCase());
    loadByPair.set(k, (loadByPair.get(k) ?? 0) + qty);
  }

  const out: SlackFinding[] = [];
  for (const c of capacity) {
    const loadUnits = loadByPair.get(pairKey(c.supplierCode, c.category)) ?? 0;
    const spareUnits = c.unitsPerWeek - loadUnits;
    if (spareUnits <= 0) continue;
    out.push({
      supplierCode: c.supplierCode,
      category: c.category,
      capacityUnitsPerWeek: c.unitsPerWeek,
      loadUnits,
      spareUnits,
    });
  }
  return out.sort((a, b) => b.spareUnits - a.spareUnits);
}
