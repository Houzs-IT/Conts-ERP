/** The utility listing's rules (plan docs/superpowers/plans/2026-10-28-utility-listing.md, spec 2026-10-27 §7): a bill's
 *  state, the unit × kind × month cells, per-unit averages and the unusual bills. Amounts in sen; months YYYY-MM. */

export type UtilityKind = 'electricity' | 'water' | 'internet' | 'sewerage';
export const KINDS: UtilityKind[] = ['electricity', 'water', 'internet', 'sewerage'];
export const KIND_LABEL: Record<UtilityKind, string> = { electricity: 'Electricity', water: 'Water', internet: 'Internet', sewerage: 'IWK' };

/** charged: on an owner report already (`reported`) · pending: the owner pays, not charged yet: it goes on its deduction
 *  month's report · company: the company pays · record: kept for the records only (the 2026 backfill of settled months).
 *  Words and colours: STATUS_VOCAB.utility_bill. */
export type BillState = 'charged' | 'pending' | 'company' | 'record';

export interface GridBill {
  id: string; unitId: string; kind: UtilityKind;
  /** The month the bill is for (its incurred_on), and the month of the owner statement that deducts it. */
  billMonth: string; deductMonth: string;
  amount: number; chargeTo: string; recordOnly: boolean;
  /** The whole printed bill: `amount` plus the owner's own part. Older answers lack it. */
  whole?: number;
  /** The bill's note, its printed period and whether it came from Scan bills. Older answers lack them. */
  description?: string | null; periodFrom?: string | null; periodTo?: string | null; scanned?: boolean;
  /** The owner paid the provider: the company does not pay it and the whole bill goes back to the owner as a credit. */
  ownerPaid?: boolean;
  /** One bill for several units (chew, 25 Nov 2026): on a part, the bill it was split from; on that bill, its parts. */
  splitOf?: string | null; parts?: number;
  /** The deduction month's owner statement is final (finalised, sent or paid): the bill can no longer be changed here. */
  final: boolean;
  /** The bill is on an owner report (chew, 1 Dec 2026): its statement is final, or its deduction month was paid outside
   *  the system (before settings report.lateFrom: October 2026 and earlier, from the owner workbook). Older answers lack
   *  it; `final` stands in. */
  reported?: boolean;
  receiptId: string | null; reference: string | null;
  /** Deducted later than its own month: a late bill, or (`waits`) one from before the unit's contract, deducted in the
   *  month the contract starts (deductMonth.ts waitsForContract). Older answers lack `waits`. */
  rolled: boolean; waits?: boolean;
  /** The payment request the bill went out on: its number, engine status, the month (MYT) it was made, and what it asks
   *  for the bill (the whole printed bill, also when the expense keeps only the days inside the contract). */
  request?: { id: string; no: string | null; status: string; month: string; amount?: number; reason?: string | null; decidedBy?: string | null } | null;
}

/** A payment request finance sent back, or that was withdrawn: why, who, its bills and what it asks for now. */
export interface SentBackRequest { id: string; no: string | null; status: string; reason: string | null; decidedBy: string | null; bills: GridBill[]; amount: number }

/** The requests sent back among the bills (chew, 13 Nov 2026; SOP 3.10), each once, newest number first: their bills are
 *  fixed on the month screen and the request goes to finance again with Send again. Requests still with finance are not
 *  here; they are in the grid. */
export function sentBack(bills: GridBill[]): SentBackRequest[] {
  const out = new Map<string, SentBackRequest>();
  for (const b of bills) {
    const r = b.request;
    if (!r || (r.status !== 'WITHDRAWN' && r.status !== 'REJECTED')) continue;
    const g = out.get(r.id) ?? { id: r.id, no: r.no, status: r.status, reason: r.reason ?? null, decidedBy: r.decidedBy ?? null, bills: [], amount: 0 };
    g.bills.push(b);
    g.amount += r.amount ?? b.amount;
    out.set(r.id, g);
  }
  return [...out.values()].sort((x, y) => (y.no ?? '').localeCompare(x.no ?? '', 'en', { numeric: true }));
}

/** The "By payment request" view (chew, 5 Nov 2026; SOP 3.10): waiting for payment, part paid, paid. A rejected or
 *  withdrawn request no longer asks for the money, so its bills are not shown. Words and colours: STATUS_VOCAB.utility_request. */
export type RequestState = 'waiting' | 'part_paid' | 'paid';
export function requestState(status: string): RequestState | null {
  if (status === 'SUBMITTED') return 'waiting';
  if (status === 'PART_PAID') return 'part_paid';
  if (status === 'PAID' || status === 'CLOSED') return 'paid';
  return null;
}
const REQUEST_ORDER: RequestState[] = ['waiting', 'part_paid', 'paid'];

export function billState(b: GridBill): BillState {
  if (b.recordOnly) return 'record';
  if (b.chargeTo !== 'owner') return 'company';
  return (b.reported ?? b.final) ? 'charged' : 'pending';
}

/** A cell holding several bills shows the state that most needs attention. A record-only bill colours a cell only when
 *  the cell has no other bill of its kind (notAdded). */
const ORDER: BillState[] = ['pending', 'charged', 'record', 'company'];

export interface Cell { amount: number; state: BillState | RequestState | null; bills: GridBill[] }

/** The owner reports a cell's bills not charged yet go on (their deduction months), earliest first. */
export function reportMonths(c: Cell): string[] {
  return [...new Set(c.bills.filter(b => billState(b) === 'pending').map(b => b.deductMonth))].sort();
}

/** The record-only bills a by-bill-month cell lists but does not add (chew, 3 Dec 2026): those of a kind that has another
 *  bill, one that counts, in the same unit and month. The record-only bill is the settled bill kept for the record, and
 *  the other bill is what the owner is charged for it: MK2-09-15's November IWK, a bill of RM 133.00 kept for the record
 *  (RM 106.40 of it, arrears, charged in October from the owner workbook) and its November charge of RM 26.60, showed
 *  RM 159.60 and should show RM 26.60. A record-only bill alone in its month (a settled month of the 2026 backfill)
 *  still counts. Not for "By payment request" cells, whose bills share the request month, not the bill month. */
export function notAdded(c: Cell): GridBill[] {
  const counted = new Set(c.bills.filter(b => !b.recordOnly).map(b => b.kind));
  return c.bills.filter(b => b.recordOnly && counted.has(b.kind));
}

/** A part of a by-bill-month cell: its bills in one state and, when not charged yet, deducted on one month's owner
 *  statement (`deductMonth`, null for the other states); `late` when that month is after the bill month. */
export interface CellPart { state: BillState; amount: number; deductMonth: string | null; late: boolean }
const PART_ORDER: BillState[] = ['charged', 'pending', 'company', 'record'];

/** A by-bill-month cell's bills told apart, when they are not all in one state or not all deducted on one month's
 *  statement (chew, 4 Dec 2026): B-04-11's October water showed RM 57.45 "Not charged yet" as a whole, though RM 42.13
 *  of it was charged in October from the owner workbook and only a late bill of RM 15.32 goes on the November statement.
 *  Charged first, then the parts not charged yet by the month that deducts them. The bills a cell does not add (notAdded)
 *  are left out. Empty when there is nothing to tell apart: the cell shows one amount, as before. */
export function cellParts(c: Cell): CellPart[] {
  const left = new Set(notAdded(c).map(b => b.id));
  const parts = new Map<string, CellPart>();
  for (const b of c.bills) {
    if (left.has(b.id)) continue;
    const state = billState(b);
    const deductMonth = state === 'pending' ? b.deductMonth : null;
    const key = `${state}|${deductMonth ?? ''}`;
    const part = parts.get(key) ?? { state, amount: 0, deductMonth, late: deductMonth != null && deductMonth > b.billMonth };
    part.amount += b.amount;
    parts.set(key, part);
  }
  const list = [...parts.values()].sort((x, y) => PART_ORDER.indexOf(x.state) - PART_ORDER.indexOf(y.state) || (x.deductMonth ?? '').localeCompare(y.deductMonth ?? ''));
  return list.length > 1 ? list : [];
}

/** Cells keyed `${unitId}|${kind}|${month}`, and `${unitId}|total|${month}` (no state). A bill that does not `count` is
 *  listed in its cells but adds nothing to them and does not colour them. */
function cellsBy<S extends BillState | RequestState>(bills: GridBill[], month: (b: GridBill) => string | null, state: (b: GridBill) => S | null, order: S[],
  amount: (b: GridBill) => number = b => b.amount, counts: (b: GridBill) => boolean = () => true): Map<string, Cell> {
  const cells = new Map<string, Cell>();
  const add = (key: string, b: GridBill, s: S | null) => {
    const c: Cell = cells.get(key) ?? { amount: 0, state: null, bills: [] };
    c.bills.push(b);
    if (counts(b)) {
      c.amount += amount(b);
      if (s && (!c.state || order.indexOf(s) < order.indexOf(c.state as S))) c.state = s;
    }
    cells.set(key, c);
  };
  for (const b of bills) {
    const m = month(b);
    if (!m) continue;
    add(`${b.unitId}|${b.kind}|${m}`, b, state(b));
    add(`${b.unitId}|total|${m}`, b, null);
  }
  return cells;
}

/** By bill month: a bill sits in its bill month, coloured by whether the owner has been charged. A record-only bill is
 *  not added where its month has another bill of its kind (notAdded), in the cell or in the unit's total. */
export function buildCells(bills: GridBill[]): Map<string, Cell> {
  const key = (b: GridBill) => `${b.unitId}|${b.kind}|${b.billMonth}`;
  const counted = new Set(bills.filter(b => !b.recordOnly).map(key));
  return cellsBy(bills, b => b.billMonth, billState, ORDER, b => b.amount, b => !b.recordOnly || !counted.has(key(b)));
}

/** By payment request: a bill sits in the month its request was made, coloured by the request; bills with no request,
 *  or on a rejected or withdrawn one, are left out. */
export function buildRequestCells(bills: GridBill[]): Map<string, Cell> {
  const live = (b: GridBill) => (b.request ? requestState(b.request.status) : null);
  return cellsBy(bills, b => (live(b) ? b.request!.month : null), live, REQUEST_ORDER, b => b.request?.amount ?? b.amount);
}

const shift = (m: string, by: number) => {
  const t = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

/** The months from `from` to `to`, newest first. */
export function months(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = to; m >= from; m = shift(m, -1)) out.push(m);
  return out;
}

/** Per month: total ÷ months with a bill. Per night: total of the months with nights ÷ those nights. */
export function unitAverages(cells: Map<string, Cell>, unitId: string, monthList: string[], nights: Record<string, number>) {
  let total = 0, billed = 0, nightCost = 0, nightCount = 0;
  for (const m of monthList) {
    const c = cells.get(`${unitId}|total|${m}`);
    if (!c) continue;
    total += c.amount; billed++;
    const nn = nights[m] ?? 0;
    if (nn > 0) { nightCost += c.amount; nightCount += nn; }
  }
  return { perMonth: billed ? Math.round(total / billed) : null, perNight: nightCount ? Math.round(nightCost / nightCount) : null };
}

export interface UnusualRow {
  unitId: string; kind: UtilityKind; month: string; amount: number;
  /** Average of the same kind over the previous three months that have a bill. */
  baseline: number; changePct: number; nights: number; baselineNights: number;
}

/** A bill more than 50 % above or below the unit's average of the same kind over the previous three months, judged
 *  only when at least two of those months have a bill. Largest change first. */
export function unusual(cells: Map<string, Cell>, unitIds: string[], monthList: string[], nightsByUnit: Record<string, Record<string, number>>): UnusualRow[] {
  const rows: UnusualRow[] = [];
  for (const unitId of unitIds) {
    const nights = nightsByUnit[unitId] ?? {};
    for (const kind of KINDS) {
      for (const month of monthList) {
        const c = cells.get(`${unitId}|${kind}|${month}`);
        if (!c) continue;
        const prev = [1, 2, 3].map(i => shift(month, -i));
        const had = prev.filter(m => cells.has(`${unitId}|${kind}|${m}`));
        if (had.length < 2) continue;
        const baseline = had.reduce((s, m) => s + cells.get(`${unitId}|${kind}|${m}`)!.amount, 0) / had.length;
        if (baseline <= 0) continue;
        const changePct = Math.round(((c.amount - baseline) / baseline) * 1000) / 10;
        if (Math.abs(changePct) <= 50) continue;
        rows.push({ unitId, kind, month, amount: c.amount, baseline: Math.round(baseline), changePct,
          nights: nights[month] ?? 0, baselineNights: Math.round(had.reduce((s, m) => s + (nights[m] ?? 0), 0) / had.length) });
      }
    }
  }
  return rows.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
}
