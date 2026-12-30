/* Renovation document money: line amounts, the SO mirror row, document totals,
   quantity labels for print, and progress-billing instalment amounts.

   ONE definition shared by the sales documents (phase 2, server and screens) and
   the project module (phase 3). Mirrored byte-for-byte at
   frontend/src/vendor/shared/renovation-money.ts; renovation-shared.canonical.test.ts
   enforces it.

   All money is integer sen. A measure is integer thousandths of its unit
   (42.6 FT = 42600), so no floating point ever reaches a stored amount.

   Rules (owner defaults, integration contract):
   - amount = measure x rate when a measure is set, else qty x rate;
   - a line discount % is applied per line and the result rounded to the sen;
   - a typed amount override replaces the computed net amount and is flagged;
   - FOC lines keep their list amount for print but charge nothing;
   - waived lines are simply negative rates;
   - lines in a lump-sum section are not priced one by one: the section price is. */

import { uomPrintLabel } from './renovation-catalog';

export const MEASURE_SCALE = 1000;
export const BP_SCALE = 10000;

export type RenoLineKind = 'ITEM' | 'CHILD' | 'DETAIL' | 'TEXT';
export const RENO_LINE_KINDS: readonly RenoLineKind[] = ['ITEM', 'CHILD', 'DETAIL', 'TEXT'];
export const PRICED_KINDS: readonly RenoLineKind[] = ['ITEM', 'CHILD'];

/** Integer division rounded half away from zero (so -2.5 sen -> -3, 2.5 -> 3). */
export function roundDiv(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return NaN;
  const sign = Math.sign(numerator) * Math.sign(denominator);
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  return sign * Math.floor((n * 2 + d) / (d * 2));
}

/** "42.6" -> 42600. Blank -> null. Negative, more than 3 decimals or junk -> NaN. */
export function parseMeasureMilli(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const s = String(input).trim();
  if (s === '') return null;
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return NaN;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * MEASURE_SCALE + Number((frac + '000').slice(0, 3));
}

/** 42600 -> "42.6", 20000 -> "20", 10380 -> "10.38". */
export function formatMeasure(milli: number): string {
  const whole = Math.trunc(milli / MEASURE_SCALE);
  const frac = String(Math.abs(milli % MEASURE_SCALE)).padStart(3, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** 149100 -> "1,491.00"; -4000 -> "-40.00". */
export function formatRm(sen: number, opts: { grouping?: boolean; trimZeros?: boolean } = {}): string {
  const neg = sen < 0;
  const abs = Math.abs(Math.round(sen));
  const whole = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, '0');
  const w = opts.grouping === false ? String(whole) : whole.toLocaleString('en-US');
  const body = opts.trimZeros && cents === '00' ? w : `${w}.${cents}`;
  return `${neg ? '-' : ''}${body}`;
}

export interface MoneyLine {
  kind: RenoLineKind;
  qty: number;
  measureMilli: number | null;
  measureUom: string | null;
  uom?: string | null;
  unitPriceSen: number;
  discountBp: number;
  amountOverrideSen: number | null;
  isFoc: boolean;
}

export interface LineAmounts {
  /** List amount before the line discount (what format 3 prints as Amount). */
  baseSen: number;
  /** What the customer pays for this line. */
  netSen: number;
  /** base - net: line discount, FOC, or the override's difference. */
  discountSen: number;
  overridden: boolean;
  priced: boolean;
}

const isPricedKind = (k: RenoLineKind) => k === 'ITEM' || k === 'CHILD';

export function lineAmounts(l: MoneyLine): LineAmounts {
  if (!isPricedKind(l.kind)) return { baseSen: 0, netSen: 0, discountSen: 0, overridden: false, priced: false };
  const baseSen = l.measureMilli !== null
    ? roundDiv(l.measureMilli * l.unitPriceSen, MEASURE_SCALE)
    : l.qty * l.unitPriceSen;
  let netSen = roundDiv(baseSen * (BP_SCALE - (l.discountBp || 0)), BP_SCALE);
  let overridden = false;
  if (l.isFoc) netSen = 0;
  else if (l.amountOverrideSen !== null && l.amountOverrideSen !== undefined) {
    /* An amount that only settles the percent's rounding (a discount typed in RM) is not a typed amount of its own. */
    overridden = Math.abs(l.amountOverrideSen - netSen) > Math.ceil(baseSen / 20000);
    netSen = l.amountOverrideSen;
  }
  return { baseSen, netSen, discountSen: baseSen - netSen, overridden, priced: true };
}

export interface SoMirrorRow {
  qty: number;
  unit_price_sen: number;
  discount_sen: number;
  total_sen: number;
  description2: string | null;
  uom: string;
}

/** The mfg_sales_order_items row a priced line becomes. Invariant on every row:
    total_sen = qty x unit_price_sen - discount_sen. `inLumpSum` lines carry no
    price (the section's own row does). */
export function soMirrorRow(l: MoneyLine, opts: { inLumpSum?: boolean } = {}): SoMirrorRow {
  const uom = String(l.measureUom ?? l.uom ?? 'UNIT').toUpperCase();
  if (opts.inLumpSum) {
    return { qty: Math.max(l.qty, 1), unit_price_sen: 0, discount_sen: 0, total_sen: 0, description2: null, uom };
  }
  const a = lineAmounts(l);
  if (l.measureMilli !== null) {
    const description2 = `${formatMeasure(l.measureMilli)} ${uomPrintLabel(uom)} @ RM${formatRm(l.unitPriceSen, { grouping: false })}`;
    return { qty: 1, unit_price_sen: a.baseSen, discount_sen: a.discountSen, total_sen: a.netSen, description2, uom };
  }
  return { qty: l.qty, unit_price_sen: l.unitPriceSen, discount_sen: l.qty * l.unitPriceSen - a.netSen, total_sen: a.netSen, description2: null, uom };
}

/** What a line costs us (PO amount): cost is per the same unit as the rate,
    so a measured line costs measure x unit cost. Lump-sum section lines keep
    their own cost: the PO still buys them. */
export function lineCostSen(l: Pick<MoneyLine, 'kind' | 'qty' | 'measureMilli'> & { unitCostSen: number }): number {
  if (!isPricedKind(l.kind)) return 0;
  return l.measureMilli !== null ? roundDiv(l.measureMilli * l.unitCostSen, MEASURE_SCALE) : l.qty * l.unitCostSen;
}

/** What the Qty column prints: "42.6FT", "LS", "1 SET", "FULL UNIT", "3". */
export function qtyLabel(l: Pick<MoneyLine, 'qty' | 'measureMilli' | 'measureUom' | 'uom'>): string {
  const uom = String(l.measureUom ?? l.uom ?? '').toUpperCase();
  if (l.measureMilli !== null && l.measureMilli !== undefined) return `${formatMeasure(l.measureMilli)}${uomPrintLabel(uom || 'FT')}`;
  if (uom === 'LOT') return 'LS';
  if (uom === 'FULL') return 'FULL UNIT';
  if (uom === 'SET') return `${l.qty} SET`;
  return String(l.qty);
}

export interface TotalsSection {
  lumpSumSen: number | null;
  lines: MoneyLine[];
}

export interface DocTotals {
  /** Sum of list amounts (format 3's TOTAL). Lump-sum sections count at their price. */
  listSen: number;
  /** Sum of what is charged per line, before the document discount. */
  netSen: number;
  docDiscountSen: number;
  /** What the customer pays: net - document discount. */
  finalSen: number;
  /** list - final: format 3's DISCOUNT row. */
  totalDiscountSen: number;
  overriddenLines: number;
}

export function docTotals(sections: TotalsSection[], docDiscountSen = 0): DocTotals {
  let listSen = 0;
  let netSen = 0;
  let overriddenLines = 0;
  for (const s of sections) {
    if (s.lumpSumSen !== null && s.lumpSumSen !== undefined) {
      listSen += s.lumpSumSen;
      netSen += s.lumpSumSen;
      continue;
    }
    for (const l of s.lines) {
      const a = lineAmounts(l);
      listSen += a.baseSen;
      netSen += a.netSen;
      if (a.overridden) overriddenLines += 1;
    }
  }
  const finalSen = netSen - docDiscountSen;
  return { listSen, netSen, docDiscountSen, finalSen, totalDiscountSen: listSen - finalSen, overriddenLines };
}

export interface InstalmentPct {
  seq: number;
  pctBp: number;
  amountSen?: number | null;
}

/** A payment schedule must add up to exactly 100%. */
export function instalmentPctError(rows: InstalmentPct[]): string | null {
  if (rows.length === 0) return 'A payment schedule needs at least one instalment.';
  if (rows.some((r) => !Number.isInteger(r.pctBp) || r.pctBp <= 0)) return 'Every instalment needs a percentage above 0.';
  const seqs = new Set(rows.map((r) => r.seq));
  if (seqs.size !== rows.length) return 'Two instalments share one number.';
  const sum = rows.reduce((s, r) => s + r.pctBp, 0);
  if (sum !== BP_SCALE) return `The instalments add up to ${sum / 100}%, not 100%.`;
  return null;
}

export interface NextInstalmentInput {
  /** The whole schedule, any order. */
  instalments: InstalmentPct[];
  /** The instalment being billed: must be the lowest one not yet billed. */
  seq: number;
  /** Contract sum after every approved VO. */
  revisedContractSen: number;
  /** Sum of everything already billed on this contract (credit notes negative). */
  billedSen: number;
  creditedSen?: number;
}

export interface NextInstalmentResult {
  cumBp: number;
  /** Cumulative amount that should have been billed after this instalment. */
  targetSen: number;
  /** What this instalment bills now; negative means a credit note. */
  amountSen: number;
  isLast: boolean;
}

export function hasAgreedAmounts(rows: readonly InstalmentPct[]): boolean {
  return rows.some((row) => row.amountSen != null);
}

function agreedSen(rows: readonly InstalmentPct[], revisedContractSen: number): number {
  return rows.reduce((sum, row) => sum + (row.amountSen ?? roundDiv(revisedContractSen * row.pctBp, BP_SCALE)), 0);
}

/** Instalment amount = cumulative % x revised contract sum - already billed.
    The last instalment bills the exact remainder, so rounding never leaves a
    sen behind. 100k on 15/50/30/5 with VO +10k after #2: #3 = 39,500, #4 = 5,500. */
export function nextInstalmentAmount(p: NextInstalmentInput): NextInstalmentResult {
  const rows = [...p.instalments].sort((a, b) => a.seq - b.seq);
  const idx = rows.findIndex((r) => r.seq === p.seq);
  if (idx < 0) throw new Error(`instalment ${p.seq} is not on this schedule`);
  const cumBp = rows.slice(0, idx + 1).reduce((s, r) => s + r.pctBp, 0);
  const isLast = idx === rows.length - 1;
  const upToHere = rows.slice(0, idx + 1);
  const targetSen = isLast ? p.revisedContractSen
    : hasAgreedAmounts(upToHere)
      ? Math.min(p.revisedContractSen, agreedSen(upToHere, p.revisedContractSen) - (p.creditedSen ?? 0))
      : roundDiv(p.revisedContractSen * cumBp, BP_SCALE);
  const raw = targetSen - p.billedSen;
  /* Billed ahead of the schedule (chew, 24 Nov 2026: 20% on the first, 45% on the second, so long as the running total
     never falls below the schedule's): an instalment the earlier bills already reach has nothing to bill. Only billing
     past the whole contract is a credit note. */
  const amountSen = raw < 0 && p.billedSen <= p.revisedContractSen ? 0 : raw;
  return { cumBp, targetSen, amountSen, isLast };
}

/** What an instalment may bill: at least what keeps the running total at the schedule's (`amountSen` of
    nextInstalmentAmount), at most the rest of the contract. */
export function instalmentBillRange(n: NextInstalmentResult, revisedContractSen: number, billedSen: number): { minSen: number; maxSen: number } {
  return { minSen: n.amountSen, maxSen: Math.max(n.amountSen, revisedContractSen - billedSen) };
}

/** Amounts for every instalment as if nothing changes from here on. `creditedSen`: what contract credit notes took
    back (they lower the revised contract and what is billed, so later instalments are worked out net).
    `billedBeforeGoLiveSen`: what AutoCount invoiced before the ledger start (Conts, 30 Oct 2026). It counts as
    billed; an instalment not billed here whose cumulative target it covers is `beforeGoLive` (amount 0) and is
    skipped, and the instalment it falls in bills only the rest. */
export function instalmentPreview(
  instalments: InstalmentPct[], revisedContractSen: number, billed: ReadonlyMap<number, number>, creditedSen = 0, billedBeforeGoLiveSen = 0,
): Array<{ seq: number; amountSen: number; billed: boolean; beforeGoLive: boolean }> {
  const rows = [...instalments].sort((a, b) => a.seq - b.seq);
  let billedSen = billedBeforeGoLiveSen - creditedSen;
  const out: Array<{ seq: number; amountSen: number; billed: boolean; beforeGoLive: boolean }> = [];
  for (const r of rows) {
    const done = billed.get(r.seq);
    if (done !== undefined) {
      billedSen += done;
      out.push({ seq: r.seq, amountSen: done, billed: true, beforeGoLive: false });
      continue;
    }
    const n = nextInstalmentAmount({ instalments: rows, seq: r.seq, revisedContractSen, billedSen, creditedSen });
    const invoicedTargetSen = hasAgreedAmounts(rows) ? n.targetSen + creditedSen : n.targetSen;
    if (instalmentBeforeGoLive(invoicedTargetSen, billedBeforeGoLiveSen)) {
      out.push({ seq: r.seq, amountSen: 0, billed: false, beforeGoLive: true });
      continue;
    }
    billedSen += n.amountSen;
    out.push({ seq: r.seq, amountSen: n.amountSen, billed: false, beforeGoLive: false });
  }
  return out;
}

/** An instalment not billed here is covered by what AutoCount invoiced before go-live when its cumulative target is
    no more than that amount. */
export function instalmentBeforeGoLive(targetSen: number, billedBeforeGoLiveSen: number): boolean {
  return billedBeforeGoLiveSen > 0 && targetSen <= billedBeforeGoLiveSen;
}

/** An approved variation order as the instalments see it: what it moved the contract sum by, and when. */
export interface VoMoney {
  voNo: string;
  netSen: number;
  /** Milliseconds; null when no approval time was kept, read as approved from the start. */
  approvedAt: number | null;
}

export interface InstalmentVoShare {
  seq: number;
  /** The part of this instalment's amount that is variation-order money. */
  voShareSen: number;
  /** The variation orders that part comes from, in the order given. */
  voNos: string[];
}

/** How much of each instalment is variation-order money. An instalment bills up to its cumulative percentage of the
    contract sum (nextInstalmentAmount), so it takes in each VO up to the same percentage: one already billed only the
    VOs approved by then, the next one the VO money the earlier bills could not have had, and the last the remainder.
    100k on 15/50/30/5 with VO +10k after #2: nothing on #1 and #2, 9,500 of #3's 39,500, 500 of #4's 5,500.
    `billedAt`: when each billed instalment was billed, in milliseconds; an instalment not in it is not billed yet. */
export function instalmentVoShares(instalments: InstalmentPct[], vos: readonly VoMoney[], billedAt: ReadonlyMap<number, number>): InstalmentVoShare[] {
  const rows = [...instalments].sort((a, b) => a.seq - b.seq);
  if (hasAgreedAmounts(rows)) {
    const sharedVoSen = vos.reduce((sum, vo) => sum + vo.netSen, 0);
    return rows.map((row, i) => (i === rows.length - 1
      ? { seq: row.seq, voShareSen: sharedVoSen, voNos: vos.filter((vo) => vo.netSen !== 0).map((vo) => vo.voNo) }
      : { seq: row.seq, voShareSen: 0, voNos: [] }));
  }
  const takenIn = vos.map(() => 0);
  let cumBp = 0;
  return rows.map((r, i) => {
    cumBp += r.pctBp;
    const billed = billedAt.get(r.seq);
    const parts = vos.map((v, k) => {
      const known = billed === undefined || v.approvedAt === null || v.approvedAt <= billed;
      const upTo = !known ? 0 : i === rows.length - 1 ? v.netSen : roundDiv(v.netSen * cumBp, BP_SCALE);
      const part = upTo - takenIn[k]!;
      takenIn[k] = upTo;
      return part;
    });
    return { seq: r.seq, voShareSen: parts.reduce((s, p) => s + p, 0), voNos: vos.filter((_, k) => parts[k] !== 0).map((v) => v.voNo) };
  });
}

export interface AgreedPaymentRow {
  seq: number;
  pctBp: number;
  amountSen: number;
  isLocked: boolean;
}

export interface ScheduledPayment {
  seq: number;
  pctBp: number;
  amountSen: number;
  bill: { amountSen: number } | null;
  billedBeforeGoLive?: boolean;
  beforeGoLiveSen?: number;
}

export function agreedPaymentRow(payment: ScheduledPayment): AgreedPaymentRow {
  const beforeGoLiveSen = Math.max(0, payment.beforeGoLiveSen ?? 0);
  const isCovered = !payment.bill && payment.billedBeforeGoLive === true;
  const ownSen = payment.bill ? payment.bill.amountSen : isCovered ? 0 : payment.amountSen;
  return {
    seq: payment.seq, pctBp: payment.pctBp, amountSen: ownSen + beforeGoLiveSen,
    isLocked: payment.bill !== null || isCovered || beforeGoLiveSen > 0,
  };
}

function openTotals(rows: readonly AgreedPaymentRow[], totalSen: number): { openSen: number; openBp: number } {
  const locked = rows.filter((row) => row.isLocked);
  return {
    openSen: totalSen - locked.reduce((sum, row) => sum + row.amountSen, 0),
    openBp: Math.max(0, BP_SCALE - locked.reduce((sum, row) => sum + row.pctBp, 0)),
  };
}

export function unplacedSen(rows: readonly AgreedPaymentRow[], totalSen: number): number {
  return totalSen - rows.reduce((sum, row) => sum + row.amountSen, 0);
}

export function setAgreedAmount(rows: readonly AgreedPaymentRow[], seq: number, amountSen: number, totalSen: number): AgreedPaymentRow[] {
  const { openSen, openBp } = openTotals(rows, totalSen);
  const pctBp = openSen > 0 ? roundDiv(openBp * amountSen, openSen) : 0;
  return rows.map((row) => (row.seq === seq && !row.isLocked ? { ...row, amountSen, pctBp } : row));
}

export function setAgreedPercent(rows: readonly AgreedPaymentRow[], seq: number, pctBp: number, totalSen: number): AgreedPaymentRow[] {
  const { openSen, openBp } = openTotals(rows, totalSen);
  if (openBp === 0) return [...rows];
  const changed = rows.map((row) => (row.seq === seq && !row.isLocked ? { ...row, pctBp, amountSen: roundDiv(openSen * pctBp, openBp) } : row));
  const open = changed.filter((row) => !row.isLocked);
  const roundingSen = unplacedSen(changed, totalSen);
  const isWhole = open.reduce((sum, row) => sum + row.pctBp, 0) === openBp;
  const mostRoundingSen = open.length * Math.ceil(Math.abs(openSen) / openBp);
  if (!isWhole || Math.abs(roundingSen) > mostRoundingSen) return changed;
  return changed.map((row) => (row.seq === seq && !row.isLocked ? { ...row, amountSen: row.amountSen + roundingSen } : row));
}

export function percentsOfAgreedAmounts(rows: readonly AgreedPaymentRow[], totalSen: number): Map<number, number> {
  const { openSen, openBp } = openTotals(rows, totalSen);
  const percents = new Map(rows.map((row) => [row.seq, row.pctBp]));
  const open = rows.filter((row) => !row.isLocked).sort((a, b) => a.seq - b.seq);
  let placedSen = 0;
  let placedBp = 0;
  open.forEach((row, i) => {
    placedSen += row.amountSen;
    const nearestBp = openSen > 0 ? roundDiv(openBp * placedSen, openSen) : 0;
    /* Commission waits for the money a percentage stands for, so it is never rounded past the agreed amount. */
    const isPastAmount = openBp > 0 && roundDiv(openSen * nearestBp, openBp) > placedSen;
    const upToBp = i === open.length - 1 ? openBp : Math.max(placedBp, isPastAmount ? nearestBp - 1 : nearestBp);
    percents.set(row.seq, upToBp - placedBp);
    placedBp = upToBp;
  });
  return percents;
}

/** The line under an instalment's amount saying how much of it came from variation orders: one wording for every
    screen that shows the schedule. Null when nothing came from a VO, so the screens print no line at all. */
export function instalmentVoNote(voShareSen: number, voNos: readonly string[]): string | null {
  if (voShareSen === 0 || voNos.length === 0) return null;
  const from = voNos.length === 1 ? voNos[0] : `${voNos.length} variation orders`;
  return voShareSen > 0 ? `Includes RM ${formatRm(voShareSen)} from ${from}.` : `RM ${formatRm(-voShareSen)} less because of ${from}.`;
}

/** A PO instalment's amount: percentage of the PO total, the last one taking the remainder. */
export function poInstalmentAmounts(pcts: number[], poTotalSen: number): number[] {
  let used = 0;
  return pcts.map((bp, i) => {
    if (i === pcts.length - 1) return poTotalSen - used;
    const a = roundDiv(poTotalSen * bp, BP_SCALE);
    used += a;
    return a;
  });
}
