import { confirmBankRefusal, formaliseReceipt } from './receipts';
import { bankChangeRefusal, postConfirmedPayment } from './receipt-confirm';
import { resolveRoles } from './rules';
import { linkReceiptInvoiceBestEffort } from './receipt-invoice';
import { companyCodeById } from '../scm/lib/doc-no';
import { fmtSen } from '../scm/shared/format';

type Db = Parameters<typeof postConfirmedPayment>[0];

export type ConfirmMoneyOk = {
  ok: true;
  orNumber: string;
  already: boolean;
  source: 'SOPAY' | 'SIPAY';
  paymentId: string;
  posting: { status: string; jeNo?: string; reason?: string };
};
export type ConfirmMoneyRefused = { ok: false; http: 400 | 404 | 409 | 500; error: string; message: string };

export async function confirmReceiptMoney(
  sb: Db,
  input: { companyId: number; receiptId: number; accountCode: string | null; actor: string | null },
): Promise<ConfirmMoneyOk | ConfirmMoneyRefused> {
  const { companyId, receiptId, actor } = input;
  const { data: recRaw, error: recErr } = await sb.from('acc_official_receipts')
    .select('id, status, payment_source, payment_id, amount_sen').eq('id', receiptId).eq('company_id', companyId).maybeSingle();
  if (recErr) return { ok: false, http: 500, error: 'load_failed', message: recErr.message };
  if (!recRaw) return { ok: false, http: 404, error: 'not_found', message: `Receipt ${receiptId} not found.` };
  const rec = recRaw as { status: string; payment_source: string; payment_id: string; amount_sen: number };
  const source = rec.payment_source === 'SIPAY' ? 'SIPAY' : 'SOPAY';
  const { data: payRaw, error: payErr } = await sb.from(source === 'SIPAY' ? 'sales_invoice_payments' : 'mfg_sales_order_payments')
    .select('id, amount_sen, method').eq('id', rec.payment_id).eq('company_id', companyId).maybeSingle();
  if (payErr) return { ok: false, http: 500, error: 'load_failed', message: payErr.message };
  if (!payRaw) return { ok: false, http: 409, error: 'payment_gone', message: 'The payment behind this receipt was deleted, so there is nothing to confirm.' };
  const paySen = Number((payRaw as { amount_sen: number }).amount_sen);
  if (rec.status !== 'FORMAL' && Number(rec.amount_sen) !== paySen) {
    return {
      ok: false, http: 409, error: 'payment_edited',
      message: `The payment was edited since this receipt was made (receipt ${fmtSen(Number(rec.amount_sen))}, payment ${fmtSen(paySen)}). Refresh and check it before confirming.`,
    };
  }

  const roles = await resolveRoles(sb, companyId);
  const accountCode = String(input.accountCode ?? '').trim() || roles.BANK_DEFAULT;
  const allowed = await confirmBankRefusal(sb, companyId, accountCode);
  if (!allowed.ok) return { ok: false, http: 500, error: 'load_failed', message: allowed.reason };
  if (allowed.refusal) return { ok: false, http: 400, error: 'bank_not_allowed', message: allowed.refusal };
  /* Posted before confirmation existed onto another account, and already reconciled there: it is not moved. */
  if (rec.status !== 'FORMAL') {
    const moving = await bankChangeRefusal(sb, {
      source, paymentId: String(rec.payment_id), companyId, method: String((payRaw as { method?: string }).method ?? ''), bank: accountCode,
    });
    if (!moving.ok) return { ok: false, http: 500, error: moving.status, message: moving.reason };
    if (moving.refusal) return { ok: false, http: 409, error: 'payment_reconciled', message: moving.refusal };
  }
  const code = await companyCodeById(sb, companyId);
  if (!code) return { ok: false, http: 500, error: 'load_failed', message: `company ${companyId} has no code` };

  const r = await formaliseReceipt(sb, { companyId, companyCode: code, receiptId, accountCode, actor });
  if (!r.ok) return { ok: false, http: r.status === 'bank_letter_missing' ? 409 : r.status === 'not_found' ? 404 : 500, error: r.status, message: r.reason };

  if (r.already !== true && source === 'SOPAY') await linkReceiptInvoiceBestEffort(sb, receiptId, { includeFormal: true });

  let posting: ConfirmMoneyOk['posting'];
  try {
    const p = await postConfirmedPayment(sb, source, String(rec.payment_id), companyId, { newlyConfirmed: r.already !== true });
    posting = p.ok
      ? { status: p.status, ...('jeNo' in p ? { jeNo: p.jeNo } : {}) }
      : { status: p.status, ...(p.reason ? { reason: p.reason } : {}) };
  } catch (e) {
    posting = { status: 'not_posted', reason: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, orNumber: r.orNumber, already: r.already === true, source, paymentId: String(rec.payment_id), posting };
}
