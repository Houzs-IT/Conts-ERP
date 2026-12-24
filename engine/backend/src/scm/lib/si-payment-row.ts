import { createReceiptForPayment, dropDraftReceipt } from '../../acc/receipts';
import { reverseSiPayment } from '../../acc/payments';
import { companyCodeById } from './doc-no';
import { draftEntryBestEffort } from '../../acc/receipt-draft-entry';

export const SI_PAYMENT_COLS =
  'id, sales_invoice_id, paid_at, method, merchant_provider, installment_months, ' +
  'online_type, approval_code, amount_sen, account_sheet, collected_by, note, ' +
  'created_at, created_by';

export type SiPaymentRowInput = {
  salesInvoiceId: string;
  companyId: number | null | undefined;
  paidAt: string;
  method: string;
  merchantProvider?: string | null;
  installmentMonths?: number | null;
  onlineType?: string | null;
  approvalCode?: string | null;
  amountSen: number;
  accountSheet?: string | null;
  collectedBy?: string | null;
  note?: string | null;
  createdBy: string;
};

export async function insertSiPaymentRow(sb: any, p: SiPaymentRowInput) {
  const merchantLike      = p.method === 'merchant' || p.method === 'installment';
  const merchantProvider  = merchantLike ? (p.merchantProvider ?? null) : null;
  const installmentMonths = merchantLike
    ? (typeof p.installmentMonths === 'number' && p.installmentMonths > 0 ? p.installmentMonths : null)
    : null;
  const onlineType        = p.method === 'transfer' ? (p.onlineType ?? null) : null;

  const res = await sb.from('sales_invoice_payments').insert({
    company_id:         p.companyId,
    sales_invoice_id:   p.salesInvoiceId,
    paid_at:            p.paidAt,
    method:             p.method,
    merchant_provider:  merchantProvider,
    installment_months: installmentMonths,
    online_type:        onlineType,
    approval_code:      p.approvalCode ?? null,
    amount_sen:       p.amountSen,
    account_sheet:      p.accountSheet ?? null,
    collected_by:       p.collectedBy ?? null,
    note:               p.note ?? null,
    created_by:         p.createdBy,
  }).select(SI_PAYMENT_COLS).single();

  /* The Official Receipt is born with the payment (GL redesign item 9) — a
     DRAFT for every method until finance confirms the money (SOP 4.2), which
     is when the payment posts (acc/receipt-confirm). BEST-EFFORT: the money
     is recorded; a receipt hiccup must never un-record it, and
     ensureReceiptForPayment heals the gap at the next print. */
  if (!res.error) {
    try {
      const paymentId = String((res.data as { id?: unknown } | null)?.id ?? '');
      const code = p.companyId != null ? await companyCodeById(sb, p.companyId) : null;
      if (paymentId && p.companyId != null && code) {
        const made = await createReceiptForPayment(sb, {
          source: 'SIPAY', paymentId, companyId: p.companyId, companyCode: code,
          docNo: p.salesInvoiceId, method: p.method, amountSen: p.amountSen,
          paidAt: String(p.paidAt ?? '').slice(0, 10) || null, createdBy: p.createdBy ?? null,
        });
        if (made.ok && made.status === 'DRAFT') await draftEntryBestEffort(sb, 'SIPAY', paymentId, p.companyId);
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[receipts] draft OR not created for SI payment:', e);
    }
  }
  return res;
}

/** After an invoice payment is deleted: void its ledger entry (a never-booked
    row no-ops) and drop its DRAFT receipt, so money that is gone cannot be
    confirmed (acc/receipts dropDraftReceipt). Best-effort, like the SO side. */
export async function afterSiPaymentRemoved(sb: any, paymentId: string, invoiceNo: string | null) {
  const unbooked = await reverseSiPayment(sb, paymentId, invoiceNo);
  await dropDraftReceipt(sb, 'SIPAY', paymentId);
  return unbooked;
}
