// Conts only (not part of Houzs's code): which supplier bills are posted as documents but carry no journal.
//
// A purchase invoice becomes POSTED on the Procurement side whether or not its journal could be written, and at Conts
// the item groups are deliberately left without ledger accounts for now (owner), so the journal is refused. The AP
// invoices list then said "Posted, RM 700.00 outstanding" while the Supplier ledger and the Creditor ageing, which
// read journals, said RM 0.00. Nothing here posts or changes a bill: it only lets the two screens say which bills the
// ledger does not hold yet, so the difference is shown instead of hidden.

import { chunkIn, paginateAll } from '../scm/lib/paginate-all';
import { toMyrSen } from '../scm/lib/fx';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client and its rows, untyped throughout the acc layer */
type Row = Record<string, any>;
type Db = { from: (table: string) => any };
/* eslint-enable @typescript-eslint/no-explicit-any */
type Fail = { ok: false; reason: string };

export type BillKind = 'PI' | 'API';
/** Why the ledger does not hold a bill. `migrated`: paperwork brought over from another system, never booked here. */
export type NotInLedgerReason = 'no_journal' | 'migrated';
export type BillLedgerState = { inLedger: boolean | null; notInLedgerReason: NotInLedgerReason | null };

export type BillForLedger = {
  status: string | null; totalSen: number;
  /** purchase_invoices.migrated_no_stock / opening_balance; an AP invoice has neither. */
  migrated?: boolean | null; opening?: boolean | null;
};

/** Whether the ledger holds a bill. null: the question does not apply (a draft, a cancelled bill, or one with nothing
    to post). An opening bill is in the ledger through the OPENING journal, not one of its own. */
export function billLedgerState(bill: BillForLedger, hasActiveJournal: boolean): BillLedgerState {
  const status = String(bill.status ?? '').toUpperCase();
  if (status === 'DRAFT' || status === 'CANCELLED' || bill.totalSen <= 0) return { inLedger: null, notInLedgerReason: null };
  if (bill.migrated === true) return { inLedger: false, notInLedgerReason: 'migrated' };
  if (bill.opening === true || hasActiveJournal) return { inLedger: true, notInLedgerReason: null };
  return { inLedger: false, notInLedgerReason: 'no_journal' };
}

const key = (kind: BillKind, docNo: string) => `${kind}:${docNo}`;

/** The bills among `docs` that an active journal carries (posted, not reversed), as `KIND:number`. */
export async function journalledBills(sb: Db, companyId: number, docs: Array<{ kind: BillKind; docNo: string }>): Promise<{ ok: true; has: Set<string> } | Fail> {
  const has = new Set<string>();
  for (const kind of ['PI', 'API'] as const) {
    const numbers = [...new Set(docs.filter((d) => d.kind === kind && d.docNo).map((d) => d.docNo))];
    if (numbers.length === 0) continue;
    const { data, error } = await chunkIn<Row>(numbers, (batch, from, to) =>
      sb.from('journal_entries').select('id, source_doc_no').eq('company_id', companyId).eq('source_type', kind)
        .eq('posted', true).eq('reversed', false).in('source_doc_no', batch).order('id').range(from, to));
    if (error) return { ok: false, reason: `journal_entries: ${error.message}` };
    for (const j of data) if (j.source_doc_no) has.add(key(kind, String(j.source_doc_no)));
  }
  return { ok: true, has };
}

/** Marks each row of the AP invoices list (scm/routes/ap-invoices.ts `shape`) with `inLedger` and
    `notInLedgerReason`, in place. */
export async function flagBillsNotInLedger(sb: Db, companyId: number, rows: Row[]): Promise<{ ok: true } | { error: string }> {
  const got = await journalledBills(sb, companyId, rows.map((r) => ({ kind: r.kind as BillKind, docNo: String(r.invoiceNumber ?? '') })));
  if (!got.ok) return { error: got.reason };
  for (const r of rows) {
    Object.assign(r, billLedgerState(
      { status: r.status, totalSen: Number(r.totalSen ?? 0), migrated: r.migratedNoStock === true, opening: r.openingBalance === true },
      got.has.has(key(r.kind as BillKind, String(r.invoiceNumber ?? ''))),
    ));
  }
  return { ok: true };
}

/** For the Creditor ageing's foot: bills dated up to `asOf` with money still owing that no journal carries, so the
    ageing (which reads the ledger) cannot show them. Migrated paperwork is counted on its own line by the ageing
    (`outside`), not here. Amounts in MYR. */
export async function billsNotInLedger(sb: Db, companyId: number, asOf: string): Promise<{ ok: true; notInLedger: { count: number; sen: number } } | Fail> {
  const read = async (table: string, cols: string) => {
    const { data, error } = await paginateAll<Row>((f, t) =>
      sb.from(table).select(cols).eq('company_id', companyId).lte('invoice_date', asOf).order('id').range(f, t));
    return error ? { ok: false as const, reason: `${table}: ${error.message}` } : { ok: true as const, rows: (data ?? []) as Row[] };
  };
  const [pis, apis] = await Promise.all([
    read('purchase_invoices', 'id, invoice_number, invoice_date, total_sen, paid_sen, status, exchange_rate, migrated_no_stock, opening_balance'),
    read('ap_invoices', 'id, invoice_number, invoice_date, total_sen, paid_sen, status'),
  ]);
  if (!pis.ok) return pis;
  if (!apis.ok) return apis;
  const open = [
    ...pis.rows.map((r) => ({ kind: 'PI' as const, r })),
    ...apis.rows.map((r) => ({ kind: 'API' as const, r })),
  ].filter(({ r }) => Number(r.total_sen ?? 0) - Number(r.paid_sen ?? 0) > 0);
  const got = await journalledBills(sb, companyId, open.map(({ kind, r }) => ({ kind, docNo: String(r.invoice_number ?? '') })));
  if (!got.ok) return got;
  let count = 0;
  let sen = 0;
  for (const { kind, r } of open) {
    const state = billLedgerState(
      { status: r.status, totalSen: Number(r.total_sen ?? 0), migrated: r.migrated_no_stock === true, opening: r.opening_balance === true },
      got.has.has(key(kind, String(r.invoice_number ?? ''))),
    );
    if (state.notInLedgerReason !== 'no_journal') continue;
    count += 1;
    sen += toMyrSen(Number(r.total_sen ?? 0) - Number(r.paid_sen ?? 0), kind === 'PI' ? r.exchange_rate : 1);
  }
  return { ok: true, notInLedger: { count, sen } };
}
