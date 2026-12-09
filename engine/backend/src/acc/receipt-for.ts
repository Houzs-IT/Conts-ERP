// Conts only: what an official receipt is for, printed in its description (chew, 30 Nov 2026: "generate or 的时候
// description 要带building 和unit, 还有这个是第多少percentage的payment"), e.g. "ASTRUM R-16-22 · 4TH PAYMENT (5%)".
// The building and unit come with the receipt's order (acc/receipts loadReceiptParties). The instalment is read off the
// renovation contract's billing view (scm/lib/renovation-billing): an invoice's money is its instalment's; an order's
// payment fills the instalments in order after what each invoice holds and what AutoCount was paid before go-live, as
// the SO page's payment cards fill them (renovationSoInstalments), and the instalments it lands in are its own.

import type { BillingView } from '../scm/lib/renovation-billing';
import { fmtSen } from '../scm/shared/format';

export interface OrderPayment { id: string; amountSen: number; paidAt: string | null; createdAt: string | null }
/** `advanceSen`: the payment only part-pays this instalment after finishing others: the extra is an advance towards it. */
export interface InstalmentPart { label: string; pctBp: number; advanceSen?: number }

const pct = (bp: number): string => `${Number((bp / 100).toFixed(2))}%`;
const part = (p: InstalmentPart): string => `${p.label.trim()} (${pct(p.pctBp)})`;

/** "4TH PAYMENT (5%)", "3RD PAYMENT (30%) & 4TH PAYMENT (5%)"; an overpayment (chew, 4 Dec 2026: a customer overpaid the 1st
 *  and 2nd payment and the receipt named the 3rd too) reads "1ST PAYMENT (65%) & 2ND PAYMENT (30%) · RM528.03 advance
 *  paid" (finance, 7 Dec 2026: the advance alone, not the instalment it goes towards); null for none. */
export function instalmentText(parts: readonly InstalmentPart[]): string | null {
  const full = parts.filter((p) => !p.advanceSen).map(part).join(' & ');
  const adv = parts.filter((p) => p.advanceSen).map((p) => `${fmtSen(p.advanceSen!).replace('RM ', 'RM')} advance paid`).join(' · ');
  return [full, adv].filter(Boolean).join(' · ') || null;
}

/** The instalments an order payment lands in (see the header). A payment past every instalment lands in none. */
export function instalmentsOfPayment(view: BillingView, payments: readonly OrderPayment[], paymentId: string, autocountSen = 0): InstalmentPart[] {
  const insts = [...view.instalments].sort((a, b) => a.seq - b.seq);
  const room = insts.map((i) => {
    const before = !i.bill && i.billedBeforeGoLive;
    const amount = i.bill ? i.bill.amountSen : before ? i.beforeGoLiveSen : i.amountSen;
    const held = i.bill?.kind === 'INVOICE' ? i.bill.paidSen : before ? Math.min(Math.max(0, i.paidBeforeGoLiveSen), amount) : 0;
    return Math.max(0, amount - held);
  });
  /* What each instalment holds of it, the one AutoCount invoiced only part of too: leaving that part out filled it again
     from the pool on the next instalment (finance, 9 Dec 2026: SKYLINE EMBASSY C-35-03's RM 10,347.00, its 3rd payment,
     read "3RD PAYMENT (30%) & 4TH PAYMENT (5%)"). That part is not in its room above, so it is paid there already. */
  const heldBefore = insts.reduce((s, i) => s + (!i.bill && i.billedBeforeGoLive
    ? Math.max(0, i.paidBeforeGoLiveSen)
    : Math.min(Math.max(0, i.paidBeforeGoLiveSen), Math.max(0, i.beforeGoLiveSen))), 0);
  const fill = (sen: number, mine: boolean): InstalmentPart[] => {
    const out: InstalmentPart[] = [];
    let left = sen;
    let short = 0;
    for (let k = 0; k < insts.length && left > 0; k++) {
      const take = Math.min(left, room[k]!);
      if (take <= 0) continue;
      short = take < room[k]! ? take : 0;
      room[k]! -= take;
      left -= take;
      if (mine) out.push({ label: insts[k]!.label || `Instalment ${insts[k]!.seq}`, pctBp: insts[k]!.pctBp });
    }
    /* The money finished one or more instalments and only started the next: that next one is an advance, not a payment
       of it. A payment that only part-pays one instalment is still that instalment's part payment. */
    if (out.length > 1 && short > 0) out[out.length - 1]!.advanceSen = short;
    return out;
  };
  /* AutoCount's money the instalments it invoiced do not hold goes first: it was paid before any order payment here. An
     order with no renovation contract brings its own (so_autocount_received, 0403) as `autocountSen`. */
  fill(Math.max(0, view.paidBeforeGoLiveSen - heldBefore) + Math.max(0, autocountSen), false);
  const ordered = payments.filter((p) => p.amountSen > 0)
    .sort((a, b) => String(a.paidAt ?? '').localeCompare(String(b.paidAt ?? '')) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) || a.id.localeCompare(b.id));
  for (const p of ordered) {
    const parts = fill(p.amountSen, p.id === paymentId);
    if (p.id === paymentId) return parts;
  }
  return [];
}

/** The instalment an invoice's money is for: the instalment billed by that invoice. */
export function instalmentOfInvoice(view: BillingView, salesInvoiceId: string): InstalmentPart[] {
  const i = view.instalments.find((x) => x.bill?.salesInvoiceId === salesInvoiceId);
  return i ? [{ label: i.label || `Instalment ${i.seq}`, pctBp: i.pctBp }] : [];
}

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client and Hono env, untyped as everywhere in acc/ */
/** Each receipt row with `instalment`: the instalment text of its renovation contract, or null. Best-effort: a read
    that fails prints the receipt without it. Rows carry sales_order (withReceiptParty) and their payment key. */
export async function withInstalments<T extends { payment_source?: unknown; payment_id?: unknown; sales_order?: unknown; sales_invoice_id?: unknown }>(
  env: any, sb: any, companyId: number, rows: T[],
): Promise<Array<T & { instalment: string | null }>> {
  const none = rows.map((r) => ({ ...r, instalment: null as string | null }));
  const docs = [...new Set(rows.map((r) => String(r.sales_order ?? '').trim()).filter(Boolean))];
  if (docs.length === 0) return none;
  try {
    const { sqlFor, renoDbOf } = await import('../scm/lib/renovation-db');
    const { billingViews } = await import('../scm/lib/renovation-billing');
    const sql = sqlFor(env);
    if (!sql) return none;
    const views = await billingViews(renoDbOf(sql), docs, companyId);
    if (views.size === 0) return none;
    const { data, error } = await sb.from('mfg_sales_order_payments').select('id, so_doc_no, amount_sen, paid_at, created_at')
      .eq('company_id', companyId).in('so_doc_no', [...views.keys()]);
    if (error) throw new Error(error.message);
    const ac = await sb.from('so_autocount_received').select('so_doc_no, received_sen').in('so_doc_no', [...views.keys()]);
    const autocountOf = new Map<string, number>(((ac.error ? [] : ac.data) ?? []).map((x: Record<string, unknown>) => [String(x.so_doc_no), Number(x.received_sen ?? 0)]));
    const paysOf = new Map<string, OrderPayment[]>();
    for (const p of (data ?? []) as Array<Record<string, unknown>>) {
      const doc = String(p.so_doc_no);
      paysOf.set(doc, [...(paysOf.get(doc) ?? []), { id: String(p.id), amountSen: Number(p.amount_sen ?? 0), paidAt: p.paid_at == null ? null : String(p.paid_at), createdAt: p.created_at == null ? null : String(p.created_at) }]);
    }
    return rows.map((r) => {
      const view = views.get(String(r.sales_order ?? '').trim());
      if (!view || view.instalments.length === 0) return { ...r, instalment: null };
      const parts = String(r.payment_source ?? '') === 'SIPAY'
        ? (r.sales_invoice_id ? instalmentOfInvoice(view, String(r.sales_invoice_id)) : [])
        : instalmentsOfPayment(view, paysOf.get(view.soDocNo) ?? [], String(r.payment_id ?? ''), autocountOf.get(view.soDocNo) ?? 0);
      return { ...r, instalment: instalmentText(parts) };
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[receipts] instalment not read:', e);
    return none;
  }
}
