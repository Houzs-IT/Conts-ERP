/* A customer's credit counted once (owner, 29 Dec 2026).

   What a customer pays on an invoice beyond its amount is their credit, and the next invoice takes it as a payment
   (customer-credits). RM 10,500 paid on an invoice of RM 10,000, RM 500 of it taken by the next one, is RM 10,500 received
   and not RM 11,000. So whoever adds up what the invoices of a contract were paid takes off what this file says.

   The contract's own page sums a customer's credit in SQL (renovation-billing customerCreditSql). The project limit,
   Renovation projects and the Venture Portal's feed read through PostgREST: creditCountedTwice sums it for them. What comes
   off is one rule, creditNotMoney, and scripts/api-checks/renovation-auto-bill.mjs checks that both sums agree. */

import { awaitsConfirmation, confirmedPaymentIds } from '../../acc/receipts';
import { chunkIn } from './paginate-all';

/** What comes off the payments, credit included, on a contract's invoices.
    paidPastSen: paid past their amounts. usedSen: the customer's credit spent or paid back since. waitsSen: credit whose
    payment finance has not confirmed. missingSen: credit whose payment was deleted.

    Which credit was spent is not known where the customer had others, so it is taken to be this contract's own first
    (spentSen), then what finance has not confirmed (in unbackedSen): the contract may then read too little received, never
    too much. */
export function creditNotMoney(credit: { paidPastSen: number; usedSen: number; waitsSen: number; missingSen: number }): { spentSen: number; unbackedSen: number } {
  const spentSen = Math.min(credit.paidPastSen, credit.usedSen);
  return { spentSen, unbackedSen: Math.min(credit.waitsSen, credit.usedSen - spentSen) + credit.missingSen };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client and its rows, untyped as everywhere in scm/lib */
type Row = Record<string, any>;
const n = (v: unknown): number => Number(v ?? 0);
const total = (rows: readonly Row[]): number => rows.reduce((s, r) => s + n(r.amount_sen), 0);
const dayOf = (v: unknown): string => String(v ?? '').slice(0, 10);
const isCredit = (p: Row): boolean => p.method === 'credit';

/** One customer's invoices, what they were paid and the ledger of their credit. */
interface Customer { invoices: Row[]; pays: Row[]; ledger: Row[] }

/** customerCreditSql over rows, then the rule: what comes off the payments on the invoices `own`. `waiting`: the payments
    finance has not confirmed. */
function comesOff({ invoices, pays, ledger }: Customer, own: ReadonlySet<string>, waiting: ReadonlySet<string>): number {
  let paidPastSen = 0, waitsSen = 0, takenHere = 0, takenLive = 0, takenEver = 0, ownBack = 0;
  for (const i of invoices) {
    const on = pays.filter((p) => String(p.sales_invoice_id) === String(i.id));
    const mine = own.has(String(i.id));
    const credit = total(on.filter(isCredit));
    const waits = total(on.filter((p) => waiting.has(String(p.id))));
    const past = Math.max(0, total(on) - n(i.total_sen));
    takenEver += credit;
    /* All a cancelled invoice was paid became credit. This contract's own is what the credit spent is first taken to be. */
    if (String(i.status).toUpperCase() === 'CANCELLED') {
      waitsSen += waits;
      if (mine) ownBack += total(on) - credit - waits;
      continue;
    }
    takenLive += credit;
    if (mine) { paidPastSen += past; takenHere += credit; } else waitsSen += Math.min(waits, past);
  }
  const paidBack = -total(ledger.filter((c) => ['CUSTOMER_REFUND', 'CUSTOMER_REFUND_REVERSAL'].includes(c.source_type)));
  const given = total(ledger.filter((c) => c.source_type !== 'APPLIED_TO_SI'));
  const { spentSen, unbackedSen } = creditNotMoney({ paidPastSen, waitsSen, usedSen: Math.max(0, takenLive + paidBack - ownBack), missingSen: Math.max(0, takenEver - given) });
  return spentSen + Math.min(unbackedSen, takenHere);
}

/** What comes off the payments on these invoices so that a customer's credit counts once: rows like payments, below zero,
    each on the day the credit was spent. None, and nothing is read, while no invoice was paid past its amount or with credit.

    `invoices`: every invoice of the contracts, cancelled ones too, with their total_sen and debtor_code. `pays`: what the live
    ones were paid. `keyOf`: the contract (or project) an invoice counts on. `confirmedOnly`: the caller counts only money
    finance has confirmed; otherwise all that is recorded. */
export async function creditCountedTwice(
  sb: any,
  companyId: number,
  { invoices, pays, keyOf }: { invoices: readonly Row[]; pays: readonly Row[]; keyOf: (invoice: Row) => string },
  { confirmedOnly = false }: { confirmedOnly?: boolean } = {},
): Promise<{ data: Array<{ key: string; paid_at: string; amount_sen: number }>; error: { message: string } | null }> {
  const onInvoice = new Map<string, { sen: number; credit: boolean }>();
  for (const p of pays) {
    const at = onInvoice.get(String(p.sales_invoice_id));
    onInvoice.set(String(p.sales_invoice_id), { sen: (at?.sen ?? 0) + n(p.amount_sen), credit: at?.credit || isCredit(p) });
  }
  const touched = invoices.filter((i) => {
    const on = onInvoice.get(String(i.id));
    return on && i.debtor_code && (on.credit || on.sen > n(i.total_sen));
  });
  if (touched.length === 0) return { data: [], error: null };

  const debtors = [...new Set(touched.map((i) => String(i.debtor_code)))];
  const [theirs, ledger] = await Promise.all([
    chunkIn<Row>(debtors, (b, f, t) => sb.from('sales_invoices').select('id, status, total_sen, debtor_code')
      .eq('company_id', companyId).in('debtor_code', b).order('id').range(f, t)),
    chunkIn<Row>(debtors, (b, f, t) => sb.from('customer_credits').select('id, debtor_code, source_type, amount_sen, entry_date')
      .eq('company_id', companyId).in('debtor_code', b).order('id').range(f, t)),
  ]);
  if (theirs.error || ledger.error) return { data: [], error: theirs.error ?? ledger.error };
  const paid = await chunkIn<Row>(theirs.data.map((i) => String(i.id)), (b, f, t) => sb.from('sales_invoice_payments')
    .select('id, sales_invoice_id, method, amount_sen, paid_at').eq('company_id', companyId).in('sales_invoice_id', b).order('id').range(f, t));
  if (paid.error) return { data: [], error: paid.error };
  const asked = confirmedOnly ? paid.data.filter((p) => awaitsConfirmation(p.method, p.amount_sen)).map((p) => String(p.id)) : [];
  const seen = await confirmedPaymentIds(sb, companyId, 'SIPAY', asked);
  if (!seen.ok) return { data: [], error: { message: seen.reason } };
  const waiting = new Set(asked.filter((id) => !seen.ids.has(id)));

  const data: Array<{ key: string; paid_at: string; amount_sen: number }> = [];
  for (const key of new Set(touched.map(keyOf))) {
    const own = new Set(invoices.filter((i) => keyOf(i) === key).map((i) => String(i.id)));
    for (const debtor of new Set(touched.filter((i) => keyOf(i) === key).map((i) => String(i.debtor_code)))) {
      const mine = theirs.data.filter((i) => String(i.debtor_code) === debtor);
      const ids = new Set(mine.map((i) => String(i.id)));
      const lines = paid.data.filter((p) => ids.has(String(p.sales_invoice_id)));
      const credits = ledger.data.filter((c) => String(c.debtor_code) === debtor);
      const days = [...new Set([...lines.map((p) => dayOf(p.paid_at)), ...credits.map((c) => dayOf(c.entry_date))])].sort();
      let before = 0;
      for (const day of days) {
        const sen = comesOff({ invoices: mine, pays: lines.filter((p) => dayOf(p.paid_at) <= day), ledger: credits.filter((c) => dayOf(c.entry_date) <= day) }, own, waiting);
        if (sen !== before) data.push({ key, paid_at: day, amount_sen: before - sen });
        before = sen;
      }
    }
  }
  return { data, error: null };
}
