// ----------------------------------------------------------------------------
// What a renovation project has ordered and the books do not hold yet (SOP
// 4.2.1 已下单未记账; the double count found on 19 Dec 2026).
//
// A renovation PO is seldom billed by a purchase invoice. The supplier's bill is
// an AP invoice made from a payment request, or a voucher pays them with no bill
// at all, and neither has to name the PO. So the match is by supplier on each
// project: what their POs buy for it, less what the books hold from them on it.
// A bill put on another project leaves the PO open here, so cost spent plus
// ordered, not billed still counts it once over the two projects.
// ----------------------------------------------------------------------------

import { paginateAll } from '../scm/lib/paginate-all';
import { inChunks } from './reno-completion';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped throughout the acc layer */
type Db = any;

/** One supplier's amount on one project. */
export type SupplierSen = { projectId: number; supplierId: string; sen: number };

/** Per project: each supplier's orders less what the books hold from them. A supplier who billed more than was ordered
 *  covers nobody else's order. */
export function notBilledByProject(ordered: readonly SupplierSen[], booked: readonly SupplierSen[]): Map<number, number> {
  const keyOf = (x: SupplierSen): string => `${x.projectId}|${x.supplierId}`;
  const left = new Map<string, SupplierSen>();
  for (const o of ordered) left.set(keyOf(o), { ...o, sen: (left.get(keyOf(o))?.sen ?? 0) + o.sen });
  for (const b of booked) {
    const l = left.get(keyOf(b));
    if (l) l.sen -= b.sen;
  }
  const byProject = new Map<number, number>();
  for (const { projectId, sen } of left.values()) if (sen > 0) byProject.set(projectId, (byProject.get(projectId) ?? 0) + sen);
  return byProject;
}

/** A name up to its first bracket, letters only: "ALI (X0000001)" and "ALI (X0000001) (PAINTING)" are one. */
const plainName = (v: unknown): string => (String(v ?? '').split('(')[0] ?? '').replace(/[^\p{L}]/gu, '').toUpperCase();

/** Project costs a posted voucher paid straight to a supplier, with no bill behind them, by the date. `suppliers`: the
 *  projects' PO suppliers, id to name. The supplier is the one on the voucher, else on its payment request, else the one
 *  whose name the payee carries. A claim's voucher pays the staff, and a voucher paying a bill debits no cost: neither counts. */
export async function paidWithoutBill(sb: Db, companyId: number, projectIds: number[], asOf: string, suppliers: ReadonlyMap<string, string>): Promise<SupplierSen[]> {
  const [onProjects, costAccounts] = await Promise.all([
    inChunks(projectIds, (b, f, t) => sb.from('payment_voucher_lines').select('id, pv_id, project_id, debit_account_code, amount_sen, payment_request_id')
      .eq('company_id', companyId).in('project_id', b).is('staff_receipt_id', null).order('id').range(f, t), 'voucher lines'),
    paginateAll<{ account_code: string }>((f, t) => sb.from('accounts').select('account_code').eq('company_id', companyId).eq('account_type', 'EXPENSE').order('account_code').range(f, t)),
  ]);
  if (costAccounts.error) throw new Error(`project status: accounts: ${costAccounts.error.message}`);
  const isCost = new Set((costAccounts.data ?? []).map((a) => String(a.account_code)));
  const lines = onProjects.filter((l) => isCost.has(String(l.debit_account_code)));
  const vouchers = await inChunks([...new Set(lines.map((l) => String(l.pv_id)))], (b, f, t) => sb.from('payment_vouchers').select('id, supplier_id, payee_name, payment_request_id')
    .eq('company_id', companyId).in('id', b).eq('status', 'POSTED').is('staff_receipt_id', null).lte('voucher_date', asOf).order('id').range(f, t), 'vouchers');
  const voucherOf = new Map(vouchers.map((v) => [String(v.id), v]));
  const requestIds = [...lines, ...vouchers].map((x) => x.payment_request_id).filter(Boolean).map(String);
  const requests = await inChunks([...new Set(requestIds)], (b, f, t) => sb.from('payment_requests').select('id, supplier_id')
    .eq('company_id', companyId).in('id', b).order('id').range(f, t), 'payment requests');
  const askedBy = new Map(requests.map((r) => [String(r.id), r.supplier_id]));
  const named = (payee: unknown): string | null => {
    const same = plainName(payee) ? [...suppliers].filter(([, name]) => plainName(name) === plainName(payee)) : [];
    return same.length === 1 ? same[0]![0] : null;
  };
  return lines.flatMap((l) => {
    const v = voucherOf.get(String(l.pv_id));
    if (!v) return [];
    const supplierId = v.supplier_id ?? askedBy.get(String(l.payment_request_id ?? v.payment_request_id)) ?? named(v.payee_name);
    return supplierId == null ? [] : [{ projectId: Number(l.project_id), supplierId: String(supplierId), sen: Number(l.amount_sen ?? 0) }];
  });
}
