// ----------------------------------------------------------------------------
// Which owners are paid (chew, 21 Dec 2026: "应该先记欠账，然后payment还钱"). A month's invoice to owners (owner-invoices.ts) owes
// each unit on a line of its own, and a voucher made by Paid on the Unit report (owner-payments.ts) pays it line for line.
// A unit is paid when a voucher of its month and kind that is not cancelled has its line. That is kept nowhere else, so
// cancelling the voucher owes its units again by itself. Nothing else may pay such an invoice: nobody could say whom.
// And the banks owners can be paid from. Reads only.
// ----------------------------------------------------------------------------
import { resolveRoles } from '../acc/rules';
import { chunkIn } from '../scm/lib/paginate-all';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
export type UnitPaid = { unitId: string; statementId: string | null; amountSen: number; voucherId: string; pvNumber: string; paidOn: string; posted: boolean };

/** A line of an owners' invoice, and of the voucher that pays it. Not the line's id: the invoice is written again when it
 *  changes. */
export const ownerLineKey = (l: { unitId: string; statementId: string | null }): string => `${l.unitId}|${l.statementId ?? ''}`;

/** The units of a month and kind that a voucher pays, or will once approved, by their line. */
export async function unitsPaid(db: any, companyId: number, month: string, kind: string): Promise<Map<string, UnitPaid>> {
  const { data, error } = await db.from('payment_vouchers').select('id, pv_number, status, voucher_date').eq('company_id', companyId).eq('owner_month', month).eq('owner_kind', kind).neq('status', 'CANCELLED');
  if (error) throw new Error(`owners' vouchers: ${error.message}`);
  const vouchers = new Map((data as Array<Record<string, any>>).map((v) => [String(v.id), v]));
  const lines = await chunkIn<Record<string, any>>([...vouchers.keys()], (part, f, t) => db.from('payment_voucher_lines').select('id, pv_id, unit_id, amount_sen, owner_statement_id').eq('company_id', companyId).in('pv_id', part).order('id').range(f, t));
  if (lines.error) throw new Error(`owners' vouchers: ${lines.error.message}`);
  return new Map(lines.data.filter((l) => l.unit_id).map((l) => {
    const v = vouchers.get(String(l.pv_id))!;
    const paid: UnitPaid = { unitId: String(l.unit_id), statementId: l.owner_statement_id ?? null, amountSen: Number(l.amount_sen), voucherId: String(v.id), pvNumber: String(v.pv_number), paidOn: String(v.voucher_date).slice(0, 10), posted: v.status === 'POSTED' };
    return [ownerLineKey(paid), paid];
  }));
}

/** Why AP invoices cannot be paid here: one of them is what a month owes owners. Null when none is. */
export async function ownersBillRefusal(db: any, companyId: number | null, apInvoiceIds: readonly string[]): Promise<{ status: 409 | 500; body: Record<string, unknown> } | null> {
  const ids = [...new Set(apInvoiceIds.filter(Boolean))];
  if (ids.length === 0 || companyId == null) return null;
  const { data, error } = await db.from('ap_invoices').select('id, invoice_number, owner_month').eq('company_id', companyId).in('id', ids);
  if (error) return { status: 500, body: { error: 'load_failed', reason: error.message } };
  const bill = ((data ?? []) as Array<Record<string, any>>).find((b) => b.owner_month);
  return bill ? { status: 409, body: { error: 'owners_bill', message: payOnUnitReport(String(bill.invoice_number)) } } : null;
}
export const payOnUnitReport = (invoiceNumber: string): string => `${invoiceNumber} owes owners, unit by unit. Tick the units on the Unit report and press Paid there.`;

export type PayingBank = { code: string; name: string; isDefault: boolean };
/** The banks a voucher can be paid from: a bank account in use with its letter for the voucher's number. The company's
 *  own choice (BANK_PAY_DEFAULT) is the default. */
export async function payingBanks(db: any, companyId: number): Promise<PayingBank[]> {
  const [accounts, letters, roles] = await Promise.all([
    db.from('accounts').select('account_code, account_name, special_type').eq('company_id', companyId).eq('acc_money', true).eq('is_active', true).order('account_code'),
    db.from('acc_bank_letters').select('account_code, letter').eq('company_id', companyId),
    resolveRoles(db, companyId),
  ]);
  const error = accounts.error ?? letters.error;
  if (error) throw new Error(`banks: ${error.message}`);
  const numbered = new Set((letters.data as Array<Record<string, any>>).filter((l) => l.letter).map((l) => String(l.account_code)));
  return (accounts.data as Array<Record<string, any>>).filter((a) => a.special_type === 'SBK' && numbered.has(String(a.account_code)))
    .map((a) => ({ code: String(a.account_code), name: String(a.account_name), isDefault: a.account_code === roles.BANK_PAY_DEFAULT }));
}
