import { withInstalments } from '../../../acc/receipt-for';
import type { Context, Hono } from 'hono';
import type { Env, Variables } from '../../env';
import { activeCompanyId, scopeToCompany } from '../../lib/companyScope';
import { scmAreaAllows } from '../../middleware/area-guard';
import { awaitsConfirmation, confirmedPaymentIds, ensureReceiptForPayment, loadReceiptParties, withApprovalCodes, withReceiptParty } from '../../../acc/receipts';
import { linkReceiptInvoiceBestEffort } from '../../../acc/receipt-invoice';

type C = Context<{ Bindings: Env; Variables: Variables }>;

const RECEIPT_PRINT_PATH = /\/mfg-sales-orders\/[^/]+\/payments\/[^/]+\/receipt\/?$/;

/** The Sales Orders guard's write bypass for printing a payment's receipt (finance, 7 Dec 2026: Anson, Finance, has
 *  Sales Orders at `view` and was refused "needs edit access to scm.sales.orders"). The print is a POST only because
 *  it may heal a missing receipt row; it changes nothing on the order, so `view` is the level it needs, as the route's
 *  own "anyone who may see the order" says. The handler still applies the order's row scope. */
export const soReceiptPrintBypass = (c: C): boolean =>
  c.req.method.toUpperCase() === 'POST' && RECEIPT_PRINT_PATH.test(c.req.path)
  && scmAreaAllows(c.get('user'), 'scm.sales.orders', 'view');
type Sb = Variables['supabase'];

export interface PaymentReceiptFacts {
  receipt_id: number | null;
  or_number: string | null;
  or_status: string | null;
  sales_invoice_id: string | null;
  invoice_no: string | null;
  confirmed: boolean;
}

type ReceiptRow = { id: number; or_number: string; status: string; payment_id: string; sales_invoice_id?: string | null; invoice_no?: string | null };

export async function receiptFactsFor(
  sb: Sb,
  companyId: number | null,
  payments: ReadonlyArray<{ id: string; method: string | null; amount_sen: number }>,
): Promise<Map<string, PaymentReceiptFacts> | null> {
  const ids = payments.map((p) => String(p.id));
  if (ids.length === 0) return new Map();
  const read = (cols: string) => {
    let q = sb.from('acc_official_receipts').select(cols).eq('payment_source', 'SOPAY').in('payment_id', ids);
    if (companyId !== null) q = q.eq('company_id', companyId);
    return q;
  };
  let res = await read('id, or_number, status, payment_id, sales_invoice_id, invoice_no');
  if (res.error && /sales_invoice_id|invoice_no/.test(res.error.message)) res = await read('id, or_number, status, payment_id');
  if (res.error) return null;
  const confirmed = await confirmedPaymentIds(sb, companyId, 'SOPAY', payments.filter((p) => awaitsConfirmation(p.method, p.amount_sen)).map((p) => String(p.id)));
  if (!confirmed.ok) return null;
  const byPayment = new Map((res.data as unknown as ReceiptRow[]).map((r) => [String(r.payment_id), r]));
  const out = new Map<string, PaymentReceiptFacts>();
  for (const p of payments) {
    const r = byPayment.get(String(p.id));
    out.set(String(p.id), {
      receipt_id: r ? Number(r.id) : null,
      or_number: r ? r.or_number : null,
      or_status: r ? r.status : null,
      sales_invoice_id: r?.sales_invoice_id ?? null,
      invoice_no: r?.invoice_no ?? null,
      confirmed: !awaitsConfirmation(p.method, p.amount_sen) || confirmed.ids.has(String(p.id)),
    });
  }
  return out;
}

export const companyOf = (c: C): number | null => activeCompanyId(c) ?? null;

export function registerPaymentReceiptRoutes(
  mfgSalesOrders: Hono<{ Bindings: Env; Variables: Variables }>,
  /* The sales-order row scope (mfg-sales-orders.ts selfScopedSalesBlocked): true = not the caller's order. */
  blocked: (c: C, docNo: string) => Promise<boolean>,
): void {
  mfgSalesOrders.post('/:docNo/payments/:id/receipt', async (c) => {
    const docNo = c.req.param('docNo');
    const paymentId = c.req.param('id');
    if (await blocked(c, docNo)) return c.json({ error: 'not_found' }, 404);
    const sb = c.get('supabase');
    const { data: pay, error: payErr } = await scopeToCompany(sb.from('mfg_sales_order_payments').select('id, method')
      .eq('id', paymentId).eq('so_doc_no', docNo), c).maybeSingle();
    if (payErr) return c.json({ error: 'load_failed', reason: payErr.message }, 500);
    if (!pay) return c.json({ error: 'not_found', message: `Payment ${paymentId} is not on ${docNo}.` }, 404);
    if ((pay as { method: string | null }).method === 'converted') {
      return c.json({ error: 'no_receipt', message: 'This money was moved from another order: its receipt is on that order.' }, 409);
    }
    const r = await ensureReceiptForPayment(sb, 'SOPAY', paymentId, companyOf(c));
    if (!r.ok) return c.json({ error: 'ensure_failed', reason: r.reason }, r.reason.endsWith('not found') ? 404 : 500);
    if (r.status === 'DRAFT') await linkReceiptInvoiceBestEffort(sb, r.id);
    const { data: row, error: rowErr } = await sb.from('acc_official_receipts').select('*').eq('id', r.id).maybeSingle();
    if (rowErr || !row) return c.json({ error: 'ensure_failed', reason: rowErr?.message ?? 'receipt vanished after ensure' }, 500);
    const co = companyOf(c);
    const rec = row as Record<string, unknown>;
    if (co == null) return c.json({ receipt: rec });
    const withParty = withReceiptParty(rec, await loadReceiptParties(sb, co, [rec]));
    return c.json({ receipt: (await withInstalments(c.env, sb, co, await withApprovalCodes(sb, co, [withParty])))[0] });
  });
}
