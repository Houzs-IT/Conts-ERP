// Conts only (not part of Houzs's code): has this bill been booked before? (finance, 18 Dec 2026: "when users submit
// payment request, claim or petty cash, please check whether the bill or invoice has been posted before, if yes prompt a
// confirmation window ... whether still need to pay for the bill / invoice again"; then "cross check with a few
// dimensions, like company name, invoice no, date, items, amount. For lalamove, usually the receipt would show the order
// ID"). An AutoCount voucher and an ERP one for the same claim, a bill already in from AutoCount paid again in the ERP,
// and a balance AutoCount had booked asked for again (JY5041), all happened. Finance's own New AP invoice and New voucher
// ask too (chew, 21 Dec 2026: a supplier's sales order was booked first, then its formal invoice booked beside it).
//
// POST /claims/already-booked      { amountSen, wholeSen?, supplierId?, name?, date?, invoiceNumber?, items?, projects?,
//                                    units?, lineSens?, files?, quotation?, voucher?, excludeRequestId? }: the bill on the form
// POST /ap-invoices/already-booked   the same; or { requestIds, receiptIds }: the requests and claims a voucher is about
//                                    to pay, asked about once more, each match naming the one it is like (paper)
//   -> { matches: [{ source, id, docNo, date, amountSen, party, status, billNo, same: ['invoice no.', 'company', ...], todo }] }
// Seven things are compared with each paper already in: the company, the bill's own number (an invoice number, or a
// Lalamove / Grab order ID), its photo or file, the project or unit, the amount, the date and the items.
//   · The same number from the same company (or one side not naming it) is the same bill, whatever the amount or date;
//     and for the same amount whatever the company, one shop being written, or picked, as another. A company goes by its
//     name in full, in short or with a remark in brackets (same-name.ts).
//   · The very same photo or file, for the same amount or for a line of the other, is the same bill, whatever company or
//     home it names (Nov and Dec 2026: one photo handed in twice on the phone, where no shop is named; one order's photo
//     on two homes' requests). For another amount it is not: a quotation pays a deposit, then the balance.
//   · Two different numbers of one kind are two bills (every Lalamove trip has its own order ID), but for a supplier's
//     order and its formal invoice, two papers for one purchase: see onePurchase. An order's number beside a receipt's
//     says nothing.
//   · Without a number on both sides: the same company and amount, and the same day give or take 3, or the same items,
//     within 90 days. When neither side lists items, the same company and amount within 25 days is enough to ask.
//   · Two papers that each say what they are for, and name no project or unit in common, are two purchases, unless their
//     number is the same (a supplier's price list asks the same for every home). One home is one place, though it has two
//     projects, or is a project on one paper and a rental unit on the other.
//   · A bill answers to its whole amount and to its parts, what is still to be paid of it and each payment on it: the
//     balance of a bill, entered as a bill of its own, is that purchase again. A deposit asked for is compared by the
//     whole it is a deposit on as well.
//   · A utility bill is handed in by staff as well as scanned by finance. A scan's request says its bill's number and the
//     end of its period, so without a number the two go by the day each came in as well, and never as an order and its
//     invoice. Two of one scan are told apart on the Scan bills page.
//   · A voucher typed by hand: the same payee and amount within 20 days, or that supplier's bill for the amount still to
//     be paid. A monthly fee's next voucher is further away than that.
// A paper made from another counts once: the request, not the voucher that pays it; the bill, not the request it is from.
// Nothing is refused: the form asks the person. Each place is read on its own; one that cannot be read is skipped, so
// the check never stops a submission.
import { chunkIn, paginateAll } from '../scm/lib/paginate-all';
import { BILL_COLS, billNumbers, billRuns, digitsLike, isBillNumber, numberedLike, onQuotation, sameBillNumber, type BillTable, type OnQuotation } from '../scm/lib/duplicate-supplier-bill';
import { quoteTotalOfNote } from './payment-requests';
import { PAYS_NOTHING } from './po-claims';
import { sameCompanyAs } from './same-name';
import { fmtSen } from '../scm/shared/format';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the routes */
type Db = any;
type Row = Record<string, any>;

export type Dimension = 'invoice no.' | 'photo or file' | 'company' | 'project or unit' | 'amount' | 'part of the amount' | 'date' | 'items';

export type BookedMatch = {
  source: 'Payment request' | 'Claim' | 'Petty cash' | 'AP invoice' | 'Purchase invoice' | 'Payment voucher' | 'AutoCount purchase invoice';
  /** The paper itself, to open it; null for one only AutoCount's list has. */
  id: string | null;
  docNo: string;
  date: string | null;
  amountSen: number | null;
  party: string | null;
  status: string | null;
  /** The bill's own number on the paper already in, when it has one. */
  billNo: string | null;
  /** What this paper and the new bill have in common. */
  same: Dimension[];
  /** What finance does with it instead of entering the bill again. */
  todo: string | null;
};

export type BookedAsk = {
  amountSen: number;
  /** The whole bill, when the amount is a deposit on it. */
  wholeSen: number | null;
  supplierId: string | null;
  name: string | null;
  date: string;
  /** The day it is handed in, and whether `date` is the one its bill prints: not when it says none (the day it came in
   *  stands for it), nor for a scanned utility bill (the end of its period does). */
  handed: string; dated: boolean;
  invoiceNumber: string | null;
  items: string | null;
  /** The projects ("p12") and units it is for, as far as the form says. */
  places: string[];
  /** Its lines' amounts, when it has more than one. */
  lineSens: number[];
  /** Its photos and files, as the page has them. */
  files: Array<{ size: number; sha256: string }>;
  /** Booked on the supplier's quotation or order (true) or on its formal invoice (false); null when the form does not say. */
  quotation: OnQuotation;
  /** A payment voucher typed by hand, rather than a bill. */
  voucher: boolean;
  /** A request Scan bills made. */
  scanned: boolean;
  /** The request or claim this very bill is on: it, the request it is the balance of, and their bill are not matches.
   *  Its files are this bill's when the page names none. */
  own: string | null;
};

const MAX_MATCHES = 10;
/** Files of the same size read to see if they are the same: more than a few is a supplier's system, not one photo. */
const MAX_READS = 12;
/** The files of one bill looked at: a claim carries up to 20, sent as they are or smaller. */
const MAX_FILES = 40;
/** Requests and claims asked about for one voucher, one after another: most vouchers pay one, the most so far 8. */
const MAX_PAPERS = 20;
/** How far either side of the bill's date a bill without the same number is looked for. */
export const AMOUNT_DAYS = 90;
/** Without items on either side, the same company and amount count only this close: a monthly bill is next month's. */
export const BARE_DAYS = 25;
/** Two vouchers typed for one payee and amount this close are likely one payment. */
export const VOUCHER_DAYS = 20;
/** "The same day" for a bill: give or take this many days (a receipt dated the day after the trip, a request made later). */
export const NEAR_DAYS = 3;
/** How long after a supplier's order its formal invoice may come, and how much of the total may change by then. */
export const PAPER_DAYS = 120;
const PAPER_SHARE = 0.05;
const DAY = 86_400_000;
const shift = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const daysApart = (a: string | null | undefined, b: string | null | undefined) => (a && b ? Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY : Infinity);
/** A bill's own number, compared without spaces, dashes or case: "INV 0181026" is "inv-0181026". */
export const refKey = (v: unknown) => String(v ?? '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();
const usableKey = (v: unknown) => { const k = refKey(v); return k.length >= 3 ? k : null; };
const usable = (v: unknown): v is string => isBillNumber(v) && !!usableKey(v);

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
async function rows(q: () => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<Row[]> {
  try {
    const { data, error } = await q();
    return error ? [] : ((data ?? []) as Row[]);
  } catch { return []; }
}
const byId = (...lists: Row[][]) => [...new Map(lists.flat().map(r => [String(r.id), r])).values()];

const text = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
/** A project or unit as it is compared. */
const placeOf = (r: { project_id?: unknown; unit_id?: unknown }): string[] =>
  [r.project_id != null ? `p${String(r.project_id)}` : null, r.unit_id ? String(r.unit_id) : null].filter((x): x is string => !!x);

export function readAsk(b: Record<string, unknown>, today: string): BookedAsk | null {
  const amountSen = Number(b.amountSen);
  if (!(Number.isInteger(amountSen) && amountSen > 0)) return null;
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date ?? ''));
  const invoiceNumber = text(b.invoiceNumber, 80);
  const wholeSen = Number(b.wholeSen);
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, 200) : []);
  return {
    amountSen, date: dated ? String(b.date) : today, handed: today, dated,
    wholeSen: Number.isInteger(wholeSen) && wholeSen > amountSen ? wholeSen : null,
    supplierId: text(b.supplierId, 64),
    name: text(b.name, 200),
    invoiceNumber: usable(invoiceNumber) ? invoiceNumber : null,
    items: text(b.items, 500),
    places: [...new Set([...list(b.projects).map(project_id => ({ project_id })), ...list(b.units).map(unit_id => ({ unit_id }))].flatMap(placeOf))],
    lineSens: list(b.lineSens).map(Number).filter(n => Number.isInteger(n) && n > 0),
    files: list(b.files).slice(0, MAX_FILES).map(v => (v ?? {}) as Record<string, unknown>).map(f => ({ size: Number(f.size), sha256: String(f.sha256 ?? '') }))
      .filter(f => Number.isInteger(f.size) && f.size > 0 && /^[0-9a-f]{64}$/.test(f.sha256)),
    quotation: typeof b.quotation === 'boolean' ? b.quotation : null,
    voucher: b.voucher === true, scanned: false,
    own: text(b.excludeRequestId, 64),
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

export type Candidate = {
  source: BookedMatch['source']; id: string | null; docNo: string; date: string | null; amountSen: number | null; party: string | null; status: string | null;
  /** The same company: true, false, or null when this paper names none. */
  company: boolean | null;
  /** The supplier's numbers it answers to, the one shown first. */
  numbers: string[];
  items: string | null; places: string[]; quotation: OnQuotation;
  /** Of a bill: what is still to be paid when that is not the whole of it, then what else was once a part of it (what was
   *  open when it was brought from AutoCount, what a request it was made from asked for, a payment on it). */
  leftSen: number | null; parts: number[];
  /** The day it came in, and whether `date` is the one its bill prints (see BookedAsk). */
  handed?: string | null; dated?: boolean;
  /** A request Scan bills made. */
  scanned?: boolean;
  /** It carries the very same photo or file. */
  sameFile?: boolean;
  /** Its lines' amounts. */
  lineSens?: number[];
};

/** The day a paper is shown with: a scanned utility bill's is the day it came in, for its period may end next month. */
const dayOf = (p: { scanned?: boolean; handed?: string | null; date: string | null }) => (p.scanned ? p.handed ?? null : p.date);
const seriesOf = (no: string) => billRuns(no).filter(r => !/^\d/.test(r)).join('|');
/** Two numbers of one kind: the same letters, or as many digits when they have none. Two of them are two papers; an
 *  order's "880012345" and a receipt's "INV-101" may be on one. */
const oneKind = (a: string, b: string) => seriesOf(a) === seriesOf(b) && (seriesOf(a) !== '' || refKey(a).length === refKey(b).length);
const close = (a: number | null, b: number) => a != null && Math.abs(a - b) <= PAPER_SHARE * Math.max(a, b);

/** The amount asked for, and the whole it is a deposit on. */
const sumsOf = (ask: BookedAsk): number[] => [ask.amountSen, ask.wholeSen].filter((n): n is number => n !== null);
const about = (a: number | null, ask: BookedAsk) => sumsOf(ask).some(n => close(a, n));
const sameSum = (c: Candidate, ask: BookedAsk) => sumsOf(ask).some(n => n === c.amountSen);
/** This amount is a part of that bill: what is left of it, a payment on it, or a line of it that has the same photo. */
const isPart = (c: Candidate, sen: number) => c.amountSen !== sen && (c.leftSen === sen || c.parts.includes(sen) || (!!c.sameFile && !!c.lineSens?.includes(sen)));
/** The other way round: that paper, with the same photo, is one line of this bill. */
const isLineOf = (c: Candidate, ask: BookedAsk) => !!c.sameFile && c.amountSen !== null && c.amountSen !== ask.amountSen && ask.lineSens.includes(c.amountSen);

/** The supplier's order (or quotation) and its formal invoice: one purchase on two papers with two numbers. Within 120
 *  days, for the same project or unit and about the same amount; or, when one of the two does not say what it is for, for
 *  the same amount to the sen. Two numbers of one series ("INV-101", "INV-102") are two purchases, unless one of them is
 *  known to be the quotation, or the new one asks for exactly a part of the other for the same project or unit. Tried on
 *  the books of Sep to Dec 2026: all 16 bills AutoCount had on the order were asked about, and few others. */
function onePurchase(ask: BookedAsk, c: Candidate, theirs: string[]): boolean {
  if (!ask.supplierId || ask.scanned || c.scanned || c.source === 'Payment voucher' || daysApart(c.date, ask.date) > PAPER_DAYS) return false;
  const place = ask.places.some(p => c.places.includes(p));
  const part = isPart(c, ask.amountSen);
  if (place && part) return true;
  const quoteAndInvoice = ask.quotation !== null && c.quotation !== null && ask.quotation !== c.quotation;
  if (ask.invoiceNumber && !quoteAndInvoice && theirs.some(n => oneKind(n, ask.invoiceNumber!))) return false;
  if (place) return about(c.amountSen, ask);
  return (part || sameSum(c, ask)) && (quoteAndInvoice || (!!ask.invoiceNumber && theirs.length > 0));
}

/** A bill still to be paid: a voucher typed by hand for its amount books the cost a second time. */
const toPay = (c: Candidate) => (c.source === 'AP invoice' || c.source === 'Purchase invoice') && c.status !== 'PAID';

/** Whether a paper already in is likely this bill, and what the two share; null when it is not. */
export function judge(ask: BookedAsk, c: Candidate): Dimension[] | null {
  const theirs = c.numbers.filter(usable);
  const sameNumber = theirs.some(n => sameBillNumber(n, ask.invoiceNumber));
  const amount = sameSum(c, ask);
  const part = isPart(c, ask.amountSen) || isLineOf(c, ask);
  /* When one of the two does not say its bill's date, the days they came in count as well. */
  const apart = Math.min(daysApart(c.date, ask.date), !ask.dated || c.dated === false ? daysApart(c.handed, ask.handed) : Infinity);
  const items = sameItems(ask.items, c.items);
  const place = ask.places.some(p => c.places.includes(p));
  const same: Dimension[] = [];
  if (sameNumber) same.push('invoice no.');
  if (c.sameFile) same.push('photo or file');
  if (c.company === true) same.push('company');
  if (place) same.push('project or unit');
  if (amount) same.push('amount');
  if (part) same.push('part of the amount');
  if (daysApart(dayOf(c), dayOf(ask)) <= NEAR_DAYS) same.push('date');
  if (items) same.push('items');
  /* The same photo: the same bill, though its shop is written another way. */
  if (c.sameFile && (amount || part)) return same;
  /* The same number: the same bill, unless the two name different companies and amounts. */
  if (sameNumber) return c.company === false && !amount ? null : same;
  if (c.company !== true || (ask.places.length && c.places.length && !place)) return null;
  if (ask.voucher) return (amount || part) && (apart <= VOUCHER_DAYS || (toPay(c) && apart <= PAPER_DAYS)) ? same : null;
  if (onePurchase(ask, c, theirs)) return same;
  if ((ask.invoiceNumber && theirs.some(n => oneKind(n, ask.invoiceNumber!))) || !(amount || part) || apart > AMOUNT_DAYS) return null;
  if (apart <= NEAR_DAYS || items) return same;
  return items === null && apart <= BARE_DAYS ? same : null;
}

type Paper = Omit<Candidate, 'company'>;
/* A scan's note says how many bills it has, not what they are for. */
const fromScan = (r: Row | undefined) => String(r?.source_key ?? '').startsWith('utility:');
const requestPaper = (r: Row): Paper => ({
  source: 'Payment request', id: r.id, docNo: r.request_no, date: day(r.bill_date) ?? day(r.created_at), handed: day(r.created_at), dated: !!r.bill_date, scanned: fromScan(r),
  amountSen: r.amount_sen, party: r.payee_name ?? null, status: r.status,
  numbers: [r.bill_no].filter(Boolean), items: fromScan(r) ? null : r.bill_items ?? r.note ?? null, places: [], quotation: r.owes_formal_invoice === true ? true : null, leftSen: null, parts: [],
});
const receiptPaper = (r: Row): Paper => ({
  source: r.float_id ? 'Petty cash' : 'Claim', id: r.id, docNo: r.receipt_no, date: day(r.bill_date) ?? day(r.spend_date), handed: day(r.created_at), dated: true,
  amountSen: r.amount_sen, party: r.vendor_name ?? null, status: r.status,
  numbers: [r.bill_no].filter(Boolean), items: r.bill_items ?? r.note ?? null, places: [], quotation: null, leftSen: null, parts: [],
});
const requestsOf = (sb: Db, companyId: number) => sb.from('payment_requests')
  .select('id, request_no, supplier_id, payee_name, amount_sen, status, created_at, note, bill_no, bill_no_key, bill_date, bill_items, ap_invoice_id, parent_request_id, owes_formal_invoice, source_key').eq('company_id', companyId);
const receiptsOf = (sb: Db, companyId: number) => sb.from('staff_receipts')
  .select('id, receipt_no, float_id, supplier_id, vendor_name, amount_sen, status, spend_date, note, bill_no, bill_no_key, bill_date, bill_items, created_at').eq('company_id', companyId);

/** The requests and claims a voucher is about to pay, asked about once more, each as it says itself: what already pays
 *  it, or is the same bill. The voucher that paid a request is sometimes copied, then cancelled: the copy pays the money
 *  and names no request, and the request waits to be paid again (Nov 2026: one internet bill, two vouchers). */
export async function papersBooked(sb: Db, companyId: number, b: { requestIds?: unknown; receiptIds?: unknown }, today: string, kept?: Kept): Promise<Array<BookedMatch & { paper: string }>> {
  const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(x => text(x, 64)).filter((x): x is string => !!x))].slice(0, MAX_PAPERS) : []);
  const read = (q: Db, of: string[]) => (of.length ? rows(() => q.in('id', of)) : Promise.resolve([] as Row[]));
  const [requests, receipts, suppliers] = await Promise.all([read(requestsOf(sb, companyId), ids(b.requestIds)), read(receiptsOf(sb, companyId), ids(b.receiptIds)), suppliersOf(sb, companyId)]);
  const papers = [...requests.map(r => ({ r, p: requestPaper(r) })), ...receipts.map(r => ({ r, p: receiptPaper(r) }))].slice(0, MAX_PAPERS);
  await addLines(sb, papers.map(x => x.p));
  const out: Array<BookedMatch & { paper: string }> = [];
  for (const { r, p } of papers) {
    const whole = quoteTotalOfNote(r.note);
    const found = await findBooked(sb, companyId, { amountSen: Number(p.amountSen), wholeSen: whole !== null && whole > Number(p.amountSen) ? whole : null, supplierId: r.supplier_id ?? null, name: p.party, date: p.date ?? today,
      handed: p.handed ?? today, dated: p.dated !== false, scanned: p.scanned === true, invoiceNumber: p.numbers.find(usable) ?? null, items: p.items, places: p.places, lineSens: p.lineSens ?? [], files: [], quotation: p.quotation, voucher: false, own: String(r.id) }, { suppliers, kept });
    /* Two on the voucher that look like one bill: said once. */
    out.push(...found.filter(m => !out.some(x => x.paper === m.docNo && x.docNo === p.docNo)).map(m => ({ ...m, paper: p.docNo })));
  }
  return out;
}
const suppliersOf = (sb: Db, companyId: number) => rows(() => paginateAll<Row>((f, t) => sb.from('suppliers').select('id, code, name').eq('company_id', companyId).order('id').range(f, t)));

const ASKED: ReadonlySet<BookedMatch['source']> = new Set(['Payment request', 'Claim', 'Petty cash']);
/** What finance does instead of booking the bill again. */
function todoOf(ask: BookedAsk, c: Candidate): string | null {
  if (ask.voucher && toPay(c)) return 'Still to be paid. If this voucher pays it, make an AP Payment against that bill instead.';
  if (ask.voucher && ASKED.has(c.source) && !['PAID', 'PAID_BACK', 'TOPPED_UP', 'CLOSED'].includes(String(c.status))) return 'This voucher does not pay it. To pay it, press Make voucher on Payment requests.';
  if (isLineOf(c, ask)) return `This bill has a line of ${fmtSen(c.amountSen!)} with the same photo. If it is the same purchase, leave that line out.`;
  if (isPart(c, ask.amountSen)) {
    return c.leftSen === ask.amountSen ? `${fmtSen(ask.amountSen)} of it is still to be paid. If this is that balance, pay it on that bill: do not enter it again.`
      : `${fmtSen(ask.amountSen)} of it is in already. If this is that part, do not enter it again.`;
  }
  if (ask.wholeSen !== null && c.amountSen === ask.wholeSen && toPay(c)) return 'Booked for the whole, and still to be paid. If this is its deposit, pay it on that bill: do not enter it again.';
  if (c.source === 'AP invoice' && c.quotation === true && ask.quotation === false) return 'Booked on the quotation. If this is its formal invoice, open it and press Replace with formal invoice.';
  if (c.source === 'Purchase invoice' && c.quotation === null) return 'Brought from AutoCount. If this is its formal invoice, open it and put this number in Supplier Invoice Ref.';
  if (c.source === 'AutoCount purchase invoice') return 'Booked in AutoCount, and not open any more when the books moved here.';
  return null;
}

/** AutoCount's own bills of this supplier around the date, or with this number (its lines are kept, migration 0370), but
 *  the ones taken back as copies of a paper booked here. Each says what it was for as the ledger has it. */
async function autocountBills(sb: Db, companyId: number, ask: BookedAsk, codes: string[], broughtOver: Row[] | PromiseLike<Row[]>): Promise<Array<{ piNo: string; date: string | null; total: number; code: string; ref: string | null; items: string; places: string[] }>> {
  if (ask.voucher) return [];
  const read = (narrow: (q: Db) => Db) => rows(() => paginateAll<Row>((f, t) =>
    narrow(sb.from('acc_autocount_pi_lines').select('pi_no, line_no, doc_date, supplier_code, supplier_ref, description, debit_sen').eq('company_id', companyId))
      .order('pi_no').order('line_no').range(f, t)));
  const no = ask.invoiceNumber;
  const [open, near, numbered, typedApart] = await Promise.all([
    broughtOver,
    codes.length ? read(q => q.in('supplier_code', codes).gte('doc_date', shift(ask.date, -PAPER_DAYS)).lte('doc_date', shift(ask.date, PAPER_DAYS))) : [],
    no ? read(q => q.ilike('supplier_ref', `%${no.replace(/[%_\\,()]/g, '')}%`)) : [],
    no && codes.length ? read(q => q.in('supplier_code', codes).ilike('supplier_ref', digitsLike(no))) : [],
  ]);
  const bills = new Map<string, { piNo: string; date: string | null; total: number; code: string; ref: string | null; lines: Map<number, Row> }>();
  for (const l of [...near, ...numbered, ...typedApart]) {
    const piNo = String(l.pi_no);
    const p = bills.get(piNo) ?? { piNo, date: day(l.doc_date), total: 0, code: String(l.supplier_code), ref: l.supplier_ref ?? null, lines: new Map<number, Row>() };
    p.lines.set(Number(l.line_no), l);
    bills.set(piNo, p);
  }
  const partOf = new Set(open.filter(r => [Number(r.total_sen), leftOf(r)].includes(ask.amountSen)).map(r => String(r.autocount_pi_no)));
  const could = [...bills.values()].map(p => ({ ...p, total: [...p.lines.values()].reduce((n, l) => n + Number(l.debit_sen ?? 0), 0) }))
    .filter(p => about(p.total, ask) || partOf.has(p.piNo) || sameBillNumber(p.ref, ask.invoiceNumber));
  if (!could.length) return [];
  /* Its entry in the ledger. Bills from before the books began here (1 Sep 2026) have none; one whose entry was reversed
     was taken back. */
  const entries = await rows(() => chunkIn<Row>(could.map(p => p.piNo), (b, f, t) => sb.from('journal_entries').select('id, source_doc_no, reversed')
    .eq('company_id', companyId).eq('source_type', 'ACJ').in('source_doc_no', b).order('id').range(f, t)));
  const live = new Map(entries.filter(e => e.reversed !== true).map(e => [String(e.id), String(e.source_doc_no)]));
  const stands = new Set(live.values());
  const takenBack = new Set(entries.map(e => String(e.source_doc_no)).filter(piNo => !stands.has(piNo)));
  const places = new Map<string, string[]>();
  for (const l of await rows(() => chunkIn<Row>([...live.keys()], (b, f, t) => sb.from('journal_entry_lines').select('id, journal_entry_id, project_id, unit_id')
    .in('journal_entry_id', b).order('id').range(f, t)))) {
    const piNo = live.get(String(l.journal_entry_id))!;
    places.set(piNo, [...(places.get(piNo) ?? []), ...placeOf(l)]);
  }
  return could.filter(p => !takenBack.has(p.piNo)).map(p => ({ piNo: p.piNo, date: p.date, total: p.total, code: p.code, ref: p.ref,
    items: [...p.lines.values()].map(l => l.description).filter(Boolean).join(' · '), places: places.get(p.piNo) ?? [] }));
}

const leftOf = (r: Row) => Number(r.total_sen) - Number(r.paid_sen ?? 0);

/** The bills with a payment of this very amount on them that was not the whole of them. */
async function partPaid(sb: Db, ask: BookedAsk, aps: Row[], pis: Row[]): Promise<Set<string>> {
  const read = (col: 'ap_invoice_id' | 'pi_id', bills: Row[]) => {
    const ids = bills.filter(r => Number(r.total_sen) > ask.amountSen && Number(r.paid_sen ?? 0) >= ask.amountSen).map(r => String(r.id));
    return ids.length ? rows(() => chunkIn<Row>(ids, (b, f, t) => sb.from('pv_allocations').select(`id, ${col}`).in(col, b).eq('applied_sen', ask.amountSen).order('id').range(f, t))) : [];
  };
  const found = await Promise.all([read('ap_invoice_id', aps), read('pi_id', pis)]);
  return new Set(found.flat().map(a => String(a.ap_invoice_id ?? a.pi_id)));
}

/** One home is one place, though it has two projects (one closed, one that took over) or is a project on one paper and a
 *  rental unit on the other: a paper for the bill's own home is given the bill's place. */
async function sameHomes(sb: Db, ask: BookedAsk, papers: Paper[]): Promise<void> {
  const others = papers.filter(p => p.places.length && !p.places.some(x => ask.places.includes(x)));
  if (!ask.places.length || !others.length) return;
  const places = [...new Set([...ask.places, ...others.flatMap(p => p.places)])];
  const isProject = (p: string) => /^p\d+$/.test(p);
  const read = <V extends string | number>(table: string, no: string, ids: V[]) => (ids.length
    ? rows(() => chunkIn<Row, V>(ids, (b, f, t) => sb.schema('public').from(table).select(`id, building, ${no}`).in('id', b).order('id').range(f, t))) : []);
  const [projects, units] = await Promise.all([
    read('projects', 'unit_no', places.filter(isProject).map(p => Number(p.slice(1)))), read('conts_units', 'unit_number', places.filter(p => !isProject(p)))]);
  const homes = new Map([...projects.map(r => [`p${String(r.id)}`, r.building, r.unit_no] as const), ...units.map(r => [String(r.id), r.building, r.unit_number] as const)]
    .map(([place, building, no]) => [place, { building: refKey(building), no: refKey(no) }]));
  /* A building goes by a shorter and a longer name ("ELM", "ELM RESIDENCE"). */
  const same = (a: string, b: string) => {
    const x = homes.get(a); const y = homes.get(b);
    return !!x?.no && !!x.building && x.no === y?.no && !!y.building && (x.building.includes(y.building) || y.building.includes(x.building));
  };
  for (const p of others) p.places.push(...ask.places.filter(mine => p.places.some(x => same(mine, x))));
}

/** Where the papers' photos and files are kept (the SLIPS bucket). */
export type Kept = { get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null> };
/** Each kind of paper's files: the column naming the paper, the size, and where the file is kept. */
const FILES = {
  payment_request_files: ['request_id', 'byte_size', 'r2_key'],
  staff_receipt_files: ['receipt_id', 'byte_size', 'r2_key'],
  acc_ap_invoice_files: ['ap_invoice_id', 'size_bytes', 'file_key'],
  acc_pv_files: ['pv_id', 'size_bytes', 'file_key'],
} as const;
type FileTable = keyof typeof FILES;

/** The papers that carry the very same photo or file, under any name: of the same size first, then read to be sure (a
 *  supplier's system makes many PDFs of one size). A file that cannot be read is not the same. */
async function sameFiles(sb: Db, ask: BookedAsk, kept: Kept | undefined): Promise<Record<FileTable, string[]>> {
  const out: Record<FileTable, string[]> = { payment_request_files: [], staff_receipt_files: [], acc_ap_invoice_files: [], acc_pv_files: [] };
  if (!kept || (!ask.files.length && !ask.own)) return out;
  const read = async (table: FileTable, narrow: (q: Db) => Db, most: number) => {
    const [of, size, key] = FILES[table];
    return (await rows(() => narrow(sb.from(table).select(`id, ${of}, ${size}, ${key}, created_at`)).order('created_at', { ascending: false }).limit(most)))
      .map(r => ({ table, paper: String(r[of]), size: Number(r[size]), key: String(r[key]), at: String(r.created_at) }));
  };
  const shas = new Map<string, Promise<string | null>>();
  const shaAt = (key: string) => {
    const sha = shas.get(key) ?? (async () => {
      try {
        const file = await kept.get(key);
        return file ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(n => n.toString(16).padStart(2, '0')).join('') : null;
      } catch { return null; }
    })();
    shas.set(key, sha);
    return sha;
  };
  const mine: Array<{ size: number; sha: () => string | Promise<string | null> }> = ask.files.length ? ask.files.map(f => ({ size: f.size, sha: () => f.sha256 }))
    : (await Promise.all([read('payment_request_files', q => q.eq('request_id', ask.own), MAX_FILES), read('staff_receipt_files', q => q.eq('receipt_id', ask.own), MAX_FILES)])).flat()
      .map(f => ({ size: f.size, sha: () => shaAt(f.key) }));
  if (!mine.length) return out;
  const sizes = [...new Set(mine.map(f => f.size))];
  const alike = (await Promise.all((Object.keys(FILES) as FileTable[]).map(table => read(table, q => q.in(FILES[table][1], sizes), MAX_READS)))).flat().filter(f => f.paper !== ask.own)
    .sort((a, b) => b.at.localeCompare(a.at));
  /* The newest first, one after another: a Worker never holds several large files at once. */
  for (const f of alike.slice(0, MAX_READS)) {
    if (out[f.table].includes(f.paper)) continue;
    const sha = await shaAt(f.key);
    for (const m of mine) if (sha && m.size === f.size && (await m.sha()) === sha) { out[f.table].push(f.paper); break; }
  }
  return out;
}

export async function findBooked(sb: Db, companyId: number, ask: BookedAsk, given: { suppliers?: Row[]; kept?: Kept } = {}): Promise<BookedMatch[]> {
  const from = shift(ask.date, -PAPER_DAYS);
  const to = shift(ask.date, PAPER_DAYS);
  /* The supplier picked, and every other record of the same name: one shop is sometimes on the list twice, and a claim or
     a voucher names its shop in words. */
  const files = sameFiles(sb, ask, given.kept);
  const all = given.suppliers ?? await suppliersOf(sb, companyId);
  const names = [ask.name, all.find(s => s.id === ask.supplierId)?.name].filter((n): n is string => !!n && !!n.trim());
  const isIts = sameCompanyAs(names);
  const named = (n: unknown) => !!n && isIts(String(n));
  const mine = all.filter(s => s.id === ask.supplierId || named(s.name));
  const ids = [...new Set([ask.supplierId, ...mine.map(s => String(s.id))])].filter((x): x is string => !!x);
  const nameOf = new Map(all.map(s => [String(s.id), String(s.name)]));
  const companyOf = (supplierId: unknown, name: unknown): boolean | null => {
    if ((supplierId && ids.includes(String(supplierId))) || named(name)) return true;
    return (supplierId && ask.supplierId) || (name && names.length) ? false : null;
  };
  const no = ask.invoiceNumber;
  const key = no ? usableKey(no) : null;

  const inWindow = (q: Db, col: string) => q.gte(col, from).lte(col, `${to}T23:59:59`);
  const requests = () => requestsOf(sb, companyId);
  const receipts = () => receiptsOf(sb, companyId);
  const bills = (table: BillTable) => sb.from(table)
    .select(`${BILL_COLS[table]}, supplier_id, total_sen, paid_sen, invoice_date, notes, ${table === 'ap_invoices' ? 'payment_request_id' : 'autocount_pi_no'}`).eq('company_id', companyId);
  /* The supplier's own bills, and any that may carry the number: a bill is sometimes entered under another supplier. */
  const billsOf = async (table: BillTable) => {
    const read = (narrow: (q: Db) => Db) => rows(() => paginateAll<Row>((f, t) => narrow(bills(table)).order('id').range(f, t)));
    return byId(...await Promise.all([ids.length ? read(q => q.in('supplier_id', ids)) : [], no ? read(q => numberedLike(table, q, no)) : []]));
  };
  const vouchersOf = () => sb.from('payment_vouchers').select('id, pv_number, supplier_id, payee_name, total_sen, status, voucher_date, notes, payment_request_id, staff_receipt_id, petty_cash_float_id')
    .eq('company_id', companyId).neq('status', 'CANCELLED');
  /* The papers with the same photo or file, whatever they say. */
  const onFile = async (table: FileTable, q: () => Db) => { const of = (await files)[table]; return of.length ? rows(() => q().in('id', of)) : []; };
  const brought = billsOf('purchase_invoices');
  const [ownRequest, reqByAmount, reqBySupplier, reqByNo, reqOnFile, recByAmount, recByNo, recOnFile, apsOf, apsOnFile, pis, sameTotal, pvsOnFile, acs] = await Promise.all([
    ask.own ? rows(() => requests().eq('id', ask.own)) : [],
    rows(() => inWindow(requests().eq('amount_sen', ask.amountSen), 'created_at')),
    ids.length && !ask.voucher ? rows(() => inWindow(requests().in('supplier_id', ids), 'created_at')) : [],
    key ? rows(() => requests().eq('bill_no_key', key)) : [],
    onFile('payment_request_files', requests),
    rows(() => receipts().eq('amount_sen', ask.amountSen).gte('spend_date', from).lte('spend_date', to)),
    key ? rows(() => receipts().eq('bill_no_key', key)) : [],
    onFile('staff_receipt_files', receipts),
    billsOf('ap_invoices'),
    onFile('acc_ap_invoice_files', () => bills('ap_invoices')),
    brought,
    rows(() => vouchersOf().eq('total_sen', ask.amountSen).gte('voucher_date', from).lte('voucher_date', to)),
    onFile('acc_pv_files', vouchersOf),
    autocountBills(sb, companyId, ask, mine.map(s => s.code).filter(Boolean), brought),
  ]);
  const aps = byId(apsOf, apsOnFile);
  const [vouchers, inPart] = await Promise.all([notPayingAnother(sb, byId(sameTotal, pvsOnFile)), partPaid(sb, ask, aps, pis)]);

  const own = new Set([ask.own, ownRequest[0]?.parent_request_id].filter(Boolean));
  /* Utility bills: Property OS takes one per unit, kind and month, so two of its requests are never the same bill. */
  const cands: Candidate[] = [];
  const live = (r: Row) => !['CANCELLED', 'VOID'].includes(String(r.status));
  const billed = new Set(aps.filter(live).map(r => r.id));
  const asked = byId(reqByAmount, reqBySupplier, reqByNo, reqOnFile);
  for (const r of asked) {
    if (['WITHDRAWN', 'REJECTED', 'CANCELLED'].includes(String(r.status)) || own.has(r.id) || own.has(r.parent_request_id) || billed.has(r.ap_invoice_id)
      || (fromScan(ownRequest[0]) && fromScan(r))) continue;
    cands.push({ ...requestPaper(r), company: companyOf(r.supplier_id, r.payee_name) });
  }
  for (const r of byId(recByAmount, recByNo, recOnFile)) {
    if (!PAYS_NOTHING.has(r.status) && !own.has(r.id)) cands.push({ ...receiptPaper(r), company: companyOf(r.supplier_id, r.vendor_name) });
  }
  /* A bill brought from AutoCount shows what was still owed on the opening day; what it was for, and for how much, is on
     AutoCount's own lines. */
  const lineOf = new Map(acs.map(a => [a.piNo, a]));
  const opened = new Set<string>();
  const bill = (r: Row, table: BillTable) => {
    if (!live(r) || own.has(r.payment_request_id) || r.id === ownRequest[0]?.ap_invoice_id) return;
    const ac = lineOf.get(String(r.autocount_pi_no ?? ''));
    if (ac) opened.add(ac.piNo);
    const whole = ac?.total ?? r.total_sen;
    const left = leftOf(r);
    const madeFrom = asked.filter(q => q.ap_invoice_id === r.id);
    cands.push({ source: table === 'ap_invoices' ? 'AP invoice' : 'Purchase invoice', id: r.id, docNo: r.invoice_number, date: day(r.invoice_date), amountSen: whole,
      party: nameOf.get(String(r.supplier_id)) ?? null, status: r.status, company: ids.length ? ids.includes(String(r.supplier_id)) : null,
      numbers: [...billNumbers(r), ...madeFrom.map(q => q.bill_no).filter(Boolean)],
      items: [ac?.items, r.notes].filter(Boolean).join(' · ') || null, places: ac?.places ?? [], quotation: onQuotation(table, r),
      leftSen: left > 0 && left !== whole ? left : null, parts: [Number(r.total_sen), ...madeFrom.map(q => Number(q.amount_sen)), ...(inPart.has(String(r.id)) ? [ask.amountSen] : [])] });
  };
  for (const r of aps) bill(r, 'ap_invoices');
  for (const r of pis) bill(r, 'purchase_invoices');
  for (const r of vouchers) {
    cands.push({ source: 'Payment voucher', id: r.id, docNo: r.pv_number, date: day(r.voucher_date), amountSen: r.total_sen, party: r.payee_name ?? null,
      status: r.status, company: companyOf(r.supplier_id, r.payee_name), numbers: [], items: r.notes ?? null, places: [], quotation: null, leftSen: null, parts: [] });
  }
  for (const a of acs) {
    if (opened.has(a.piNo)) continue;
    cands.push({ source: 'AutoCount purchase invoice', id: null, docNo: a.piNo, date: a.date, amountSen: a.total || null, party: all.find(s => s.code === a.code)?.name ?? a.code,
      status: 'In the ledger', company: mine.length ? mine.some(s => s.code === a.code) : null, numbers: [a.ref].filter((n): n is string => !!n), items: a.items || null, places: a.places, quotation: null, leftSen: null, parts: [] });
  }

  const carried = new Set(Object.values(await files).flat());
  for (const c of cands) c.sameFile = c.id !== null && carried.has(String(c.id));
  const near = cands.filter(c => c.sameFile || c.numbers.some(n => sameBillNumber(n, no)) || (c.company !== false && (about(c.amountSen, ask) || isPart(c, ask.amountSen))));
  await addLines(sb, near);
  await sameHomes(sb, ask, near);
  const out: BookedMatch[] = [];
  for (const c of cands) {
    const same = judge(ask, c);
    if (same) out.push({ source: c.source, id: c.id, docNo: c.docNo, date: dayOf(c), amountSen: c.amountSen, party: c.party, status: c.status, billNo: c.numbers[0] ?? null, same, todo: todoOf(ask, c) });
  }
  /* The bill's own number first, then the most in common, then the newest. */
  return out
    .sort((a, b) => Number(b.same.includes('invoice no.')) - Number(a.same.includes('invoice no.'))
      || b.same.length - a.same.length || String(b.date ?? '').localeCompare(String(a.date ?? '')))
    .slice(0, MAX_MATCHES);
}

/** Without the vouchers that pay a request, a claim, a petty cash top-up or a bill: that paper is the one to compare. */
async function notPayingAnother(sb: Db, vouchers: Row[]): Promise<Row[]> {
  const typed = vouchers.filter(v => !v.payment_request_id && !v.staff_receipt_id && !v.petty_cash_float_id);
  if (!typed.length) return [];
  const pvIds = typed.map(v => String(v.id));
  const [lines, paid] = await Promise.all([
    rows(() => chunkIn<Row>(pvIds, (b, f, t) => sb.from('payment_voucher_lines').select('id, pv_id, payment_request_id, staff_receipt_id').in('pv_id', b).order('id').range(f, t))),
    rows(() => chunkIn<Row>(pvIds, (b, f, t) => sb.from('pv_allocations').select('id, pv_id').in('pv_id', b).order('id').range(f, t))),
  ]);
  const pays = new Set([...lines.filter(l => l.payment_request_id || l.staff_receipt_id), ...paid].map(l => String(l.pv_id)));
  return typed.filter(v => !pays.has(String(v.id)));
}

/** What each paper is for: its lines' projects, units and amounts, an AP invoice's items, a scanned bill's date. */
async function addLines(sb: Db, papers: Paper[]): Promise<void> {
  await Promise.all((['payment_request_lines.request_id', 'staff_receipt_lines.receipt_id', 'ap_invoice_lines.invoice_id', 'payment_voucher_lines.pv_id'] as const).map(async at => {
    const [table, of] = at.split('.') as [string, string];
    const paper = new Map(papers.filter(p => p.id && LINES[p.source] === table).map(p => [p.id!, p]));
    if (!paper.size) return;
    for (const l of await rows(() => chunkIn<Row>([...paper.keys()], (b, f, t) => sb.from(table).select(`id, ${of}, project_id, unit_id, description, amount_sen${table === 'payment_request_lines' ? ', bill_date' : ''}`).in(of, b).order('id').range(f, t)))) {
      const p = paper.get(String(l[of]))!;
      p.places.push(...placeOf(l));
      p.lineSens = [...(p.lineSens ?? []), Number(l.amount_sen)];
      if (p.scanned && l.bill_date) p.date = day(l.bill_date);
      if (p.source === 'AP invoice' && l.description) p.items = [p.items, l.description].filter(Boolean).join(' · ');
    }
  }));
}
const LINES: Partial<Record<BookedMatch['source'], string>> = {
  'Payment request': 'payment_request_lines', Claim: 'staff_receipt_lines', 'Petty cash': 'staff_receipt_lines', 'AP invoice': 'ap_invoice_lines', 'Payment voucher': 'payment_voucher_lines',
};
