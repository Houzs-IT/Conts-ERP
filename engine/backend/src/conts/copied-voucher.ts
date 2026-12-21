// Conts only (not part of Houzs's code): a payment voucher cancelled while its copy stands. "Copy as new" brings the payee,
// the lines and the notes, and names nothing it pays: the first voucher still pays the request. When the first was then
// cancelled, the request went back to "to pay" although the copy had paid it, and it was paid a second time (chew,
// 21 Dec 2026: "一次性解决"). So the copy takes over what the cancelled voucher paid, and the request stays paid.
// Its copy: the one live voucher for the same payee and total, no more than 25 days apart (a monthly bill's next one is
// further), that pays nothing else and has each number at the start of a line of its notes, where a voucher made from a
// request puts it. With none, or two, nothing moves: the request waits to be paid again, and the voucher form then names
// what looks like it (already-booked.ts).
import { BARE_DAYS } from './already-booked';
import { eachPays, lineSources, named, type ClaimLink } from './combined-voucher';
import { requestPayments } from './request-vouchers';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the voucher routes */
type Db = any;
type Voucher = { id: string; company_id: number; pv_number: string; status: string; payee_name: string; total_sen: number; voucher_date: string; notes: string | null; payment_request_id: string | null; staff_receipt_id: string | null };
type Line = { id: string; line_no: number; amount_sen: number; payment_request_id: string | null; staff_receipt_id: string | null };

const VOUCHER = 'id, company_id, pv_number, status, payee_name, total_sen, voucher_date, notes, payment_request_id, staff_receipt_id';
const linkOf = (x: { payment_request_id: string | null; staff_receipt_id: string | null }): ClaimLink => ({ paymentRequestId: x.payment_request_id ?? null, staffReceiptId: x.staff_receipt_id ?? null });
async function read<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}
const linesOf = async (sb: Db, pvId: string): Promise<Line[]> =>
  (await read<Line>(sb.from('payment_voucher_lines').select('id, line_no, amount_sen, payment_request_id, staff_receipt_id').eq('pv_id', pvId))).sort((a, b) => a.line_no - b.line_no);
const shift = (d: string, days: number) => new Date(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** What the cancelled voucher paid, now paid by its copy: the copy's number and the requests and claims it took. Null when
 *  it paid none, or has no one copy. */
async function handOver(sb: Db, pvId: string): Promise<{ id: string; pvNumber: string; status: string; papers: string[] } | null> {
  const pv = (await read<Voucher>(sb.from('payment_vouchers').select(VOUCHER).eq('id', pvId))).at(0);
  if (!pv) return null;
  const lines = await linesOf(sb, pvId);
  /* What each line paid; a voucher for one alone names it on itself. */
  const byLine = eachPays(lines.map(linkOf));
  const pays = byLine.some(named) ? byLine : lines.map(() => linkOf(pv));
  if (!pays.some(named)) return null;
  const papers = [...new Set(Object.values(await lineSources(sb, pays.map((l, i) => ({ id: String(i), payment_request_id: l.paymentRequestId, staff_receipt_id: l.staffReceiptId })))))];
  const requestIds = [...new Set(pays.map(l => l.paymentRequestId).filter((x): x is string => !!x))];
  /* Another voucher pays it already: nothing to hand over. */
  const { vouchers } = await requestPayments(sb, requestIds);
  if (!papers.length || requestIds.some(q => (vouchers.get(q) ?? []).some(v => v.status !== 'CANCELLED'))) return null;

  const alike = await read<Voucher>(sb.from('payment_vouchers').select(VOUCHER).eq('company_id', pv.company_id).eq('payee_name', pv.payee_name).eq('total_sen', pv.total_sen).neq('status', 'CANCELLED')
    .is('payment_request_id', null).is('staff_receipt_id', null).is('petty_cash_float_id', null)
    .gte('voucher_date', shift(pv.voucher_date, -BARE_DAYS)).lte('voucher_date', shift(pv.voucher_date, BARE_DAYS)));
  const copies = alike.filter(v => { const first = new Set(String(v.notes ?? '').split('\n').map(l => l.trim().split(/\s/)[0])); return papers.every(no => first.has(no)); });
  if (copies.length !== 1) return null;
  const [copy] = copies as [Voucher];
  const its = await linesOf(sb, copy.id);
  const bills = await read(sb.from('pv_allocations').select('id').eq('pv_id', copy.id));
  const one = papers.length === 1;
  if (bills.length || its.some(l => named(linkOf(l))) || (!one && (its.length !== lines.length || its.some((l, i) => l.amount_sen !== lines[i]!.amount_sen)))) return null;

  const now = new Date().toISOString();
  if (one) await read(sb.from('payment_vouchers').update({ payment_request_id: pays[0]!.paymentRequestId, staff_receipt_id: pays[0]!.staffReceiptId, updated_at: now }).eq('id', copy.id));
  for (const [i, l] of its.entries()) {
    const p = pays[one ? 0 : i]!;
    await read(sb.from('payment_voucher_lines').update({ payment_request_id: p.paymentRequestId, staff_receipt_id: p.staffReceiptId }).eq('id', l.id));
  }
  const receiptIds = [...new Set(pays.map(l => l.staffReceiptId).filter((x): x is string => !!x))];
  if (receiptIds.length) {
    await read(sb.from('staff_receipts').update({ payback_pv_id: copy.id, status: copy.status === 'POSTED' ? 'PAID_BACK' : 'CHECKED', updated_at: now }).in('id', receiptIds).eq('payback_pv_id', pvId));
  }
  return { id: copy.id, pvNumber: copy.pv_number, status: copy.status, papers };
}

/** Run once the voucher is cancelled and before what it settled is undone (claims-voucher-hooks.ts), which then finds the
 *  copy paying it. Best effort, like the hooks beside it: a failure is logged and never undoes the cancel. */
export async function handToCopyBestEffort(sb: Db, pvId: string): Promise<Awaited<ReturnType<typeof handOver>>> {
  try { return await handOver(sb, pvId); } catch (e) {
    // eslint-disable-next-line no-console
    console.error(`[claims] handing what voucher ${pvId} paid to its copy failed:`, (e as Error).message);
    return null;
  }
}
