import { todayMY } from './format';

export type SofaPriceTier = 'PRICE_1' | 'PRICE_2' | 'PRICE_3';

export type ComboSlots = string[][];

export interface SofaComboRow {
  id: string;
  baseModel: string;
  modules: ComboSlots;
  tier: SofaPriceTier | null;
  customerId: string | null;
  pricesByHeight: Record<string, number | null>;
  /** PWP (换购) selling price per height (Phase 2). When a build matches this
   *  combo AND the line redeems a valid PWP code, the engine charges this
   *  instead of `pricesByHeight`. Optional: only the selling path carries it. */
  pwpPricesByHeight?: Record<string, number | null>;
  label?: string | null;
  effectiveFrom: string;
  /** Row creation timestamp (ISO). Tie-break when two rows share the same
   *  scope AND effectiveFrom: the newest row wins — the same rule the admin
   *  list (GET /sofa-combos) uses to decide which duplicate it displays, so
   *  the engine always charges the price the admin sees. Optional: legacy
   *  snapshots without it lose ties to rows that carry one. */
  createdAt?: string;
  deletedAt?: string | null;
  defaultFreeGifts?: unknown;
}

export interface PickComboArgs {
  baseModel: string;
  modules: string[];
  customerId: string | null;
  tier: SofaPriceTier;
  height: string;
  asOf?: string;
}

export const comboChargedPrices = (
  selling: Record<string, number | null> | null | undefined,
  cost: Record<string, number | null> | null | undefined,
): Record<string, number | null> => {
  const out: Record<string, number | null> = { ...(cost ?? {}) };
  for (const [height, v] of Object.entries(selling ?? {})) {
    if (v !== null && v !== undefined) out[height] = v;
  }
  return out;
};

export function normalizeComboModules(
  raw: readonly (string | readonly string[])[] | readonly string[],
): ComboSlots {
  const out: ComboSlots = [];
  for (const entry of raw as readonly (string | readonly string[])[]) {
    if (Array.isArray(entry)) {
      const slot = [...entry]
        .map((s) => String(s).trim())
        .filter(Boolean)
        .sort();
      if (slot.length > 0) out.push(slot);
    } else {
      const code = String(entry).trim();
      if (code) out.push([code]);
    }
  }
  return out;
}

export function canonicalizeComboModulesForStorage(
  input: unknown,
): ComboSlots | null {
  if (!Array.isArray(input)) return null;
  const groups: unknown[] =
    input.length > 0 && typeof input[0] === 'string'
      ? input.map((v) => [v])
      : input;
  const cleaned: ComboSlots = [];
  for (const g of groups) {
    if (!Array.isArray(g)) return null;
    const inner: string[] = [];
    for (const v of g) {
      if (typeof v !== 'string') return null;
      const t = v.trim();
      if (!t) continue;
      if (!inner.includes(t)) inner.push(t);
    }
    if (inner.length === 0) continue;
    cleaned.push(inner.slice().sort());
  }
  if (cleaned.length === 0) return null;
  cleaned.sort((a, b) => a[0]!.localeCompare(b[0]!));
  return cleaned;
}

export function canonicalizeLayoutModulesForStorage(
  input: unknown,
): ComboSlots | null {
  if (!Array.isArray(input)) return null;
  const groups: unknown[] =
    input.length > 0 && typeof input[0] === 'string'
      ? input.map((v) => [v])
      : input;
  const cleaned: ComboSlots = [];
  for (const g of groups) {
    if (!Array.isArray(g)) return null;
    const inner: string[] = [];
    for (const v of g) {
      if (typeof v !== 'string') return null;
      const t = v.trim();
      if (!t) continue;
      if (!inner.includes(t)) inner.push(t);
    }
    if (inner.length === 0) continue;
    cleaned.push(inner);
  }
  if (cleaned.length === 0) return null;
  return cleaned;
}

export function comboSlotsKey(raw: readonly (string | readonly string[])[]): string {
  const slots = normalizeComboModules(raw)
    .map((slot) => [...slot].sort())
    .sort((a, b) => (a.join('') < b.join('') ? -1 : a.join('') > b.join('') ? 1 : 0));
  return JSON.stringify(slots);
}

function slotsEqual(
  a: readonly (string | readonly string[])[],
  b: readonly (string | readonly string[])[],
): boolean {
  return comboSlotsKey(a) === comboSlotsKey(b);
}

export function findDuplicateCombo<
  T extends {
    baseModel: string;
    modules: readonly (string | readonly string[])[];
    deletedAt?: string | null;
  },
>(
  baseModel: string,
  slots: readonly (string | readonly string[])[],
  existing: readonly T[],
): T | null {
  const target = comboSlotsKey(slots);
  for (const c of existing) {
    if (c.deletedAt) continue;
    if (c.baseModel !== baseModel) continue;
    if (comboSlotsKey(c.modules) === target) return c;
  }
  return null;
}

export function matchComboSubset(
  built: readonly string[],
  rawSlots: readonly (string | readonly string[])[],
): number[] | null {
  const slots = normalizeComboModules(rawSlots);
  const mods = built.map((m) => m.trim());
  if (slots.length === 0) return null;
  if (mods.length < slots.length) return null;

  const slotSets = slots.map((s) => new Set(s));
  const slotCanTake: number[][] = slots.map((_, j) =>
    mods.map((_m, i) => i).filter((i) => mods[i] !== '' && slotSets[j]!.has(mods[i]!)),
  );

  if (slotCanTake.some((opts) => opts.length === 0)) return null;

  const modToSlot = new Array<number>(mods.length).fill(-1);
  const assignSlot = (j: number, seen: boolean[]): boolean => {
    for (const i of slotCanTake[j]!) {
      if (seen[i]) continue;
      seen[i] = true;
      if (modToSlot[i] === -1 || assignSlot(modToSlot[i]!, seen)) {
        modToSlot[i] = j;
        return true;
      }
    }
    return false;
  };

  for (let j = 0; j < slots.length; j++) {
    if (!assignSlot(j, new Array<boolean>(mods.length).fill(false))) {
      return null;
    }
  }

  const subset: number[] = [];
  for (let i = 0; i < mods.length; i++) if (modToSlot[i] !== -1) subset.push(i);
  subset.sort((a, b) => a - b);
  return subset;
}

// Malaysian "today" — matches the backend copy (scm/shared/sofa-combo-pricing.ts
// uses todayMyt). Was `new Date().toISOString()` (UTC): before 08:00 MYT it
// resolved effective-dated combo pricing against YESTERDAY, so the SPA priced a
// sofa differently from the backend for eight hours every morning. Fixed to the
// package's canonical MYT helper.
const todayIso = (): string => todayMY();

export interface ComboMatch {
  row: SofaComboRow;
  comboPriceSen: number;
  matchedIndices: number[];
}

export function pickComboMatch(
  args: PickComboArgs,
  rows: readonly SofaComboRow[],
): ComboMatch | null {
  const asOf = args.asOf ?? todayIso();
  const built = args.modules.map((m) => m.trim());

  const wildcardBaseModel = !args.baseModel;
  const candidates: Array<{ row: SofaComboRow; subset: number[] }> = [];
  for (const r of rows) {
    if (r.deletedAt) continue;
    if (!wildcardBaseModel && r.baseModel !== args.baseModel) continue;
    if (r.tier !== null && r.tier !== args.tier) continue;
    if (r.effectiveFrom > asOf) continue;
    const subset = matchComboSubset(built, r.modules);
    if (!subset) continue;
    const centi = r.pricesByHeight?.[args.height];
    if (typeof centi !== 'number') continue;
    candidates.push({ row: r, subset });
  }
  if (candidates.length === 0) return null;

  const priorityOf = (r: SofaComboRow): number => {
    const isCustomer = !!args.customerId && r.customerId === args.customerId;
    const tierMatch = r.tier === args.tier;
    if (isCustomer && tierMatch) return 4;
    if (isCustomer && r.tier === null) return 3;
    if (r.customerId === null && tierMatch) return 2;
    if (r.customerId === null && r.tier === null) return 1;
    return 0;
  };
  const desc = (a: string, b: string): number => (a < b ? 1 : a > b ? -1 : 0);
  const ranked = candidates
    .map((c) => ({ ...c, p: priorityOf(c.row) }))
    .filter((c) => c.p > 0)
    .sort((a, b) =>
      b.p - a.p ||
      desc(a.row.effectiveFrom, b.row.effectiveFrom) ||
      desc(a.row.createdAt ?? '', b.row.createdAt ?? '') ||
      desc(a.row.id, b.row.id),
    );
  const winner = ranked[0];
  if (!winner) return null;

  const comboPriceSen = winner.row.pricesByHeight[args.height];
  if (typeof comboPriceSen !== 'number') return null;
  return { row: winner.row, comboPriceSen, matchedIndices: winner.subset };
}

export function pickComboPrice(
  args: PickComboArgs,
  rows: readonly SofaComboRow[],
): number | null {
  return pickComboMatch(args, rows)?.comboPriceSen ?? null;
}

export function splitSofaCode(itemCode: string): { baseModel: string; sizeCode: string } {
  const i = itemCode.indexOf('-');
  if (i < 0) return { baseModel: itemCode, sizeCode: '' };
  return {
    baseModel: itemCode.slice(0, i),
    sizeCode: itemCode.slice(i + 1),
  };
}

export function sofaHeightKey(variants: unknown): string {
  if (!variants || typeof variants !== 'object') return '';
  const v = variants as Record<string, unknown>;
  return String(v.depth ?? v.seatHeight ?? '');
}

/**
 * Spread a combo's negotiated total across the matched lines, proportional to
 * each line's own base cost, rebalancing the rounding residual into the
 * highest-cost line so the returned values sum to EXACTLY `comboTotalSen`.
 *
 * This is the cost-side mirror of HOOKKA's sales-order combo redistribution
 * (src/pages/sales/create.tsx — `ratio = comboTotal / groupSum` per line, then
 * push the rounding residual into the highest line). A sofa is bought as a set
 * of per-module lines; when those modules match a supplier combo we don't flat-
 * replace, we re-spread the combo total back across the matched lines so every
 * PO line keeps a sensible per-unit cost and the set still sums to the combo
 * price. Lines OUTSIDE the matched subset ("extras") are not passed in here —
 * they keep their full per-module cost.
 *
 * @param baseCostsSen  per-line base cost (already × qty if you spread totals,
 *                        or per-unit if per-unit — the function is unit-agnostic;
 *                        it preserves whatever scale you pass and the sum lands
 *                        on comboTotalSen). Pass LINE TOTALS for parity with
 *                        HOOKKA.
 * @returns new per-line values, same length/order, summing to comboTotalSen.
 *          When the base costs sum to 0 (no signal to weight by) the total is
 *          split as evenly as possible. Pure — safe in Workers + React.
 */
export function spreadComboTotal(
  baseCostsSen: readonly number[],
  comboTotalSen: number,
): number[] {
  const n = baseCostsSen.length;
  if (n === 0) return [];
  const total = Math.max(0, Math.round(comboTotalSen));
  const sum = baseCostsSen.reduce((s, c) => s + Math.max(0, c), 0);

  let out: number[];
  if (sum <= 0) {
    const each = Math.floor(total / n);
    out = baseCostsSen.map(() => each);
  } else {
    const ratio = total / sum;
    out = baseCostsSen.map((c) => Math.max(0, Math.floor(Math.max(0, c) * ratio)));
  }

  const newSum = out.reduce((s, c) => s + c, 0);
  const residual = total - newSum;
  if (residual !== 0) {
    let target = 0;
    for (let i = 1; i < n; i++) {
      if ((baseCostsSen[i] ?? 0) > (baseCostsSen[target] ?? 0)) target = i;
    }
    out[target] = Math.max(0, (out[target] ?? 0) + residual);
  }
  return out;
}

export function buildComboLabel(
  raw: readonly (string | readonly string[])[],
): string {
  const slots = normalizeComboModules(raw);
  return slots
    .map((slot) => slot.join(' / '))
    .join(' + ');
}
