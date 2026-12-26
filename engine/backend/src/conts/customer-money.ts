// Conts only (not part of Houzs's code): the customer money that has come in, read from ONE place.
//
// Two screens listed it and disagreed (walk findings W5-36, W5-39). Money received read the payments recorded on
// sales orders and called every one "Received": 4 rows, RM 8,890.00. Official receipts read acc_official_receipts,
// which holds a receipt for every sales-order payment AND every sales-invoice payment: 5 rows, RM 9,754.00, all
// "Draft". The RM 864.00 between them was a payment on an invoice that the first list never read.
//
// The keeper is acc_official_receipts: one receipt per payment (acc/receipts.ts), with the customer's name and the
// status finance works by. Money received takes its customer rows from here, and says the same two things the
// receipts say. A payment that has no receipt yet (older data, before the backfill) is still listed, marked so, never
// dropped. The Debtor aging and the Customer ledger read the ledger, which only moves when finance confirms; they
// get the unconfirmed money as its own figure rather than a silent gap.

import { chunkIn, paginateAll } from '../scm/lib/paginate-all';
import { loadPayments, receiptsCheckOf, type CheckReceipt } from '../scm/routes/accounting-receipts-check';
import { readSoRefs } from '../scm/lib/so-ref-lookup';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped throughout the acc layer */
type Db = any;
type Row = Record<string, any>;
type Fail = { ok: false; reason: string };

/** The one pair of words for a customer payment's state, on every screen that shows one. */
export const CUSTOMER_MONEY_STATUS = {
  WAITING_CONFIRM: 'Received - waiting for finance to confirm',
  CONFIRMED: 'Confirmed',
  NO_RECEIPT: 'Received - no receipt yet',
} as const;
export type CustomerMoneyStatus = keyof typeof CUSTOMER_MONEY_STATUS;

export const customerMoneyStatusOf = (receiptStatus: unknown): CustomerMoneyStatus =>
  (String(receiptStatus ?? '').toUpperCase() === 'FORMAL' ? 'CONFIRMED' : 'WAITING_CONFIRM');

export type CustomerMoneyRow = {
  kind: 'CUSTOMER';
  id: string;
  /** The receipt's number; for a payment with no receipt yet, the order or invoice it was recorded on. */
  number: string;
  date: string;
  payer: string;
  moneyAccount: string;
  totalSen: number;
  status: CustomerMoneyStatus;
  statusLabel: string;
  paymentSource: 'SOPAY' | 'SIPAY';
  /** The order or invoice the money was recorded on. */
  docNo: string | null;
  /** What the row opens: the order, or the invoice when the payment names no order. */
  soDocNo: string | null;
  invoiceId: string | null;
  receiptId: number | null;
  soRef: string | null;
  soCustomerSoNo: string | null;
};

const EVERY_DAY = { from: '0001-01-01', to: '9999-12-31' };
const dayOf = (v: unknown): string => String(v ?? '').slice(0, 10);

/** Every customer payment of the range (a month's first and last day, or every day): one row per official receipt,
    then the payments that have none. `scope` adds the caller's company filter to the order lookup. */
export async function loadCustomerMoney(sb: Db, companyId: number, range: { from: string; to: string } | null, scope: (q: any) => any = (q) => q):
  Promise<{ ok: true; rows: CustomerMoneyRow[] } | Fail> {
  const r = range ?? EVERY_DAY;
  const got = await paginateAll<Row>((from, to) => sb.from('acc_official_receipts')
    .select('id, or_number, status, payment_source, payment_id, doc_no, customer_name, method, amount_sen, paid_at, channel_account_code')
    .eq('company_id', companyId).gte('paid_at', r.from).lte('paid_at', r.to)
    .order('paid_at', { ascending: true }).order('or_number', { ascending: true }).range(from, to));
  if (got.error) return { ok: false, reason: `receipts: ${got.error.message}` };
  const receipts = (got.data ?? []) as Row[];
  const payments = await loadPayments(sb, companyId, r);
  if (!payments.ok) return payments;

  /* A payment whose receipt is dated outside the range is not "without a receipt": ask for those by payment. */
  const check = receiptsCheckOf('', payments.rows, receipts.map((x): CheckReceipt => ({
    id: Number(x.id), orNumber: String(x.or_number ?? ''), status: String(x.status ?? ''), source: String(x.payment_source ?? ''),
    paymentId: String(x.payment_id ?? ''), docNo: x.doc_no == null ? null : String(x.doc_no), paidAt: dayOf(x.paid_at), amountSen: Number(x.amount_sen ?? 0),
  })));
  let missing = check.missing;
  if (missing.length > 0 && range) {
    const elsewhere = await chunkIn<Row>(missing.map((p) => p.paymentId), (batch, from, to) =>
      sb.from('acc_official_receipts').select('id, payment_source, payment_id').eq('company_id', companyId).in('payment_id', batch).order('id').range(from, to));
    if (elsewhere.error) return { ok: false, reason: `receipts: ${elsewhere.error.message}` };
    const has = new Set((elsewhere.data ?? []).map((x) => `${x.payment_source}:${x.payment_id}`));
    missing = missing.filter((p) => !has.has(`${p.source}:${p.paymentId}`));
  }

  /* An invoice payment opens its order where the invoice names one, else the invoice. */
  const invoiceNos = [...new Set([
    ...receipts.filter((x) => x.payment_source === 'SIPAY' && x.doc_no).map((x) => String(x.doc_no)),
    ...missing.filter((p) => p.source === 'SIPAY' && p.docNo).map((p) => String(p.docNo)),
  ])];
  const invoiceByNo = new Map<string, { id: string; so: string | null }>();
  if (invoiceNos.length > 0) {
    const inv = await chunkIn<Row>(invoiceNos, (batch, from, to) =>
      sb.from('sales_invoices').select('id, invoice_number, so_doc_no').eq('company_id', companyId).in('invoice_number', batch).order('id').range(from, to));
    if (inv.error) return { ok: false, reason: `invoices: ${inv.error.message}` };
    for (const x of inv.data ?? []) invoiceByNo.set(String(x.invoice_number), { id: String(x.id), so: x.so_doc_no ? String(x.so_doc_no) : null });
  }
  const opens = (source: string, docNo: string | null): { soDocNo: string | null; invoiceId: string | null } => {
    if (!docNo) return { soDocNo: null, invoiceId: null };
    if (source !== 'SIPAY') return { soDocNo: docNo, invoiceId: null };
    const inv = invoiceByNo.get(docNo);
    return { soDocNo: inv?.so ?? null, invoiceId: inv?.id ?? null };
  };

  const rows: CustomerMoneyRow[] = [
    ...receipts.map((x): CustomerMoneyRow => {
      const source = x.payment_source === 'SIPAY' ? 'SIPAY' : 'SOPAY';
      const docNo = x.doc_no == null ? null : String(x.doc_no);
      const status = customerMoneyStatusOf(x.status);
      return {
        kind: 'CUSTOMER', id: `or-${x.id}`, number: String(x.or_number ?? ''), date: dayOf(x.paid_at),
        payer: String(x.customer_name ?? '').trim() || 'Customer', moneyAccount: String(x.channel_account_code ?? x.method ?? '') || '—',
        totalSen: Number(x.amount_sen ?? 0), status, statusLabel: CUSTOMER_MONEY_STATUS[status],
        paymentSource: source, docNo, ...opens(source, docNo), receiptId: Number(x.id), soRef: null, soCustomerSoNo: null,
      };
    }),
    ...missing.map((p): CustomerMoneyRow => ({
      kind: 'CUSTOMER', id: `${p.source}-${p.paymentId}`, number: p.docNo ?? '—', date: p.paidAt,
      payer: 'Customer', moneyAccount: p.method || '—', totalSen: p.amountSen,
      status: 'NO_RECEIPT', statusLabel: CUSTOMER_MONEY_STATUS.NO_RECEIPT,
      paymentSource: p.source, docNo: p.docNo, ...opens(p.source, p.docNo), receiptId: null, soRef: null, soCustomerSoNo: null,
    })),
  ];

  /* The order's customer reference rides along so the page's search finds the payment by it. */
  const refs = await readSoRefs(sb, rows.map((x) => x.soDocNo).filter(Boolean), scope);
  if (refs.error) console.error('[customer-money] SO reference read failed; customer rows carry no SO reference:', refs.error);
  for (const x of rows) {
    const ref = x.soDocNo ? refs.byDoc.get(x.soDocNo) : undefined;
    x.soRef = ref?.ref ?? null;
    x.soCustomerSoNo = ref?.customer_so_no ?? null;
  }
  return { ok: true, rows };
}

export type UnconfirmedMoney = { count: number; sen: number };

/** Customer money received up to `asOf` that finance has not confirmed: it is in no journal yet, so the Debtor aging
    and the Customer ledger still count it as owed. With `partyCodes`, only one customer's (their debtor code, or
    the customer id on an order that names none, as acc/payments.ts customerPartyCode). */
export async function unconfirmedCustomerMoney(sb: Db, companyId: number, asOf: string, partyCodes?: readonly string[]):
  Promise<{ ok: true; unconfirmed: UnconfirmedMoney } | Fail> {
  const got = await paginateAll<Row>((from, to) => sb.from('acc_official_receipts')
    .select('id, payment_source, doc_no, amount_sen, paid_at, status')
    .eq('company_id', companyId).eq('status', 'DRAFT').lte('paid_at', asOf).order('id').range(from, to));
  if (got.error) return { ok: false, reason: `receipts: ${got.error.message}` };
  let drafts = ((got.data ?? []) as Row[]).filter((x) => Number(x.amount_sen ?? 0) > 0);

  if (partyCodes) {
    const wanted = new Set(partyCodes.map(String));
    const docs = (source: string) => [...new Set(drafts.filter((x) => (x.payment_source === 'SIPAY') === (source === 'SIPAY') && x.doc_no).map((x) => String(x.doc_no)))];
    const partyOf = new Map<string, string | null>();
    const [orders, invoices] = await Promise.all([
      chunkIn<Row>(docs('SOPAY'), (batch, from, to) =>
        sb.from('mfg_sales_orders').select('doc_no, debtor_code, customer_id').eq('company_id', companyId).in('doc_no', batch).order('doc_no').range(from, to)),
      chunkIn<Row>(docs('SIPAY'), (batch, from, to) =>
        sb.from('sales_invoices').select('id, invoice_number, debtor_code').eq('company_id', companyId).in('invoice_number', batch).order('id').range(from, to)),
    ]);
    if (orders.error) return { ok: false, reason: `orders: ${orders.error.message}` };
    if (invoices.error) return { ok: false, reason: `invoices: ${invoices.error.message}` };
    const code = (debtor: unknown, customer?: unknown): string | null => String(debtor ?? '').trim() || String(customer ?? '').trim() || null;
    for (const o of orders.data ?? []) partyOf.set(`SOPAY:${o.doc_no}`, code(o.debtor_code, o.customer_id));
    for (const i of invoices.data ?? []) partyOf.set(`SIPAY:${i.invoice_number}`, code(i.debtor_code));
    drafts = drafts.filter((x) => {
      const party = partyOf.get(`${x.payment_source === 'SIPAY' ? 'SIPAY' : 'SOPAY'}:${x.doc_no}`);
      return party != null && wanted.has(party);
    });
  }
  return { ok: true, unconfirmed: { count: drafts.length, sen: drafts.reduce((s, x) => s + Number(x.amount_sen ?? 0), 0) } };
}
