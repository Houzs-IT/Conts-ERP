/** What each Airbnb payout is made of (finance, 15 Dec 2026: "is it able to get the breakdown of incomes for these
 *  payouts?", for a journal entry from it later). Airbnb's CSV lists a Payout line and under it the lines it pays; the
 *  upload records each line's payout (airbnb_transactions.payout_key, migration 0488). Here each of those lines is sorted
 *  into what it is for the books, using the month's reconciliation (airbnbRecon.ts):
 *    stay      a reservation's money (Reservation, Adjustment, Resolution Adjustment, a resolution payout the rules do
 *              not call company income): the stay's revenue, which the owner statement shares out;
 *    company   company income the rules found (additional charge, AirCover, recovered, cancelled but paid);
 *    host_fee  a host cancellation fee, or its refund: the company's, never an owner's (R15);
 *    other     a line with no confirmation code, such as Airbnb's own credits ("Misc Credit", a quarterly rebate).
 *  A payout is settled when finance has settled every line in it (finance, 15 Dec 2026: "only allowed to create journal
 *  after every breakdown is settled"): its reservation needed no confirming, or finance confirmed it or kept it as it
 *  is. A line with no confirmation code has nothing to confirm. Once a reservation is decided, its company income is
 *  what finance recorded (airbnb_company_income, with the type chosen), not the rules' suggestion: kept as it is, a
 *  line the rules called company income stays with the reservation.
 *  A line in another currency than the payout (a USD rebate in a MYR payout) is in the payout at the rate Airbnb used,
 *  which the file does not say: its ringgit is what the payout leaves after its ringgit lines.
 *  Pure (no database), amounts in sen. */
import type { IncomeKind, Line, Rule } from './airbnbRecon';

export type PartKind = 'stay' | 'company' | 'host_fee' | 'other';
export const PART_KINDS: Record<PartKind, string> = {
  stay: 'Reservations', company: 'Company income', host_fee: 'Host cancellation fees', other: 'Other Airbnb lines',
};
const FEE_TYPES = ['Cancellation Fee', 'Cancellation Fee Refund'];

export interface PayoutTxn {
  id: string; dedupeKey: string; payoutKey: string | null; txnDate: string; type: string; code: string | null;
  guest: string | null; listing: string | null; details: string | null; currency: string | null; amount: number; paidOut: number;
}
export interface PayoutPart {
  id: string; type: string; code: string | null; guest: string | null; listing: string | null; details: string | null;
  /** The units the system holds the reservation in (empty when it is not in the system). */
  units: string[];
  rule: Rule | null; kind: PartKind; incomeKind: IncomeKind | null;
  /** The income type and sub-type finance recorded, for company income of a decided reservation. */
  typeId: string | null; subTypeId: string | null;
  /** Finance has settled this line (see the head of this file). */
  settled: boolean;
  /** As Airbnb wrote it, in `currency`. */
  currency: string | null; amount: number;
  /** In the payout's currency. */
  value: number;
}
export interface PayoutBreakdown {
  /** False when no line names this payout (its file was uploaded before migration 0488: upload it again). */
  linked: boolean;
  /** Every line settled, and the lines explain the whole transfer: a journal entry may be made from it. */
  settled: boolean;
  /** The confirmation codes still to settle. */
  unsettled: string[];
  parts: PayoutPart[];
  totals: Record<PartKind, number>;
  /** Paid out − the parts added up. 0 when the lines explain the whole transfer. */
  difference: number;
  /** Lines in another currency, and the rate the payout implies for each currency (payout currency per unit). */
  converted: { currency: string; amount: number; value: number; rate: number }[];
}

const same = (a: string | null, b: string | null) => (a ?? '').trim().toUpperCase() === (b ?? '').trim().toUpperCase();

/** Shares `total` over `weights` in proportion, largest remainder first, so the shares add up to it exactly. */
function share(total: number, weights: number[]): number[] {
  const whole = weights.reduce((n, w) => n + w, 0);
  if (!whole) return weights.map((_, i) => (i === 0 ? total : 0));
  const raw = weights.map(w => (total * w) / whole);
  const out = raw.map(Math.trunc);
  let left = total - out.reduce((n, v) => n + v, 0);
  const order = raw.map((v, i) => ({ i, r: Math.abs(v - Math.trunc(v)) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left !== 0 && k < order.length; k++) { const step = Math.sign(left); out[order[k]!.i] += step; left -= step; }
  return out;
}

/** What finance has done: the codes it decided (confirmed or kept), and the company income it recorded by line id. */
export interface Settled { decided: ReadonlySet<string>; income: ReadonlyMap<string, { typeId: string | null; subTypeId: string | null }> }

/** Each payout of the month (by id) and what it is made of. `txns`: the month's lines, payouts included. */
export function breakdownPayouts(txns: PayoutTxn[], lines: Line[], done: Settled = { decided: new Set(), income: new Map() }): Map<string, PayoutBreakdown> {
  const lineOf = new Map(lines.map(l => [l.code, l]));
  const incomeOf = new Map<string, IncomeKind>();
  for (const l of lines) for (const i of l.income) for (const id of i.txnIds) incomeOf.set(id, i.kind);
  const under = new Map<string, PayoutTxn[]>();
  for (const t of txns) if (t.payoutKey && t.type !== 'Payout') under.set(t.payoutKey, [...(under.get(t.payoutKey) ?? []), t]);

  const out = new Map<string, PayoutBreakdown>();
  for (const p of txns.filter(t => t.type === 'Payout')) {
    const items = under.get(p.dedupeKey) ?? [];
    const parts: PayoutPart[] = items.map(t => {
      const line = t.code ? lineOf.get(t.code) ?? null : null;
      const decided = !!t.code && done.decided.has(t.code);
      const recorded = done.income.get(t.id) ?? null;
      // Decided: company income is what finance recorded. Not yet: what the rules suggest.
      const incomeKind = decided ? (recorded ? incomeOf.get(t.id) ?? null : null) : incomeOf.get(t.id) ?? null;
      const company = decided ? !!recorded : !!incomeKind;
      const kind: PartKind = FEE_TYPES.includes(t.type) ? 'host_fee' : company ? 'company' : t.code ? 'stay' : 'other';
      const settled = !t.code || decided || (!!line && !line.needsConfirm);
      return {
        typeId: recorded?.typeId ?? null, subTypeId: recorded?.subTypeId ?? null, settled,
        id: t.id, type: t.type, code: t.code, guest: t.guest, listing: t.listing, details: t.details,
        units: [...new Set((line?.stays ?? []).map(s => s.unit))], rule: line?.rule ?? null, kind, incomeKind,
        currency: t.currency, amount: t.amount, value: t.amount,
      };
    });
    // Lines in another currency take what the payout leaves after its own-currency lines, in proportion to their amounts.
    const foreign = parts.filter(x => x.currency && p.currency && !same(x.currency, p.currency));
    const converted: PayoutBreakdown['converted'] = [];
    if (foreign.length) {
      const local = parts.filter(x => !foreign.includes(x)).reduce((n, x) => n + x.value, 0);
      share(p.paidOut - local, foreign.map(x => x.amount)).forEach((v, i) => { foreign[i]!.value = v; });
      for (const c of [...new Set(foreign.map(x => x.currency!.toUpperCase()))]) {
        const of = foreign.filter(x => x.currency!.toUpperCase() === c);
        const amount = of.reduce((n, x) => n + x.amount, 0), value = of.reduce((n, x) => n + x.value, 0);
        converted.push({ currency: c, amount, value, rate: amount ? Math.round((value / amount) * 10000) / 10000 : 0 });
      }
    }
    const totals: Record<PartKind, number> = { stay: 0, company: 0, host_fee: 0, other: 0 };
    for (const x of parts) totals[x.kind] += x.value;
    const difference = items.length ? p.paidOut - parts.reduce((n, x) => n + x.value, 0) : 0;
    const unsettled = [...new Set(parts.filter(x => !x.settled).map(x => x.code!))].sort();
    out.set(p.id, {
      linked: items.length > 0, settled: items.length > 0 && !unsettled.length && difference === 0, unsettled,
      parts, totals, converted, difference,
    });
  }
  return out;
}
