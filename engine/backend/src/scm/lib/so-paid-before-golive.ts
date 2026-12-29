// Conts only (not part of Houzs's code): what each order's customer had paid in AutoCount before go-live, for the "paid
// on this SO" rule (shared/so-outstanding.ts soPaidSen). The opening balances carry that money and no payment row does,
// so a reader that adds the rows alone asks the customer for it again (owner, 29 Dec 2026: an order's print left out
// money its own page showed).
//
// A renovation contract's is worked out (acc/reno-paid-before-golive); any other order's is what finance gave for it
// (scm.so_autocount_received, moved to the contract when the order becomes one). The orders list counts the same
// (scm.mfg_sales_orders_with_payment_totals).
import { paidBeforeGoLiveOf } from '../../acc/reno-paid-before-golive';

export type SoPaidBeforeGoLive = { ok: true; sen: Map<string, number> } | { ok: false; reason: string };

/** Batches of 200 order numbers keep the IN list well inside a URL. */
const BATCH = 200;

/** docNo -> sen, for the orders that have any. A failed read comes back `ok: false`: "could not read" is not "paid nothing". */
export async function readSoPaidBeforeGoLive(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST client, untyped like the other scm readers
  sb: any,
  orders: ReadonlyArray<{ doc_no: string; so_kind?: string | null }>,
  companyId: number | null,
): Promise<SoPaidBeforeGoLive> {
  const sen = new Map<string, number>();
  const docsOf = (contract: boolean): string[] => [...new Set(orders.filter((o) => (o.so_kind === 'RENOVATION') === contract).map((o) => o.doc_no).filter(Boolean))];
  const contracts = docsOf(true);
  const others = docsOf(false);
  if (contracts.length > 0 && companyId == null) return { ok: false, reason: 'paid before go-live: the company is not known' };
  try {
    for (let i = 0; i < contracts.length; i += BATCH) {
      for (const [doc, paid] of await paidBeforeGoLiveOf(sb, companyId!, contracts.slice(i, i + BATCH))) if (paid > 0) sen.set(doc, paid);
    }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
  for (let i = 0; i < others.length; i += BATCH) {
    const { data, error } = await sb.from('so_autocount_received').select('so_doc_no, received_sen').in('so_doc_no', others.slice(i, i + BATCH));
    if (error) return { ok: false, reason: `collected in AutoCount: ${error.message}` };
    for (const r of (data ?? []) as Array<{ so_doc_no: string; received_sen: number | string }>) sen.set(String(r.so_doc_no), Number(r.received_sen));
  }
  return { ok: true, sen };
}
