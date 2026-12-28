export type UtilityKind = 'electricity' | 'water' | 'internet' | 'sewerage';
export const KINDS: UtilityKind[] = ['electricity', 'water', 'internet', 'sewerage'];
export const KIND_LABEL: Record<UtilityKind, string> = { electricity: 'Electricity', water: 'Water', internet: 'Internet', sewerage: 'IWK' };

export type BillState = 'charged' | 'pending' | 'company' | 'record';

export interface GridBill {
  id: string; unitId: string; kind: UtilityKind;
  billMonth: string; deductMonth: string;
  amount: number; chargeTo: string; recordOnly: boolean;
  whole?: number;
  description?: string | null; periodFrom?: string | null; periodTo?: string | null; scanned?: boolean;
  /** The owner paid the provider: the company does not pay it and the whole bill goes back to the owner as a credit. */
  ownerPaid?: boolean;
  splitOf?: string | null; parts?: number;
  /** The deduction month's owner statement is final (finalised, sent or paid): the bill can no longer be changed here. */
  final: boolean;
  /** The bill is on an owner report (chew, 1 Dec 2026): its statement is final, or its deduction month was paid outside
   *  the system (before settings report.lateFrom: October 2026 and earlier, from the owner workbook). Older answers lack
   *  it; `final` stands in. */
  reported?: boolean;
  receiptId: string | null; reference: string | null; rolled: boolean;
  request?: { id: string; no: string | null; status: string; month: string; amount?: number; reason?: string | null; decidedBy?: string | null } | null;
}

export interface SentBackRequest { id: string; no: string | null; status: string; reason: string | null; decidedBy: string | null; bills: GridBill[]; amount: number }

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

const ORDER: BillState[] = ['pending', 'charged', 'record', 'company'];

export interface Cell { amount: number; state: BillState | RequestState | null; bills: GridBill[] }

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

export interface CellPart { state: BillState; amount: number; deductMonth: string | null; late: boolean }
const PART_ORDER: BillState[] = ['charged', 'pending', 'company', 'record'];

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

export function buildCells(bills: GridBill[]): Map<string, Cell> {
  const key = (b: GridBill) => `${b.unitId}|${b.kind}|${b.billMonth}`;
  const counted = new Set(bills.filter(b => !b.recordOnly).map(key));
  return cellsBy(bills, b => b.billMonth, billState, ORDER, b => b.amount, b => !b.recordOnly || !counted.has(key(b)));
}

export function buildRequestCells(bills: GridBill[]): Map<string, Cell> {
  const live = (b: GridBill) => (b.request ? requestState(b.request.status) : null);
  return cellsBy(bills, b => (live(b) ? b.request!.month : null), live, REQUEST_ORDER, b => b.request?.amount ?? b.amount);
}

const shift = (m: string, by: number) => {
  const t = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

export function months(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = to; m >= from; m = shift(m, -1)) out.push(m);
  return out;
}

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
  baseline: number; changePct: number; nights: number; baselineNights: number;
}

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
