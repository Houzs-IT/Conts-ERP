/* What a renovation instalment's new invoice takes once it is issued, whoever issued it: the Bill button
   (routes/renovation) or the system (lib/renovation-auto-bill-run).

   A paid invoice that was cancelled left its money as customer credit, and a new bill spends it as every other invoice does.
   Then its status, as every other invoice gets it: money already on the contract, what was paid in AutoCount included
   (lib/si-order-deposit), pays it from the start. After commit, because a failure must not undo the bill: the credit
   stands and the invoice reads unpaid. */

import { applyCustomerCreditToSi } from './customer-credits';
import { recomputeSiPaid } from './si-order-deposit';

/* The untyped PostgREST client these take, borrowed rather than spelled out again. */
type Db = Parameters<typeof applyCustomerCreditToSi>[0];

/** The customer credit the invoice took, in sen. Never throws. */
export async function settleNewBill(sb: Db, siId: string, createdBy: string | undefined): Promise<number> {
  const applied = await spendCustomerCredit(sb, siId, createdBy);
  try {
    await recomputeSiPaid(sb, siId);
  } catch (e) {
    console.error('[si-recompute-paid] a new bill was not rolled', siId, e);
  }
  return applied;
}

async function spendCustomerCredit(sb: Db, siId: string, createdBy: string | undefined): Promise<number> {
  try {
    const { data, error } = await sb.from('sales_invoices').select('invoice_number, total_sen, paid_sen, debtor_code, debtor_name').eq('id', siId).maybeSingle();
    if (error) throw new Error(error.message);
    const si = data as { invoice_number: string; total_sen: number; paid_sen: number | null; debtor_code: string | null; debtor_name: string | null } | null;
    if (!si?.debtor_code) return 0;
    const res = await applyCustomerCreditToSi(sb, {
      debtorCode: si.debtor_code, debtorName: si.debtor_name, siId, siNumber: si.invoice_number,
      remainingDueSen: Math.max(0, Number(si.total_sen) - Number(si.paid_sen ?? 0)), createdBy,
    });
    return res.applied;
  } catch (e) {
    console.error('[customer-credit] apply-on-bill failed', siId, e);
    return 0;
  }
}
