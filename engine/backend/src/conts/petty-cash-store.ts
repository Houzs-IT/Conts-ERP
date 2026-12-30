// Conts only (not part of Houzs's code): reading petty cash for the finance and staff routes (design
// docs/superpowers/specs/2026-10-28-payment-requests-petty-cash-design.md §4.5). Every balance is worked out by
// petty-cash.ts from the float's events and receipts, so the screens and the top-up agree.
import { floatBalance, lowBalance, type FloatEvent, type ReceiptStatus } from './petty-cash';
import { mapBounded } from '../scm/lib/concurrency';
import { paginateAll } from '../scm/lib/paginate-all';
import { OFFICIAL_DOC_COLS, markedFormalInvoice, type OfficialDocRow } from './formal-invoice';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the routes it serves */
type Db = any;

export interface FloatRow {
  id: string; company_id: number; department_id: string; keeper_user_id: string; float_sen: number; warn_pct: number;
  active: boolean; topup_requested_at: string | null;
  /** The float's own cash-in-hand account in the chart (chew 29 Oct 2026); null books nothing. */
  account_code: string | null;
  /** Cash the keeper held when the float started on the ERP (chew 29 Oct 2026), and the day it was counted. */
  opening_sen?: number | null; opening_on?: string | null;
  /** Finance may issue a purchase order from this float's receipts (migration 0483; finance, 11 Dec 2026). */
  can_issue_po?: boolean | null;
}
export interface ReceiptRow extends OfficialDocRow {
  id: string; receipt_no: string; submitter_user_id: string; float_id: string | null; spend_date: string; amount_sen: number;
  vendor_name: string | null; note: string | null; status: ReceiptStatus; reject_reason: string | null; checked_at: string | null;
  checked_by: string | null; topup_pv_id: string | null; payback_pv_id: string | null; replaces_id: string | null; source: string;
  created_at: string;
  /** The bank given on a Direct Claim to Me (migration 0314); null on every other receipt. */
  payee_bank_name?: string | null; payee_account_no?: string | null; payee_account_name?: string | null;
  reno_reviewed_by?: string | null; reno_reviewed_at?: string | null;
  /** The supplier and the PO a Claim to Me names, as a Direct pay request does (migration 0424; chew, 2 Dec 2026). */
  supplier_id?: string | null; purchase_order_id?: string | null;
}
export interface ReceiptLineRow {
  id: string; receipt_id: string; department: string; unit_id: string | null; maintenance_issue_id: string | null; sub_department_id?: string | null;
  project_id: number | null; account_code: string | null; amount_sen: number; description: string | null; sort: number;
  /** The PO the line paid for, on a claim that pays several (migration 0491); else the claim names it. */
  purchase_order_id?: string | null;
  /** The production order the line paid for (migration 0585). */
  production_order_id?: string | null;
}

export const RECEIPT_COLS = `id, receipt_no, submitter_user_id, float_id, spend_date, amount_sen, vendor_name, note, status, reject_reason, checked_at, checked_by, topup_pv_id, payback_pv_id, replaces_id, source, created_at, payee_bank_name, payee_account_no, payee_account_name, supplier_id, purchase_order_id, ${OFFICIAL_DOC_COLS}`;

export async function floatsOf(sb: Db, companyId: number, opts: { activeOnly?: boolean } = {}): Promise<FloatRow[]> {
  let q = sb.from('petty_cash_floats').select('*').eq('company_id', companyId);
  if (opts.activeOnly) q = q.eq('active', true);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as FloatRow[];
}

export async function floatBalances(sb: Db, floats: FloatRow[]): Promise<Map<string, { balanceSen: number; low: boolean; lastTopUpOn: string | null }>> {
  const out = new Map<string, { balanceSen: number; low: boolean; lastTopUpOn: string | null }>();
  if (floats.length === 0) return out;
  const ids = floats.map(f => f.id);
  /* Paged: a float's history passes PostgREST's 1,000-row page within months, and a short read would be a wrong balance. */
  const [{ data: ev, error: e1 }, { data: rc, error: e2 }] = await Promise.all([
    paginateAll((f, t) => sb.from('petty_cash_events').select('id, float_id, kind, amount_sen, event_date').in('float_id', ids).order('id').range(f, t)),
    paginateAll((f, t) => sb.from('staff_receipts').select('id, float_id, amount_sen, status').in('float_id', ids).order('id').range(f, t)),
  ]);
  if (e1 || e2) throw new Error(String(((e1 ?? e2) as { message?: string }).message ?? 'read failed'));
  for (const f of floats) {
    const events = ((ev ?? []) as Array<{ float_id: string; kind: FloatEvent['kind']; amount_sen: number; event_date: string }>).filter(e => e.float_id === f.id);
    const receipts = ((rc ?? []) as Array<{ float_id: string; amount_sen: number; status: ReceiptStatus }>).filter(r => r.float_id === f.id);
    const balanceSen = floatBalance(events.map(e => ({ kind: e.kind, amountSen: Number(e.amount_sen) })), receipts.map(r => ({ amountSen: Number(r.amount_sen), status: r.status })), Number(f.opening_sen ?? 0));
    const paidIn = events.filter(e => e.kind === 'PAID_IN').map(e => e.event_date).sort();
    out.set(f.id, { balanceSen, low: lowBalance(Number(f.float_sen), balanceSen, Number(f.warn_pct)), lastTopUpOn: paidIn.at(-1) ?? null });
  }
  return out;
}

export async function linesOf(sb: Db, receiptIds: string[]): Promise<Map<string, ReceiptLineRow[]>> {
  const out = new Map<string, ReceiptLineRow[]>();
  if (receiptIds.length === 0) return out;
  for (const l of await inChunks<ReceiptLineRow>(receiptIds, (ids, f, t) => sb.from('staff_receipt_lines').select('*').in('receipt_id', ids).order('id').range(f, t))) out.set(l.receipt_id, [...(out.get(l.receipt_id) ?? []), l]);
  for (const ls of out.values()) ls.sort((a, b) => a.sort - b.sort);
  return out;
}

/** A receipt's file; official_doc marks one sent later as the formal invoice (0499). */
export type ReceiptFileRow = { id: string; file_name: string; mime: string; official_doc?: boolean | null };
export async function filesOf(sb: Db, receiptIds: string[]): Promise<Map<string, ReceiptFileRow[]>> {
  const out = new Map<string, ReceiptFileRow[]>();
  if (receiptIds.length === 0) return out;
  for (const f of await inChunks<ReceiptFileRow & { receipt_id: string }>(receiptIds, (ids, fr, t) => sb.from('staff_receipt_files').select('id, receipt_id, file_name, mime, official_doc').in('receipt_id', ids).order('id').range(fr, t))) out.set(f.receipt_id, [...(out.get(f.receipt_id) ?? []), f]);
  return out;
}

/** Names of staff and departments (public views of Property OS). A failed read gives no names, never an error. */
export async function staffNames(sb: Db): Promise<Map<string, string>> {
  const { data } = await sb.schema('public').from('conts_staff').select('id, full_name');
  return new Map(((data ?? []) as Array<{ id: string; full_name: string }>).map(s => [String(s.id), s.full_name]));
}
export async function departmentNames(sb: Db): Promise<Map<string, string>> {
  const { data } = await sb.schema('public').from('conts_departments').select('id, name');
  return new Map(((data ?? []) as Array<{ id: string; name: string }>).map(d => [String(d.id), d.name]));
}

/** A claim's split saved half done (migration 0573; finance, 29 Dec 2026): finance's lines, as its Split shows them. */
export type SplitDraft = { lines: unknown[]; changeTotal: boolean; savedBy: string | null; savedAt: string };
/** The drafts of these claims. Before migration 0573 runs the table is missing: none, so the list still opens. */
export async function splitDraftsOf(sb: Db, receiptIds: string[]): Promise<Map<string, SplitDraft>> {
  const out = new Map<string, SplitDraft>();
  for (let i = 0; i < receiptIds.length; i += 200) {
    const { data, error } = await sb.from('staff_receipt_split_drafts').select('receipt_id, lines, change_total, saved_by, saved_at').in('receipt_id', receiptIds.slice(i, i + 200));
    if (error) { console.warn('[petty-cash] split drafts not read:', error.message); return out; }
    for (const d of (data ?? []) as Array<{ receipt_id: string; lines: unknown[]; change_total: boolean; saved_by: string | null; saved_at: string }>) {
      out.set(String(d.receipt_id), { lines: d.lines, changeTotal: d.change_total === true, savedBy: d.saved_by, savedAt: String(d.saved_at) });
    }
  }
  return out;
}

/** The numbers of the orders a claim names, in a few words; null when it names none. */
function numbersOf(ids: Array<string | null | undefined>, numbers: Map<string, string>): string | null {
  const named = [...new Set(ids)].flatMap(id => (id ? numbers.get(id) ?? [] : [])).sort();
  return (named.length > 3 ? `${named.slice(0, 2).join(', ')} and ${named.length - 2} more` : named.join(', ')) || null;
}

/** A receipt as the screens show it. */
export function receiptView(r: ReceiptRow, lines: ReceiptLineRow[], files: ReceiptFileRow[], names: Map<string, string>,
  poNumbers: Map<string, string> = new Map()) {
  const pos = numbersOf([r.purchase_order_id, ...lines.map(l => l.purchase_order_id)], poNumbers);
  return {
    id: r.id, receiptNo: r.receipt_no, submitterUserId: r.submitter_user_id, submitterName: names.get(r.submitter_user_id) ?? '',
    floatId: r.float_id, spendDate: String(r.spend_date).slice(0, 10), amountSen: Number(r.amount_sen), vendorName: r.vendor_name,
    note: r.note, status: r.status, rejectReason: r.reject_reason, checkedAt: r.checked_at, checkedBy: r.checked_by,
    topUpPvId: r.topup_pv_id, paybackPvId: r.payback_pv_id, replacesId: r.replaces_id, source: r.source, renoReviewedBy: r.reno_reviewed_by ?? null, renoReviewedAt: r.reno_reviewed_at ?? null,
    bank: r.payee_bank_name ? { bankName: r.payee_bank_name, accountNo: r.payee_account_no ?? '', accountName: r.payee_account_name ?? '' } : null,
    supplierId: r.supplier_id ?? null, purchaseOrderId: r.purchase_order_id ?? null,
    poNumber: pos, productionNumber: numbersOf(lines.map(l => l.production_order_id), poNumbers),
    lines: lines.map(l => ({ id: l.id, department: l.department, unitId: l.unit_id, maintenanceIssueId: l.maintenance_issue_id,
      projectId: l.project_id, accountCode: l.account_code, amountSen: Number(l.amount_sen), description: l.description, subDepartmentId: l.sub_department_id ?? null })),
    files: files.map(f => ({ id: f.id, fileName: f.file_name, mime: f.mime, officialDoc: f.official_doc === true })),
    /* A formal invoice finance marked as owed, the person sent, or finance accepted (chew, 18 Dec 2026; formal-invoice.ts). */
    formalInvoice: markedFormalInvoice(r),
  };
}

/** The month a receipt list is filtered to: YYYY-MM, or all when absent or malformed. */
export function monthRange(month: string | undefined): { from: string; to: string } | null {
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: `${month}-01`, to: `${next}-01` };
}

/** The number of each PO some claims or requests name, by its id: finance sees which PO each is for (chew, 2 Dec 2026). */
export async function poNumbersOf(sb: Db, poIds: Array<string | null | undefined>, table: 'purchase_orders' | 'production_orders' = 'purchase_orders'): Promise<Map<string, string>> {
  const ids = [...new Set(poIds.filter((x): x is string => !!x))];
  const rows = await inChunks<{ id: string; po_number: string }>(ids, (part, f, t) => sb.from(table).select('id, po_number').in('id', part).order('id').range(f, t));
  return new Map(rows.map(p => [String(p.id), String(p.po_number)]));
}

/** Claims' lines, and the numbers of the POs and production orders the claims name, themselves or on a line. */
export async function linesAndPos(sb: Db, receipts: ReceiptRow[]): Promise<{ lines: Map<string, ReceiptLineRow[]>; pos: Map<string, string> }> {
  const lines = await linesOf(sb, receipts.map(r => r.id));
  const all = [...lines.values()].flat();
  const [pos, production] = await Promise.all([
    poNumbersOf(sb, [...receipts, ...all].map(x => x.purchase_order_id)),
    poNumbersOf(sb, all.map(l => l.production_order_id), 'production_orders'),
  ]);
  return { lines, pos: new Map([...pos, ...production]) };
}

/** Every row for a long list of ids: the ids in chunks (a URL has a length limit), each chunk paged past 1,000 rows. */
export async function inChunks<T>(ids: string[], query: (ids: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / 150) }, (_, i) => ids.slice(i * 150, (i + 1) * 150));
  const read = await mapBounded(parts, 4, async part => {
    const r = await paginateAll<T>((f, t) => query(part, f, t) as PromiseLike<{ data: T[] | null; error: any }>);
    if (r.error) throw new Error(String((r.error as { message?: string }).message ?? r.error));
    return (r.data ?? []) as T[];
  });
  return read.flat();
}

/** Every row a query returns, paged past PostgREST's 1,000-row cap. */
export async function allRows<T>(query: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const r = await paginateAll<T>((f, t) => query(f, t) as PromiseLike<{ data: T[] | null; error: any }>);
  if (r.error) throw new Error(String((r.error as { message?: string }).message ?? r.error));
  return (r.data ?? []) as T[];
}
