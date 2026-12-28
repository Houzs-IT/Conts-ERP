import type { SupabaseClient } from '@supabase/supabase-js';

import { enqueueAcOp, enqueueEdit } from './autocount-outbox';
import { readSoOutstandingSen, readSoPaymentRefs } from './autocount-read';
import { erpOwnsPaymentText } from './ac-payement-owner';
import { isWritebackEnabled } from './autocount-writeback-flag';
import { acUdfMoney, composePaymentUdf, type ErpPaymentRef } from '../../services/autocount-writeback';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped at every call site in this tree, the same alias autocount-outbox.ts and autocount-read.ts use.
type Sb = SupabaseClient<any, any, any>;

const SO_PAYMENT_HEADER_COLS = 'doc_no, company_id, total_revenue_sen, local_total_sen, deposit_sen, linked_ac_docno';

export interface SoPaymentEditBody {
  DocType: 'SO';
  DocNo: string;
  Header: { UDF: { BALANCE?: string; PAYEMENT?: string } };
  Lines: [];
}

/**
 * The /edit body for a payment. Pure.
 *
 * The same two rules the full header keeps (so-edit-header.ts): BALANCE goes
 * as "0.00" when settled and is omitted only when the ERP has no total to
 * compute it from; PAYEMENT is omitted when no payment carries a reference, so
 * the cutover's own text is not blanked. Null when neither field has anything
 * to say — there is then nothing to send.
 */
export function composeSoPaymentEdit(
  acDocNo: string,
  outstandingSen: number | null,
  paymentRefs: readonly ErpPaymentRef[],
): SoPaymentEditBody | null {
  const udf: { BALANCE?: string; PAYEMENT?: string } = {};
  const balance = acUdfMoney(outstandingSen);
  if (balance != null) udf.BALANCE = balance;
  const payement = composePaymentUdf(paymentRefs);
  if (payement) udf.PAYEMENT = payement;
  if (udf.BALANCE == null && udf.PAYEMENT == null) return null;
  return { DocType: 'SO', DocNo: acDocNo, Header: { UDF: udf }, Lines: [] };
}

/**
 * Queue the payment's balance and references for AutoCount.
 *
 * Never throws, and a failure to queue never fails the payment — the outbox's
 * founding property. A read that fails falls back to the whole-document edit,
 * so this path can only ever do better than the one it replaces.
 */
export async function enqueueSoPaymentEdit(
  sb: Sb,
  opts: {
    companyId: number | null | undefined;
    docNo: string;
    createdBy: number | null;
  },
): Promise<boolean> {
  const fallback = () => enqueueEdit(sb, { companyId: opts.companyId, docType: 'SO', docNo: opts.docNo, createdBy: opts.createdBy });
  try {
    if (opts.companyId == null) return false;
    if (!(await isWritebackEnabled(sb, opts.companyId))) return false;

    const { data, error } = await sb.from('mfg_sales_orders')
      .select(SO_PAYMENT_HEADER_COLS)
      .eq('doc_no', opts.docNo)
      .eq('company_id', opts.companyId)
      .maybeSingle();
    if (error) return await fallback();
    const h = data as Record<string, unknown> | null;
    if (!h) return false;
    if (!h.linked_ac_docno) return await fallback();

    const [outstandingSen, paymentRefs] = await Promise.all([
      readSoOutstandingSen(sb, h),
      readSoPaymentRefs(sb, opts.docNo),
    ]);
    const body = composeSoPaymentEdit(String(h.linked_ac_docno), outstandingSen, erpOwnsPaymentText(h.linked_ac_docno) ? paymentRefs : []);
    if (!body) return false;

    return await enqueueAcOp(sb, {
      companyId: opts.companyId,
      op: 'edit',
      docType: 'SO',
      docNo: opts.docNo,
      payload: {
        body: body as unknown as Record<string, unknown>,
        selfDoc: { table: 'mfg_sales_orders', keyCol: 'doc_no', key: opts.docNo },
      },
      dedupeKey: null,
      createdBy: opts.createdBy,
    });
  } catch {
    return await fallback();
  }
}
