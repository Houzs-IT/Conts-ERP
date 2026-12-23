// Conts only (not part of Houzs's code): has this bill been booked before? (finance, 18 Dec 2026: "when users submit
// payment request, claim or petty cash, please check whether the bill or invoice has been posted before, if yes prompt a
// confirmation window ... whether still need to pay for the bill / invoice again"; then "cross check with a few
// dimensions, like company name, invoice no, date, items, amount. For lalamove, usually the receipt would show the order
// ID"). An AutoCount voucher and an ERP one for the same claim, a bill already in from AutoCount paid again in the ERP,
// and a balance AutoCount had booked asked for again (JY5041), all happened.
//
// POST /claims/already-booked { amountSen, supplierId?, name?, date?, invoiceNumber?, items?, excludeRequestId? }
//   -> { matches: [{ source, docNo, date, amountSen, party, status, same: ['invoice no.', 'company', ...] }] }
// Five things are compared with each paper already in: the company, the bill's own number (an invoice number, or a
// Lalamove / Grab order ID), the amount, the date and the items.
//   · The same number from the same company (or one side not naming it) is the same bill, whatever the amount or date.
//   · Two different numbers are two bills: never asked, however alike the rest (every Lalamove trip has its own order ID).
//   · Without a number on both sides: the same company and amount, and the same day give or take 3, or the same items,
//     within 90 days. When neither side lists items, the same company and amount within 30 days is enough to ask.
// Nothing is refused: the form asks the person. Each place is read on its own; one that cannot be read is skipped, so
// the check never stops a submission.
import { sameName } from './petty-cash-routes';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the routes */
type Db = any;

export type Dimension = 'invoice no.' | 'company' | 'amount' | 'date' | 'items';

export type BookedMatch = {
  source: 'Payment request' | 'Claim' | 'Petty cash' | 'AP invoice' | 'Purchase invoice' | 'Payment voucher' | 'AutoCount purchase invoice';
  docNo: string;
  date: string | null;
  amountSen: number | null;
  party: string | null;
  status: string | null;
  /** The bill's own number on the paper already in, when it has one. */
  billNo: string | null;
  /** What this paper and the new bill have in common. */
  same: Dimension[];
};

export type BookedAsk = {
  amountSen: number;
  supplierId: string | null;
  name: string | null;
  date: string;
  invoiceNumber: string | null;
  items: string | null;
  excludeRequestId: string | null;
};

const MAX_MATCHES = 10;
/** How far either side of the bill's date a bill without the same number is looked for. */
export const AMOUNT_DAYS = 90;
/** Without items on either side, the same company and amount count only this close. */
export const BARE_DAYS = 30;
/** "The same day" for a bill: give or take this many days (a receipt dated the day after the trip, a request made later). */
export const NEAR_DAYS = 3;
const DAY = 86_400_000;
const shift = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY;
/** A bill's own number, compared without spaces, dashes or case: "INV 0181026" is "inv-0181026". */
export const refKey = (v: unknown) => String(v ?? '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();
const usableKey = (v: unknown) => { const k = refKey(v); return k.length >= 3 ? k : null; };

/* Words that say nothing about WHAT was bought. */
const NOISE = new Set(['the', 'and', 'for', 'with', 'from', 'to', 'of', 'per', 'set', 'pcs', 'pc', 'unit', 'units', 'item', 'items',
  'fee', 'fees', 'charge', 'charges', 'payment', 'deposit', 'balance', 'invoice', 'bill', 'total', 'sdn', 'bhd', 'qty', 'nos', 'lot']);
const wordsOf = (v: unknown): Set<string> =>
  new Set(String(v ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3 && !NOISE.has(w) && !/^\d+$/.test(w)));
/** The same items: at least half the words of the shorter list are in the other. Null when either side lists none. */
export function sameItems(a: unknown, b: unknown): boolean | null {
  const x = wordsOf(a); const y = wordsOf(b);
  if (x.size === 0 || y.size === 0) return null;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size) >= 0.5;
}

/** Read one place; a place that fails, building the query or running it, is skipped. */
async function rows(q: () => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<Array<Record<string, any>>> {
  try {
    const { data, error } = await q();
    return error ? [] : ((data ?? []) as Array<Record<string, any>>);
  } catch { return []; }
}
const byId = (...lists: Array<Array<Record<string, any>>>) => [...new Map(lists.flat().map(r => [String(r.id ?? r.pi_no), r])).values()];

const text = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

export function readAsk(b: Record<string, unknown>, today: string): BookedAsk | null {
  const amountSen = Number(b.amountSen);
  if (!(Number.isInteger(amountSen) && amountSen > 0)) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date ?? '')) ? String(b.date) : today;
  const invoiceNumber = text(b.invoiceNumber, 80);
  return {
    amountSen, date,
    supplierId: text(b.supplierId, 64),
    name: text(b.name, 200),
    invoiceNumber: invoiceNumber && usableKey(invoiceNumber) ? invoiceNumber : null,
    items: text(b.items, 500),
    excludeRequestId: text(b.excludeRequestId, 64),
  };
}

/** What the bill says, kept on a claim or a request when it is handed in (migration 0498): its number, date and items as
 *  read from the photo. Absent fields stay absent, so an older form keeps working. */
export function billColumns(b: Record<string, unknown>): Record<string, string | null> {
  const no = text(b.billNo, 80);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.billDate ?? '')) ? String(b.billDate) : null;
  const items = text(b.billItems, 500);
  if (!no && !date && !items) return {};
  return { bill_no: no, bill_no_key: no ? usableKey(no) : null, bill_date: date, bill_items: items };
}

type Candidate = {
  source: BookedMatch['source']; docNo: string; date: string | null; amountSen: number | null; party: string | null; status: string | null;
  /** The same company: true, false, or null when this paper names none. */
  company: boolean | null;
  billNo: string | null; items: string | null;
};

export async function findBooked(sb: Db, companyId: number, ask: BookedAsk): Promise<BookedMatch[]> {
  const from = shift(ask.date, -AMOUNT_DAYS);
  const to = shift(ask.date, AMOUNT_DAYS);
  const supplier = ask.supplierId
    ? (await rows(() => sb.from('suppliers').select('id, code, name').eq('company_id', companyId).eq('id', ask.supplierId)))[0] ?? null
    : null;
  const names = [ask.name, supplier?.name].filter((n): n is string => !!n && !!n.trim());
  /* The same company: the supplier picked, else a name that reads the same letter for letter. */
  const companyOf = (supplierId: unknown, name: unknown): boolean | null => {
    if (ask.supplierId && supplierId) return String(supplierId) === ask.supplierId || (!!name && names.some(n => sameName(String(name), n)));
    if (!name || names.length === 0) return null;
    return names.some(n => sameName(String(name), n));
  };
  const key = ask.invoiceNumber ? usableKey(ask.invoiceNumber) : null;
  const typed = ask.invoiceNumber?.replace(/[%_\\]/g, '') ?? '';
  const cands: Candidate[] = [];

  const reqCols = 'id, request_no, supplier_id, payee_name, amount_sen, status, created_at, note, bill_no, bill_no_key, bill_date, bill_items';
  const recCols = 'id, receipt_no, float_id, supplier_id, vendor_name, amount_sen, status, spend_date, note, bill_no, bill_no_key, bill_date, bill_items';
  const [reqByAmount, reqByNo, recByAmount, recByNo, aps, pis, pvs] = await Promise.all([
    rows(() => sb.from('payment_requests').select(reqCols)
      .eq('company_id', companyId).eq('amount_sen', ask.amountSen).gte('created_at', from).lte('created_at', `${to}T23:59:59`)),
    key ? rows(() => sb.from('payment_requests').select(reqCols).eq('company_id', companyId).eq('bill_no_key', key)) : Promise.resolve([]),
    rows(() => sb.from('staff_receipts').select(recCols)
      .eq('company_id', companyId).eq('amount_sen', ask.amountSen).gte('spend_date', from).lte('spend_date', to)),
    key ? rows(() => sb.from('staff_receipts').select(recCols).eq('company_id', companyId).eq('bill_no_key', key)) : Promise.resolve([]),
    /* The supplier's own bills; with none picked, the bills whose number holds the one on this bill. */
    ask.supplierId
      ? rows(() => sb.from('ap_invoices').select('id, invoice_number, supplier_id, supplier_invoice_ref, total_sen, status, invoice_date, notes, payment_request_id')
        .eq('company_id', companyId).eq('supplier_id', ask.supplierId))
      : key ? rows(() => sb.from('ap_invoices').select('id, invoice_number, supplier_id, supplier_invoice_ref, total_sen, status, invoice_date, notes, payment_request_id')
        .eq('company_id', companyId).ilike('supplier_invoice_ref', `%${typed}%`).limit(50)) : Promise.resolve([]),
    ask.supplierId
      ? rows(() => sb.from('purchase_invoices').select('id, invoice_number, supplier_id, supplier_invoice_ref, total_sen, status, invoice_date, notes')
        .eq('company_id', companyId).eq('supplier_id', ask.supplierId))
      : key ? rows(() => sb.from('purchase_invoices').select('id, invoice_number, supplier_id, supplier_invoice_ref, total_sen, status, invoice_date, notes')
        .eq('company_id', companyId).ilike('supplier_invoice_ref', `%${typed}%`).limit(50)) : Promise.resolve([]),
    rows(() => sb.from('payment_vouchers').select('id, pv_number, supplier_id, payee_name, total_sen, status, voucher_date, notes')
      .eq('company_id', companyId).eq('total_sen', ask.amountSen).gte('voucher_date', from).lte('voucher_date', to)),
  ]);

  for (const r of byId(reqByAmount, reqByNo)) {
    if (['WITHDRAWN', 'REJECTED', 'CANCELLED'].includes(String(r.status)) || r.id === ask.excludeRequestId) continue;
    cands.push({ source: 'Payment request', docNo: r.request_no, date: day(r.bill_date) ?? day(r.created_at), amountSen: r.amount_sen,
      party: r.payee_name ?? null, status: r.status, company: companyOf(r.supplier_id, r.payee_name), billNo: r.bill_no ?? null, items: r.bill_items ?? r.note ?? null });
  }
  for (const r of byId(recByAmount, recByNo)) {
    if (['REJECTED', 'REPLACED'].includes(String(r.status))) continue;
    cands.push({ source: r.float_id ? 'Petty cash' : 'Claim', docNo: r.receipt_no, date: day(r.bill_date) ?? day(r.spend_date), amountSen: r.amount_sen,
      party: r.vendor_name ?? null, status: r.status, company: companyOf(r.supplier_id, r.vendor_name), billNo: r.bill_no ?? null, items: r.bill_items ?? r.note ?? null });
  }
  /* An AP invoice lists what it is for: its lines, read only for the few that could be this bill. */
  const apNear = aps.filter(r => Number(r.total_sen) === ask.amountSen || (!!key && usableKey(r.supplier_invoice_ref) === key));
  const apLines = apNear.length
    ? await rows(() => sb.from('ap_invoice_lines').select('ap_invoice_id, description').in('ap_invoice_id', apNear.map(r => r.id)))
    : [];
  const linesOf = new Map<string, string[]>();
  for (const l of apLines) linesOf.set(String(l.ap_invoice_id), [...(linesOf.get(String(l.ap_invoice_id)) ?? []), String(l.description ?? '')]);
  const bills = (list: Array<Record<string, any>>, source: 'AP invoice' | 'Purchase invoice') => {
    for (const r of list) {
      if (['CANCELLED', 'VOID'].includes(String(r.status))) continue;
      if (ask.excludeRequestId && r.payment_request_id === ask.excludeRequestId) continue;
      cands.push({ source, docNo: r.invoice_number, date: day(r.invoice_date), amountSen: r.total_sen, party: supplier?.name ?? null, status: r.status,
        company: ask.supplierId ? String(r.supplier_id) === ask.supplierId : null, billNo: r.supplier_invoice_ref ?? null,
        items: [...(linesOf.get(String(r.id)) ?? []), r.notes ?? ''].join(' · ') || null });
    }
  };
  bills(aps, 'AP invoice');
  bills(pis, 'Purchase invoice');
  for (const r of pvs) {
    if (r.status === 'CANCELLED') continue;
    cands.push({ source: 'Payment voucher', docNo: r.pv_number, date: day(r.voucher_date), amountSen: r.total_sen, party: r.payee_name ?? null,
      status: r.status, company: companyOf(r.supplier_id, r.payee_name), billNo: null, items: r.notes ?? null });
  }
  /* A bill booked in AutoCount before the ERP (its lines are kept, migration 0370): found by the supplier's own number. */
  if (key) {
    const ac = await rows(() => {
      const q = sb.from('acc_autocount_pi_lines').select('pi_no, doc_date, supplier_code, supplier_ref, description, debit_sen').eq('company_id', companyId);
      return (supplier?.code ? q.eq('supplier_code', supplier.code) : q.ilike('supplier_ref', `%${typed}%`)).limit(2000);
    });
    const byPi = new Map<string, { date: string | null; total: number; code: string; ref: string; items: string[] }>();
    for (const l of ac) {
      if (usableKey(l.supplier_ref) !== key) continue;
      const p = byPi.get(l.pi_no) ?? { date: day(l.doc_date), total: 0, code: l.supplier_code, ref: String(l.supplier_ref), items: [] as string[] };
      p.total += Number(l.debit_sen ?? 0);
      if (l.description) p.items.push(String(l.description));
      byPi.set(l.pi_no, p);
    }
    for (const [piNo, p] of byPi) {
      cands.push({ source: 'AutoCount purchase invoice', docNo: piNo, date: p.date, amountSen: p.total || null, party: supplier?.name ?? p.code,
        status: 'In the ledger', company: supplier?.code ? p.code === supplier.code : null, billNo: p.ref, items: p.items.join(' · ') || null });
    }
  }

  const out: BookedMatch[] = [];
  for (const c of cands) {
    const same = judge(ask, key, c);
    if (same) out.push({ source: c.source, docNo: c.docNo, date: c.date, amountSen: c.amountSen, party: c.party, status: c.status, billNo: c.billNo, same });
  }
  /* The bill's own number first, then the most in common, then the newest. */
  return out
    .sort((a, b) => Number(b.same.includes('invoice no.')) - Number(a.same.includes('invoice no.'))
      || b.same.length - a.same.length || String(b.date ?? '').localeCompare(String(a.date ?? '')))
    .slice(0, MAX_MATCHES);
}

/** Whether a paper already in is likely this bill, and what the two share; null when it is not. */
export function judge(ask: BookedAsk, key: string | null, c: Candidate): Dimension[] | null {
  const theirKey = usableKey(c.billNo);
  const same: Dimension[] = [];
  if (key && theirKey) {
    if (key !== theirKey) return null;
    same.push('invoice no.');
  }
  if (c.company === true) same.push('company');
  const amount = c.amountSen === ask.amountSen;
  if (amount) same.push('amount');
  const near = !!c.date && daysApart(c.date, ask.date) <= NEAR_DAYS;
  if (near) same.push('date');
  const items = sameItems(ask.items, c.items);
  if (items) same.push('items');
  /* The same number: the same bill, unless the two name different companies. */
  if (same.includes('invoice no.')) return c.company === false ? null : same;
  if (c.company !== true || !amount) return null;
  if (!c.date || daysApart(c.date, ask.date) > AMOUNT_DAYS) return null;
  if (near || items) return same;
  if (items === false) return null;
  return daysApart(c.date, ask.date) <= BARE_DAYS ? same : null;
}
