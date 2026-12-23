// ----------------------------------------------------------------------------
// Which payment an owner's charge (O2) takes back (chew, 22 Dec 2026: "o2 拿回的应该和我的付款抵消").
//
// The company pays something for an owner and charges it back on the owner's statement. The payment is on its own account
// in the ledger, so the charge comes off that account and only what is left is a cost. A charge is tied to its payment in
// one of three places, each keeping the charge's id (adjustment_id):
//   scm.ledger_owner_charges          one ledger line finance charged an owner for (0440). More than the line may be
//                                     charged, a markup (0444): what is over is the company's, so all of it comes off;
//   scm.payment_request_recoveries    a payment request the owner pays back (0352);
//   scm.staff_receipt_recoveries      a staff claim the owner pays back (0363).
// The last two are kept by unit, not by line, so they come off the unit's lines in order, each as far as its amount (a
// maintenance job's line is never paid back this way: conts/owner-recovery.ts).
//
// A charge typed by hand names no payment, so nothing says what it takes back: it is `left`, with the credits, and with
// the charges for another department's or team's payment, which is not on Rental's page. A payment on a balance sheet
// account was never a cost, so taking it back changes no profit: it is in neither.
// ----------------------------------------------------------------------------
import { loadAccounts } from '../scm/routes/accounting-reports';
import { chunkIn } from '../scm/lib/paginate-all';
import { cleaningTeam, loadSubDepartments, maintenanceTeam } from './sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
/** An owner credit or charge on the Unit report (src/lib/rentalSplit.ts), a charge below zero, in sen. */
export type OwnerItem = { id: string; unitId: string; amount: number };
/** What owners paid back of the payments on one cost account. */
export type PaidBack = { code: string; name: string; amountSen: number };
export type O2PaidBack = { paidBack: PaidBack[]; left: { chargesSen: number; creditsSen: number } };

/** A line of the payment: where it was booked, and its amount. */
type PaidLine = { code: string | null; department: string | null; subId: string | null; amountSen: number };

async function byAdjustment(sb: any, table: string, key: string, ids: string[]): Promise<Array<{ of: string; unitId: string; adjustmentId: string }>> {
  const r = await chunkIn(ids, (part, f, t) => sb.from(table).select(`${key}, unit_id, adjustment_id`).in('adjustment_id', part).order('adjustment_id').range(f, t));
  if (r.error) throw new Error(`${table}: ${r.error.message}`);
  return (r.data as Array<Record<string, unknown>>).map((x) => ({ of: String(x[key]), unitId: String(x.unit_id), adjustmentId: String(x.adjustment_id) }));
}

/** The lines of the requests (or claims) named that can be paid back, by request and unit, in order. */
async function unitLines(sb: any, table: string, key: string, ids: string[]): Promise<Map<string, PaidLine[]>> {
  const r = await chunkIn([...new Set(ids)], (part, f, t) => sb.from(table)
    .select(`id, ${key}, unit_id, department, sub_department_id, account_code, amount_sen, maintenance_issue_id, sort`).in(key, part).order('sort').order('id').range(f, t));
  if (r.error) throw new Error(`${table}: ${r.error.message}`);
  const out = new Map<string, PaidLine[]>();
  for (const l of r.data as Array<Record<string, any>>) {
    if (!l.unit_id || l.maintenance_issue_id) continue;
    const k = `${l[key]}|${l.unit_id}`;
    out.set(k, [...(out.get(k) ?? []), { code: l.account_code ?? null, department: l.department ?? null, subId: l.sub_department_id ?? null, amountSen: Number(l.amount_sen) }]);
  }
  return out;
}

/** A charge laid over its payment's lines: each as far as its own amount, and anything over them all on the last. */
export function placeCharge(chargeSen: number, lines: readonly PaidLine[]): Array<PaidLine & { takenSen: number }> {
  let rest = chargeSen;
  return lines.flatMap((l, i) => {
    const takenSen = i === lines.length - 1 ? rest : Math.min(rest, Math.max(0, l.amountSen));
    rest -= takenSen;
    return takenSen ? [{ ...l, takenSen }] : [];
  });
}

export async function o2PaidBack(sb: any, companyId: number, items: readonly OwnerItem[]): Promise<O2PaidBack> {
  const left = { chargesSen: 0, creditsSen: 0 };
  const charges = items.filter((x) => x.amount < 0);
  for (const x of items) if (x.amount > 0) left.creditsSen += x.amount;
  if (charges.length === 0) return { paidBack: [], left };

  const ids = charges.map((x) => x.id);
  const [onLines, onRequests, onClaims, teams, chart] = await Promise.all([
    byAdjustment(sb, 'ledger_owner_charges', 'line_id', ids),
    byAdjustment(sb, 'payment_request_recoveries', 'request_id', ids),
    byAdjustment(sb, 'staff_receipt_recoveries', 'receipt_id', ids),
    loadSubDepartments(sb, companyId), loadAccounts(sb, companyId),
  ]);
  if (!teams.ok) throw new Error(`departments: ${teams.error}`);
  if (!chart.ok) throw new Error(`chart of accounts: ${chart.reason}`);
  const [entries, requestLines, claimLines] = await Promise.all([
    chunkIn([...new Set(onLines.map((x) => x.of))], (part, f, t) => sb.from('v_gl_entries')
      .select('line_id, account_code, debit_sen, credit_sen, department, sub_department_id').eq('company_id', companyId).in('line_id', part).order('line_id').range(f, t)),
    unitLines(sb, 'payment_request_lines', 'request_id', onRequests.map((x) => x.of)),
    unitLines(sb, 'staff_receipt_lines', 'receipt_id', onClaims.map((x) => x.of)),
  ]);
  if (entries.error) throw new Error(`ledger lines: ${entries.error.message}`);

  const lineOf = new Map((entries.data as Array<Record<string, any>>).map((l): [string, PaidLine] => [String(l.line_id),
    { code: l.account_code ?? null, department: l.department ?? null, subId: l.sub_department_id ?? null, amountSen: Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0) }]));
  const linesOf = new Map<string, PaidLine[]>();
  for (const x of onLines) { const l = lineOf.get(x.of); if (l) linesOf.set(x.adjustmentId, [l]); }
  for (const x of onRequests) linesOf.set(x.adjustmentId, requestLines.get(`${x.of}|${x.unitId}`) ?? []);
  for (const x of onClaims) linesOf.set(x.adjustmentId, claimLines.get(`${x.of}|${x.unitId}`) ?? []);

  const other = new Set([cleaningTeam(teams.list)?.id, maintenanceTeam(teams.list)?.id].filter((id) => id != null));
  const accounts = new Map(chart.accounts.map((a) => [a.account_code, a]));
  const back = new Map<string, number>();
  for (const x of charges) {
    const placed = placeCharge(-x.amount, linesOf.get(x.id) ?? []);
    if (placed.length === 0) { left.chargesSen += -x.amount; continue; }
    for (const l of placed) {
      const type = l.code ? accounts.get(l.code)?.account_type : null;
      const rental = l.department === 'rental' && !(l.subId && other.has(l.subId));
      if (rental && type && ['ASSET', 'LIABILITY', 'EQUITY'].includes(type)) continue;
      if (!rental || !l.code || type !== 'EXPENSE') { left.chargesSen += l.takenSen; continue; }
      back.set(l.code, (back.get(l.code) ?? 0) + l.takenSen);
    }
  }
  return {
    paidBack: [...back].sort(([a], [b]) => a.localeCompare(b)).map(([code, amountSen]) => ({ code, name: accounts.get(code)?.account_name ?? code, amountSen })),
    left,
  };
}
