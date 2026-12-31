// ----------------------------------------------------------------------------
// AP Invoices — the non-stock supplier bill (AutoCount's A/P Invoice).
//
// The owner's design (2026-09-06, AutoCount in hand): 可以不可以像 autocount
// 这样 purchase invoice 一边,然后再多一个 AP invoice,这样我就可以把 other
// creditor 的 invoice 放过去,也不会影响 operation 那边的 purchase invoice —
// and, confirmed line by line: 我想要两个都看到, 现有的 purchase invoice remain.
//
//   · the Finance list shows BOTH kinds — the operational purchase invoices as
//     a read-only MIRROR (raised on the Procurement side, untouched here) and
//     the AP invoices raised HERE — one table, a `kind` column;
//   · an AP invoice is Draft → Post → (paid down by AP Payments) → Paid, or
//     Cancelled; posting books Dr each line's OWN account / Cr the supplier's
//     AP control — 400 or 405 by the supplier's code, the same split the PI
//     and the PV use (source API; cancel = the engine's contra);
//   · it is paid by the SAME AP Payment that pays purchase invoices: an
//     allocation names a PI or an AP invoice, and the paid_sen clamp has an
//     identical twin (lib/ap-invoice-settlement.ts).
//
// MYR only in this first cut — an other creditor's rent or service bill —
// foreign bills stay on the purchase-invoice side, which carries the rate
// machinery. Permission keys are the PV family's on purpose: the same people
// raise, post and cancel money documents.
// Numbering: {co}API-YYMM-NNN — a NEW series (flagged to the owner; his prefix).
//
// Evidence and memory (owner 2026-09-06: 做,附件也一起做,bundle 也带上): the
// bill's files live beside it (/:id/files — routes/ap-invoice-files.ts, the
// PV's own factory) and ride the AP Payment's print bundle; a save teaches
// vendor memory (mig 0341) the supplier → first-line account, so the OCR
// (POST /payment-vouchers/extract, shared) pre-fills the next same-vendor
// bill here as it does on a voucher.
// ----------------------------------------------------------------------------

import { openTrail, trailOf } from '../../conts/books-history';
import { checkProjectsFit, resolveLinesSub } from '../../conts/sub-departments';
import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { deferScmAfterCommit, runScmPgCommand } from '../lib/pg-supabase-transaction';
import { ledgerEditSide } from '../../acc/ledger-settings';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { activeCompanyId, companyDocPrefix, requireActiveCompanyId, scopeToCompany } from '../lib/companyScope';
import { docMonthTag, mintMonthlyDocNo } from '../lib/doc-no';
import { fieldChange } from '../lib/entity-audit';
import { dateOrNull } from '../lib/date-coerce';
import { todayMyt } from '../lib/my-time';
import { escapeForOr } from '../lib/postgrest-search';
import { inArm } from '../lib/so-ref-search';
import { pageWithTruncation } from '../lib/outstanding-po-lines';
import { postJournal, reverseJournal } from '../../acc/engine';
import { apInvoiceLines, DEFAULT_DEPARTMENT, isDepartment, resolveRoles, type Department, type RuleLine } from '../../acc/rules';
import { requireLeafAccount } from './accounting-chart';
import { learnVendorMemory } from './payment-vouchers';
import {
  uploadApInvoiceFileHandler, listApInvoiceFilesHandler, streamApInvoiceFileHandler, deleteApInvoiceFileHandler, reorderApInvoiceFilesHandler,
} from './ap-invoice-files';
import { supabaseAuth } from '../middleware/auth';
import { fmtSen } from '../shared/format';
import { duplicateBillRefusal, findDuplicateSupplierBill } from '../lib/duplicate-supplier-bill';
import { listDuplicateSupplierBillsHandler } from './ap-duplicate-bills';
import { addableRequest, afterBillSavedBestEffort, billableRequest, linkBillToRequest, releaseRequestsOfBillBestEffort } from '../../conts/request-ap-invoice';
import { copyPapers, toBill } from '../../conts/copy-papers';
import { requestOfParts } from '../../conts/request-bills';
import { formalInvoiceBookedBestEffort } from '../../conts/formal-invoice';
import { billOfEntry, isChangeEntry } from '../../conts/ap-invoice-change';
import { formalInvoicePapersHandler } from '../../conts/formal-invoice-files';
import { flagBillsNotInLedger } from '../../conts/bills-not-in-ledger';
import { ownUseOf } from '../../conts/own-use';
import { paidFrom } from '../../conts/unit-money';

const isUniqueClash = (e: { code?: string; message?: string } | null | undefined) => !!e && (e.code === '23505' || /duplicate key/i.test(String(e.message ?? '')));

type Row = Record<string, any>;

const NO_PERM = (what: string) => ({ error: `You don't have permission to ${what}.` });

export const HEADER = 'id, company_id, invoice_number, supplier_id, supplier_invoice_ref, invoice_date, due_date, currency, exchange_rate, total_sen, paid_sen, status, notes, created_at, created_by, posted_at, posted_by, cancelled_at, cancelled_by, payment_request_id, provisional, owner_month, owner_kind';
export const LINE = 'id, line_no, description, debit_account_code, amount_sen, department, project_id, sub_department_id, unit_id, source_request_line_id, item_group';

/* Conts: each line's department (finance phase 1, spec 3.5); none is Supply chain. The unit, and the payment request line
   it came from (chew, 15 Nov 2026: a request becomes an AP invoice; spec 2026-11-15-request-to-ap-invoice-design.md). */
type CleanLine = { description: string | null; code: string; amountSen: number; department: Department; projectId: number | null; subDepartmentId: string | null; unitId: string | null; sourceRequestLineId: string | null; itemGroup: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Lines a bill takes: 50, or as many as a utility payment request holds when the bill is made from a request (one line
    per unit's bill, up to 500). */
const MAX_LINES = 50;
const MAX_REQUEST_LINES = 500;

/** 1–50 lines (500 on a bill made from a payment request), each with a leaf account and a positive integer sen. */
export function buildLines(raw: unknown, maxLines = MAX_LINES): { lines: CleanLine[]; total: number } | { error: string; message: string } {
  const arr = Array.isArray(raw) ? raw : [];
  if (arr.length === 0 || arr.length > maxLines) return { error: 'lines_required', message: `An AP invoice takes 1 to ${maxLines} entries.` };
  const lines: CleanLine[] = [];
  for (const [lineIndex, line] of arr.entries()) {
    const lineLabel = `Line ${lineIndex + 1}`;
    const code = String(line?.debitAccountCode ?? '').trim();
    const amount = Number(line?.amountSen);
    if (!code) return { error: 'bad_line', message: `${lineLabel}: choose an account.` };
    if (!Number.isInteger(amount) || amount <= 0) {
      return { error: 'bad_line', message: `${lineLabel}: enter an amount above 0.` };
    }
    if (line?.department != null && !isDepartment(line.department)) {
      return { error: 'bad_line', message: `${lineLabel}: choose a department: Rental, Renovation or Shared.` };
    }
    /* The project a cost belongs to (a renovation subcontractor's bill): blank = none. */
    const project = line?.projectId == null || line.projectId === '' ? null : Number(line.projectId);
    if (project != null && !Number.isSafeInteger(project)) return { error: 'bad_line', message: `${lineLabel}: choose the project from the list.` };
    const unitId = line?.unitId == null || String(line.unitId).trim() === '' ? null : String(line.unitId).trim().slice(0, 80);
    /* The read gives source_request_line_id; a line sent back as read keeps its link too (review of #1768: the
       maintenance-issue link of a request line hangs off it). */
    const sourceRaw = line?.sourceRequestLineId ?? line?.source_request_line_id;
    const source = sourceRaw && UUID.test(String(sourceRaw)) ? String(sourceRaw).toLowerCase() : null;
    /* The stock group the line buys (chew, 18 Nov 2026), blank for none: a group code, as the item groups page names it. */
    const group = String(line?.itemGroup ?? '').trim().toUpperCase();
    if (group && !/^[A-Z0-9_]{1,40}$/.test(group)) return { error: 'bad_line', message: `${lineLabel}: choose the stock group from the list.` };
    lines.push({
      description: line?.description ? String(line.description).trim() : null, code, amountSen: amount,
      department: isDepartment(line?.department) ? line.department : DEFAULT_DEPARTMENT, projectId: project, subDepartmentId: null,
      unitId, sourceRequestLineId: source, itemGroup: group || null,
    });
  }
  return { lines, total: lines.reduce((s, l) => s + l.amountSen, 0) };
}

/** Each line's sub-department (SOP 1.1; chew 4 Nov 2026): a named one sets the line's department. `saved`: each
    line's own (by position), kept even after it was retired. Null = all good; else the refusal. */
async function subRefusal(c: any, companyId: number, lines: CleanLine[], raw: unknown, saved: ReadonlyArray<string | null> = []): Promise<Response | null> {
  const r = await resolveLinesSub(c.get('supabase'), companyId, Array.isArray(raw) ? raw : [], saved);
  if (!r.ok) return c.json({ error: r.error, message: r.message }, r.status);
  r.lines.forEach((s, i) => { if (s && lines[i]) { lines[i]!.department = s.department; lines[i]!.subDepartmentId = s.subDepartmentId; } });
  /* And each named project fits its line's sub-department (SOP 1.1): side and brand. */
  const fit = await checkProjectsFit(c.get('supabase'), companyId, r.list, lines);
  if (fit) return c.json({ error: 'project_mismatch', message: fit }, 400);
  return null;
}

/** Conts: money for a unit is taken from the account its contract gives (conts/unit-money.ts), a bill's as a voucher's. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Hono context, untyped as every handler in this file
async function keepBill(c: any, day: string, lines: CleanLine[]): Promise<void> {
  const from = await paidFrom(c.get('supabase'), day, lines.map((l) => ({ account: l.code, words: l.description, unitId: l.unitId })));
  lines.forEach((l, i) => { l.code = from[i]!; });
}

/** Conts: lines a revised quotation or invoice adds to a bill (conts/request-revision-finance.ts), checked as a bill's own:
    a leaf account, a project of this company that fits the team, and the account the unit's contract gives (set on the
    line). Null = all good; else the refusal. */
export async function checkAddedLines(c: Context, companyId: number, day: string, added: Array<{ description: string | null; debit_account_code: string; amount_sen: number; department: string | null; project_id: number | null; sub_department_id: string | null; unit_id: string | null }>): Promise<Response | null> {
  if (added.length === 0) return null;
  const lines: CleanLine[] = added.map((l) => ({ description: l.description, code: l.debit_account_code, amountSen: l.amount_sen, department: isDepartment(l.department) ? l.department : DEFAULT_DEPARTMENT,
    projectId: l.project_id, subDepartmentId: l.sub_department_id, unitId: l.unit_id, sourceRequestLineId: null, itemGroup: null }));
  const bad = await subRefusal(c, companyId, lines, added.map((l) => ({ subDepartmentId: l.sub_department_id })), added.map((l) => l.sub_department_id)) ?? await projectRefusal(c, companyId, lines);
  if (bad) return bad;
  await keepBill(c, day, lines);
  for (const code of [...new Set(lines.map((l) => l.code))]) {
    const leafErr = await requireLeafAccount(c, companyId, code);
    if (leafErr) return leafErr;
  }
  added.forEach((l, i) => { l.debit_account_code = lines[i]!.code; l.department = lines[i]!.department; l.sub_department_id = lines[i]!.subDepartmentId; });
  return null;
}

/** Every project the lines name must be one of the company's (public.projects): a cost must never sit on a project
    that does not exist. Null = all good; else the refusal. */
async function projectRefusal(c: any, companyId: number, lines: CleanLine[]): Promise<Response | null> {
  const ids = [...new Set(lines.map((l) => l.projectId).filter((p): p is number => p != null))];
  if (ids.length === 0) return null;
  const { data, error } = await c.get('supabase').schema('public').from('projects').select('id').eq('company_id', companyId).in('id', ids);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const found = new Set(((data ?? []) as Array<{ id: number }>).map((p) => Number(p.id)));
  const strangerAt = lines.findIndex((l) => l.projectId != null && !found.has(l.projectId));
  return strangerAt < 0 ? null : c.json({ error: 'bad_line', message: `Line ${strangerAt + 1}: that project is not one of this company's. Pick the project again.` }, 400);
}

export async function loadInvoice(c: any, id: string): Promise<{ inv: Row } | { resp: Response }> {
  const sb = c.get('supabase');
  const { data, error } = await scopeToCompany(sb.from('ap_invoices').select(HEADER).eq('id', id), c).maybeSingle();
  if (error) return { resp: c.json({ error: 'load_failed', reason: error.message }, 500) };
  if (!data) return { resp: c.json({ error: 'not_found', message: 'That AP invoice is not in the company you are working in.' }, 404) };
  return { inv: data as Row };
}

/** Conts: what a month's Make final owes owners is kept as the Unit report has it (conts/owner-invoices.ts), so it is not
    changed, posted or cancelled here; paying it is a voucher's work as for any bill. Null = an ordinary bill. */
const followsUnitReport = (c: { json: (body: object, status: 409) => Response }, inv: Row): Response | null => (inv.owner_month == null ? null : c.json({
  error: 'follows_unit_report', message: `${inv.invoice_number} follows the Unit report of ${inv.owner_month}. Correct the owner's statement there and make it final again: this bill changes with it.`,
}, 409));

export async function loadSupplier(c: any, supplierId: string): Promise<{ supplier: { id: string; code: string | null; name: string | null } } | { resp: Response }> {
  const sb = c.get('supabase');
  const { data, error } = await scopeToCompany(sb.from('suppliers').select('id, code, name, control_account').eq('id', supplierId), c).maybeSingle();
  if (error) return { resp: c.json({ error: 'load_failed', reason: error.message }, 500) };
  if (!data) return { resp: c.json({ error: 'supplier_unknown', message: 'That supplier is not in the company you are working in.' }, 400) };
  return { supplier: data as { id: string; code: string | null; name: string | null } };
}

/** Conts: the changes booked beside a bill's own entry by its revised documents (conts/ap-invoice-change.ts), still standing. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the PostgREST client, untyped as every read in this file
async function standingChanges(sb: any, companyId: number, invoiceNumber: string): Promise<string[] | { error: string }> {
  const { data, error } = await sb.from('journal_entries').select('source_doc_no, reversed').eq('company_id', companyId).eq('source_type', 'API').like('source_doc_no', `${invoiceNumber}-C%`);
  if (error) return { error: error.message };
  return ((data ?? []) as Array<{ source_doc_no: string; reversed: boolean | null }>).filter((d) => !d.reversed).map((d) => d.source_doc_no).filter((d) => isChangeEntry(d) && billOfEntry(d) === invoiceNumber);
}
/** Whether the lines saved again are the ones booked: nothing for the ledger to do. */
const sameLines = (was: readonly BillLine[], is: readonly CleanLine[]): boolean => was.length === is.length && was.every((w, i) => {
  const l = is[i]!;
  return w.debit_account_code === l.code && Number(w.amount_sen) === l.amountSen && (w.description ?? null) === l.description && (w.department ?? DEFAULT_DEPARTMENT) === l.department
    && (w.project_id ?? null) === l.projectId && (w.unit_id ?? null) === l.unitId && (w.sub_department_id ?? null) === l.subDepartmentId;
});

/** A saved bill's lines, as its entry is made from them. */
type BillLine = { description: string | null; debit_account_code: string; amount_sen: number; department?: string | null; project_id?: number | null; unit_id?: string | null; sub_department_id?: string | null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the PostgREST client, untyped as every read in this file
async function billEntry(sb: any, companyId: number, invoiceNumber: string, supplier: { code: string | null; name: string | null }, lines: readonly BillLine[]): Promise<RuleLine[]> {
  const [roles, own] = await Promise.all([resolveRoles(sb, companyId), ownUseOf(sb, companyId, lines.map((l) => l.unit_id))]);
  return apInvoiceLines(roles, { invoice_number: invoiceNumber }, supplier, lines.map((l) => ({
    accountCode: l.debit_account_code, myrSen: Number(l.amount_sen), description: l.description, department: isDepartment(l.department) ? l.department : DEFAULT_DEPARTMENT,
    projectId: l.project_id ?? null, unitId: l.unit_id ?? null, subDepartmentId: l.sub_department_id ?? null,
  })), own);
}

/* ── GET / — both kinds, one list ─────────────────────────────────────────── */
export const listApInvoicesHandler = async (c: any): Promise<Response> => {
  /* Reads ride the finance area guard (GET → 'view'), as the receipts and
     other-debtors lists do; the PV key family gates the WRITES below. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const kind = String(c.req.query('kind') ?? 'ALL').toUpperCase();

  const pageRaw = c.req.query('page');
  if (pageRaw !== undefined && pageRaw !== '') return listApInvoicesPaged(c, sb, co.companyId, kind, pageRaw);

  const rows: Row[] = [];
  if (kind === 'ALL' || kind === 'API') {
    const { data, error } = await scopeToCompany(
      sb.from('ap_invoices').select(`${HEADER}, supplier:suppliers(id, code, name)`), c,
    ).order('invoice_date', { ascending: false }).limit(500);
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    for (const r of (data ?? []) as Row[]) rows.push(shape('API', r));
  }
  if (kind === 'ALL' || kind === 'PI') {
    /* The operational invoices, read-only here: the Procurement page raises
       and edits them; this list only SHOWS them beside the AP invoices so
       the Finance side sees a supplier's whole debt. */
    const { data, error } = await scopeToCompany(
      sb.from('purchase_invoices')
        .select(PI_LIST_SELECT)
        .in('status', ['POSTED', 'PARTIALLY_PAID', 'PAID', 'ON_HOLD']), c,
    ).order('invoice_date', { ascending: false }).limit(500);
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    for (const r of (data ?? []) as Row[]) rows.push(shape('PI', r));
  }
  rows.sort(compareApListRows);
  const tagged = await withTags(sb, co.companyId, rows);
  if ('error' in tagged) return c.json({ error: 'load_failed', reason: tagged.error }, 500);
  const flagged = await flagBillsNotInLedger(sb, co.companyId, rows);
  if ('error' in flagged) return c.json({ error: 'load_failed', reason: flagged.error }, 500);
  return c.json({ rows });
};

/** Each AP invoice's projects and units, from its lines (finance, 10 Dec 2026: a Project / unit column on the list):
    a project by name, a unit as building and unit, as the ledger names them. A purchase invoice has none. Fills
    `projects` and `units` on the rows given, in place. */
async function withTags(sb: ApSupabase, companyId: number, rows: Row[]): Promise<{ ok: true } | { error: string }> {
  for (const r of rows) { r.projects = []; r.units = []; }
  const api = rows.filter((r) => r.kind === 'API');
  if (api.length === 0) return { ok: true };
  const lines: Array<{ invoice_id: string; project_id: number | null; unit_id: string | null }> = [];
  for (let i = 0; i < api.length; i += 100) {
    const { data, error } = await sb.from('ap_invoice_lines').select('invoice_id, project_id, unit_id, line_no').eq('company_id', companyId)
      .in('invoice_id', api.slice(i, i + 100).map((r) => String(r.id))).order('line_no');
    if (error) return { error: error.message };
    lines.push(...(data as typeof lines));
  }
  const names = await tagNames(sb, companyId, lines);
  if ('error' in names) return names;
  const { project, unit } = names;
  const byId = new Map(api.map((r) => [String(r.id), r]));
  for (const l of lines) {
    const r = byId.get(String(l.invoice_id));
    if (!r) continue;
    const pn = l.project_id != null ? project.get(Number(l.project_id)) : undefined;
    if (pn && !(r.projects as string[]).includes(pn)) (r.projects as string[]).push(pn);
    const un = l.unit_id ? unit.get(String(l.unit_id)) ?? 'Unit' : undefined;
    if (un && !(r.units as string[]).includes(un)) (r.units as string[]).push(un);
  }
  for (const r of api) if (r.ownerMonth) r.units = countOf(r.units as string[]);
  return { ok: true };
}

/** Conts: the bill to owners has every unit on it, so its header says how many. */
const countOf = (units: string[]): string[] => (units.length > 1 ? [`${units.length} units`] : units);

/** The names of the projects and units some AP invoice lines point at: a project by name, a unit as building and
    unit, as the ledger names them. Shared by the list's Project / unit column and the bill's own page. */
async function tagNames(sb: ApSupabase, companyId: number, lines: Array<{ project_id: number | null; unit_id: string | null }>):
  Promise<{ project: Map<number, string>; unit: Map<string, string> } | { error: string }> {
  const projectIds = [...new Set(lines.map((l) => l.project_id).filter((p): p is number => p != null).map(Number))];
  const unitIds = [...new Set(lines.map((l) => l.unit_id).filter((u): u is string => !!u).map(String))];
  const project = new Map<number, string>();
  const unit = new Map<string, string>();
  for (let i = 0; i < projectIds.length; i += 100) {
    const { data, error } = await sb.schema('public').from('projects').select('id, code, name').eq('company_id', companyId).in('id', projectIds.slice(i, i + 100));
    if (error) return { error: error.message };
    for (const p of data as Array<{ id: number; code: string | null; name: string | null }>) project.set(Number(p.id), String(p.name || p.code || `Project ${p.id}`));
  }
  for (let i = 0; i < unitIds.length; i += 100) {
    const { data, error } = await sb.schema('public').from('conts_units').select('id, building, unit_number, unit_code').in('id', unitIds.slice(i, i + 100));
    if (error) return { error: error.message };
    for (const u of data as Array<{ id: string; building: string | null; unit_number: string | null; unit_code: string | null }>) {
      unit.set(String(u.id), `${u.building ?? ''} ${u.unit_code || u.unit_number || ''}`.trim() || String(u.id));
    }
  }
  return { project, unit };
}

const compareApListRows = (a: Row, b: Row): number =>
  String(b.invoiceDate ?? '').localeCompare(String(a.invoiceDate ?? '')) || String(b.invoiceNumber).localeCompare(String(a.invoiceNumber));

const PI_LIST_STATUSES = ['POSTED', 'PARTIALLY_PAID', 'PAID', 'ON_HOLD'];
const PI_LIST_SELECT = 'id, invoice_number, supplier_invoice_ref, supplier_id, invoice_date, due_date, currency, total_sen, paid_sen, status, notes, migrated_no_stock, opening_balance, supplier:suppliers(id, code, name)';
const DEFAULT_AP_PAGE_SIZE = 50;
const MAX_AP_PAGE_SIZE = 100;
const MAX_SEARCH_SUPPLIER_IDS = 200;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

type ApCtx = Context<{ Bindings: Env; Variables: Variables }>;
type ApSupabase = ApCtx['var']['supabase'];
type ApFilterable = {
  eq(column: string, value: string): ApFilterable;
  in(column: string, values: string[]): ApFilterable;
  gte(column: string, value: string): ApFilterable;
  lte(column: string, value: string): ApFilterable;
  or(filters: string): ApFilterable;
};

/* dates / supplierIds: the Date and Supplier funnels' ticks, read over every bill, not the page on screen
   (finance, 15 Dec 2026: the filter could not reach a bill before 30/11). supplierIds is null when no name is ticked. */
type ApListFilters = { supplierId: string; statuses: string[]; from: string; to: string; searchArms: string[]; dates: string[]; supplierIds: string[] | null };

async function readApListFilters(c: ApCtx, sb: ApSupabase, companyId: number): Promise<ApListFilters | { error: string }> {
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const search = escapeForOr(String(c.req.query('q') ?? ''));
  const searchArms: string[] = [];
  if (search) {
    searchArms.push(`invoice_number.ilike.%${search}%`, `supplier_invoice_ref.ilike.%${search}%`, `notes.ilike.%${search}%`);
    const { data, error } = await sb.from('suppliers').select('id').eq('company_id', companyId)
      .or(`name.ilike.%${search}%,code.ilike.%${search}%`).limit(MAX_SEARCH_SUPPLIER_IDS);
    if (error) return { error: error.message };
    searchArms.push(...inArm('supplier_id', (data as Array<{ id: string }>).map((s) => String(s.id))));
  }
  const dates = String(c.req.query('dates') ?? '').split(',').map((d) => d.trim()).filter((d) => ISO_DAY.test(d));
  const names = [...new Set((c.req.queries('supplierName') ?? []).map((n: string) => n.trim()).filter((n: string) => n !== '' && n !== '—'))];
  let supplierIds: string[] | null = null;
  if (names.length > 0) {
    const { data, error } = await sb.from('suppliers').select('id').eq('company_id', companyId).in('name', names.slice(0, MAX_SEARCH_SUPPLIER_IDS));
    if (error) return { error: error.message };
    /* A name no supplier carries matches no bill, never every bill. */
    supplierIds = (data as Array<{ id: string }>).map((s) => String(s.id));
    if (supplierIds.length === 0) supplierIds = ['00000000-0000-0000-0000-000000000000'];
  }
  return {
    dates,
    supplierIds,
    supplierId: String(c.req.query('supplierId') ?? ''),
    statuses: String(c.req.query('status') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
    from: ISO_DAY.test(from) ? from : '',
    to: ISO_DAY.test(to) ? to : '',
    searchArms,
  };
}

function applyApListFilters<Q>(q: Q, f: ApListFilters, statuses: string[]): Q {
  let out = q as unknown as ApFilterable;
  if (f.supplierId) out = out.eq('supplier_id', f.supplierId);
  if (statuses.length > 0) out = out.in('status', statuses);
  if (f.from) out = out.gte('invoice_date', f.from);
  if (f.to) out = out.lte('invoice_date', f.to);
  if (f.dates.length > 0) out = out.in('invoice_date', f.dates);
  if (f.supplierIds) out = out.in('supplier_id', f.supplierIds);
  if (f.searchArms.length > 0) out = out.or(f.searchArms.join(','));
  return out as unknown as Q;
}

/* Opt-in paging: the PRESENCE of `page` switches it on; the legacy path above is untouched. Kind ALL reads each table's
   first (page+1)*pageSize rows in the shared order, merges them and slices the page (shortcut: deep pages re-read, fine at this size). */
async function listApInvoicesPaged(c: ApCtx, sb: ApSupabase, companyId: number, kind: string, pageRaw: string): Promise<Response> {
  const page = Math.max(0, Math.trunc(Number(pageRaw)) || 0);
  const sizeRaw = Number(c.req.query('pageSize'));
  const pageSize = Number.isFinite(sizeRaw) && sizeRaw > 0 ? Math.min(MAX_AP_PAGE_SIZE, Math.trunc(sizeRaw)) : DEFAULT_AP_PAGE_SIZE;
  const filters = await readApListFilters(c, sb, companyId);
  if ('error' in filters) return c.json({ error: 'load_failed', reason: filters.error }, 500);

  const piStatuses = filters.statuses.length > 0 ? filters.statuses.filter((s) => PI_LIST_STATUSES.includes(s)) : PI_LIST_STATUSES;
  const sources: Array<{ kind: 'API' | 'PI'; table: string; select: string; statuses: string[] }> = [];
  if (kind === 'ALL' || kind === 'API') sources.push({ kind: 'API', table: 'ap_invoices', select: `${HEADER}, supplier:suppliers(id, code, name)`, statuses: filters.statuses });
  if ((kind === 'ALL' || kind === 'PI') && piStatuses.length > 0) sources.push({ kind: 'PI', table: 'purchase_invoices', select: PI_LIST_SELECT, statuses: piStatuses });

  const reads = await Promise.all(sources.map(async (source) => {
    const q = applyApListFilters(scopeToCompany(sb.from(source.table).select(source.select, { count: 'exact' }), c), filters, source.statuses)
      .order('invoice_date', { ascending: false }).order('invoice_number', { ascending: false })
      .range(0, (page + 1) * pageSize - 1);
    const { data, error, count } = await q;
    return { source, data: (data ?? []) as Row[], error, count: count ?? 0 };
  }));
  const failed = reads.find((read) => read.error);
  if (failed?.error) return c.json({ error: 'load_failed', reason: failed.error.message }, 500);

  const merged = reads.flatMap((read) => read.data.map((r) => shape(read.source.kind, r))).sort(compareApListRows);
  const total = reads.reduce((sum, read) => sum + read.count, 0);
  const rows = merged.slice(page * pageSize, (page + 1) * pageSize);
  const tagged = await withTags(sb, companyId, rows);
  if ('error' in tagged) return c.json({ error: 'load_failed', reason: tagged.error }, 500);
  const flagged = await flagBillsNotInLedger(sb, companyId, rows);
  if ('error' in flagged) return c.json({ error: 'load_failed', reason: flagged.error }, 500);
  return c.json({ rows, total, page, pageSize });
}

/* GET /facets?<list params> -> { facets, truncated }: the Date, Supplier and Status funnels' options, counted over
   EVERY bill the list's other filters match, both kinds — not the 50 on screen (finance, 15 Dec 2026: the filter should
   see all the AP invoices). A column is counted without its own filter, as the grid does, so its unticked options stay.
   The keys are the grid's own (ApInvoices getValue): the ISO date, the supplier's name, the status. */
export const AP_FACET_COLS = ['date', 'supplier', 'status'] as const;
export type ApFacetCol = (typeof AP_FACET_COLS)[number];
type ApFacetRow = { invoice_date: string | null; status: string | null; supplier: { name: string | null } | Array<{ name: string | null }> | null };
export function countApFacet(rows: readonly ApFacetRow[], col: ApFacetCol): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const sup = Array.isArray(r.supplier) ? r.supplier[0] : r.supplier;
    const v = col === 'date' ? r.invoice_date : col === 'supplier' ? sup?.name : r.status;
    const k = v ? (col === 'date' ? String(v).slice(0, 10) : String(v)) : '—';
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()];
}
const withoutOwn = (f: ApListFilters, col: ApFacetCol): ApListFilters =>
  col === 'date' ? { ...f, dates: [], from: '', to: '' }
  : col === 'supplier' ? { ...f, supplierIds: null }
  : { ...f, statuses: [] };

export const apInvoiceFacetsHandler = async (c: ApCtx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const kind = String(c.req.query('kind') ?? 'ALL').toUpperCase();
  const filters = await readApListFilters(c, sb, co.companyId);
  if ('error' in filters) return c.json({ error: 'facets_failed', reason: filters.error }, 500);
  const select = 'id, supplier_id, invoice_date, status, supplier:suppliers(name)';
  const out: Record<string, Array<[string, number]>> = {};
  let truncated = false;
  for (const col of AP_FACET_COLS) {
    const f = withoutOwn(filters, col);
    const piStatuses = f.statuses.length > 0 ? f.statuses.filter((s) => PI_LIST_STATUSES.includes(s)) : PI_LIST_STATUSES;
    const sources: Array<{ table: string; statuses: string[] }> = [];
    if (kind === 'ALL' || kind === 'API') sources.push({ table: 'ap_invoices', statuses: f.statuses });
    if ((kind === 'ALL' || kind === 'PI') && piStatuses.length > 0) sources.push({ table: 'purchase_invoices', statuses: piStatuses });
    const rows: ApFacetRow[] = [];
    for (const source of sources) {
      const read = await pageWithTruncation<ApFacetRow>((from, to) =>
        applyApListFilters(scopeToCompany(sb.from(source.table).select(select), c), f, source.statuses)
          .order('id', { ascending: true }).range(from, to));
      if (read.error) return c.json({ error: 'facets_failed', reason: read.error.message }, 500);
      rows.push(...(read.data ?? []));
      truncated ||= read.truncated;
    }
    out[col] = countApFacet(rows, col);
  }
  return c.json({ facets: out, truncated });
};

function shape(kind: 'API' | 'PI', r: Row): Row {
  const sup = Array.isArray(r.supplier) ? r.supplier[0] : r.supplier;
  const total = Number(r.total_sen ?? 0);
  const paid = Number(r.paid_sen ?? 0);
  return {
    kind,
    id: r.id,
    invoiceNumber: r.invoice_number,
    supplierId: r.supplier_id ?? null,
    supplierCode: sup?.code ?? null,
    supplierName: sup?.name ?? null,
    supplierInvoiceRef: r.supplier_invoice_ref ?? null,
    /* The overall description (owner 2026-09-06: 我想要 overall description,
       到时可以显示在这界面) — the notes column, on both kinds. */
    description: r.notes ? String(r.notes) : null,
    invoiceDate: r.invoice_date ?? null,
    dueDate: r.due_date ?? null,
    currency: r.currency ?? 'MYR',
    totalSen: total,
    paidSen: paid,
    outstandingSen: Math.max(0, total - paid),
    status: String(r.status ?? ''),
    /* A quotation booked before its formal invoice (chew, 15 Nov 2026; SOP 3.8). */
    provisional: r.provisional === true,
    /* What a month's Make final owes owners, kept as the Unit report has it (Conts; conts/owner-invoices.ts). */
    ownerMonth: r.owner_month ?? null,
    /* Conts (conts/bills-not-in-ledger.ts): what decides whether a posted bill is in the ledger. */
    migratedNoStock: r.migrated_no_stock === true,
    openingBalance: r.opening_balance === true,
  };
}

/* ── GET /:id — an AP invoice with its lines ─────────────────────────────── */
export const apInvoiceDetailHandler = async (c: any): Promise<Response> => {
  const found = await loadInvoice(c, c.req.param('id'));
  if ('resp' in found) return found.resp;
  const sb = c.get('supabase');
  const [lines, sup] = await Promise.all([
    scopeToCompany(sb.from('ap_invoice_lines').select(LINE).eq('invoice_id', found.inv.id), c).order('line_no'),
    scopeToCompany(sb.from('suppliers').select('id, code, name, control_account').eq('id', found.inv.supplier_id), c).maybeSingle(),
  ]);
  if (lines.error) return c.json({ error: 'load_failed', reason: lines.error.message }, 500);
  if (sup.error) return c.json({ error: 'load_failed', reason: sup.error.message }, 500);
  /* The payment requests paid through it: the one it was made from, and a deposit's balance (chew, 15 Nov 2026). */
  let { data: reqs } = await sb.from('payment_requests').select('id, request_no, type, status, amount_sen, parent_request_id')
    .eq('company_id', found.inv.company_id).eq('ap_invoice_id', found.inv.id);
  /* The other half of a request split into two bills (finance, 24 Dec 2026): the request's ap_invoice_id is on one of them. */
  if ((reqs ?? []).length === 0 && found.inv.status !== 'CANCELLED') {
    const partOf = (await requestOfParts(sb, [String(found.inv.id)]).catch(() => new Map<string, string>())).get(String(found.inv.id));
    if (partOf) {
      const { data: split } = await sb.from('payment_requests').select('id, request_no, type, status, amount_sen, parent_request_id')
        .eq('company_id', found.inv.company_id).eq('id', partOf);
      reqs = split;
    }
  }
  const requests = ((reqs ?? []) as Row[]).map((r) => ({ id: r.id, requestNo: r.request_no, type: r.type, status: r.status, amountSen: Number(r.amount_sen), balance: !!r.parent_request_id }));
  /* What the bill is for (finance, 15 Dec 2026): each line's project and unit by name, and the bill's own list of
     them for its header, as the list's Project / unit column shows them. */
  const lineRows = (lines.data ?? []) as Row[];
  const names = await tagNames(sb, Number(found.inv.company_id), lineRows as Array<{ project_id: number | null; unit_id: string | null }>);
  if ('error' in names) return c.json({ error: 'load_failed', reason: names.error }, 500);
  const projects: string[] = [];
  const units: string[] = [];
  const named = lineRows.map((l) => {
    const projectName = l.project_id != null ? names.project.get(Number(l.project_id)) ?? null : null;
    const unitLabel = l.unit_id ? names.unit.get(String(l.unit_id)) ?? 'Unit' : null;
    if (projectName && !projects.includes(projectName)) projects.push(projectName);
    if (unitLabel && !units.includes(unitLabel)) units.push(unitLabel);
    return { ...l, project_name: projectName, unit_label: unitLabel };
  });
  const payments = await vouchersPaying(c, sb, String(found.inv.id));
  if ('error' in payments) return c.json({ error: 'load_failed', reason: payments.error }, 500);
  return c.json({ invoice: found.inv, lines: named, supplier: sup.data ?? null, requests, projects, units: found.inv.owner_month ? countOf(units) : units, payments: payments.rows });
};

export type ApInvoicePayment = { id: string; pvNumber: string; voucherDate: string | null; status: string; amountSen: number; voucherTotalSen: number };

/** The payment vouchers that pay this bill (finance, 21 Dec 2026: see the AP payment from the bill and open it), newest
    first, with what each put on this bill. A cancelled voucher paid nothing, so it is left out, as on the duplicate
    bills check. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client and Hono context are untyped everywhere they are passed
export async function vouchersPaying(c: any, sb: any, invoiceId: string): Promise<{ rows: ApInvoicePayment[] } | { error: string }> {
  const allocs = await scopeToCompany(sb.from('pv_allocations').select('pv_id, amount_sen'), c).eq('ap_invoice_id', invoiceId);
  if (allocs.error) return { error: allocs.error.message };
  const appliedByPv = new Map<string, number>();
  for (const a of (allocs.data ?? []) as Row[]) appliedByPv.set(String(a.pv_id), (appliedByPv.get(String(a.pv_id)) ?? 0) + Number(a.amount_sen ?? 0));
  if (appliedByPv.size === 0) return { rows: [] };
  const pvs = await scopeToCompany(sb.from('payment_vouchers').select('id, pv_number, voucher_date, status, total_sen'), c).in('id', [...appliedByPv.keys()]);
  if (pvs.error) return { error: pvs.error.message };
  const rows = ((pvs.data ?? []) as Row[])
    .filter((p) => String(p.status).toUpperCase() !== 'CANCELLED')
    .map((p) => ({ id: String(p.id), pvNumber: String(p.pv_number ?? ''), voucherDate: p.voucher_date ?? null, status: String(p.status),
      amountSen: appliedByPv.get(String(p.id)) ?? 0, voucherTotalSen: Number(p.total_sen ?? 0) }))
    .sort((a, b) => String(b.voucherDate ?? '').localeCompare(String(a.voucherDate ?? '')) || b.pvNumber.localeCompare(a.pvNumber));
  return { rows };
}

/* ── POST / — raise a DRAFT ──────────────────────────────────────────────── */
export const createApInvoiceHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.create') && !hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json(NO_PERM('raise an AP invoice'), 403);
  }
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  /* Conts (chew, 16 Nov 2026): the New AP invoice form opened from a payment request names it; the bill is checked to be
     one the request may have, made, and the request takes it (conts/request-ap-invoice.ts). */
  const requestId = typeof body?.paymentRequestId === 'string' ? body.paymentRequestId.trim() : '';
  if (!requestId) return createApInvoiceCore(c, body);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  if (Array.isArray(body.splitBills)) return createSplitBills(c, sb, co.companyId, requestId, body);
  if (body.secondBill === true) return createSecondBill(c, sb, co.companyId, requestId, body);
  const got = await billableRequest(c, sb, co.companyId, requestId);
  if (!got.ok) return got.res;
  const made = await createApInvoiceCore(c, body, { paymentRequestId: requestId });
  if (made.status !== 201) return made;
  const json = (await made.clone().json()) as { invoice: { id: string; supplier_id: string } };
  const refused = await linkBillToRequest(c, sb, co.companyId, got.r, json.invoice);
  if (refused) return refused;
  /* What finance changed on the form (amounts, lines) the request follows, as on any save of the bill. */
  await afterBillSavedBestEffort(sb, json.invoice.id);
  return made;
};

type Ctx = Parameters<typeof vouchersPaying>[0];
type Db = Parameters<typeof vouchersPaying>[1];

/** The request's papers this half of a split takes; every one when the form names none. */
const fileIdsOf = (raw: unknown): string[] | undefined => (Array.isArray(raw) ? raw.map(String) : undefined);

/** A payment request booked as two bills at once (finance, 24 Dec 2026): two invoices came under one request. `splitBills`
 *  holds each one's own fields; the supplier is the body's, the same for both. Both are made or neither is. A deposit's
 *  quotation is one bill, so a deposit is not split. */
async function createSplitBills(c: Ctx, sb: Db, companyId: number, requestId: string, body: Row): Promise<Response> {
  const bills = body.splitBills as Array<Row | null>;
  if (bills.length !== 2 || bills.some((b) => b === null || typeof b !== 'object')) {
    return c.json({ error: 'two_bills', message: 'Splitting makes two AP invoices: fill in both.' }, 400);
  }
  const got = await billableRequest(c, sb, companyId, requestId);
  if (!got.ok) return got.res;
  if (got.r.type !== 'PAYMENT') return c.json({ error: 'deposit', message: `${got.r.request_no} is a deposit: its quotation is one AP invoice.` }, 409);
  const made: Array<{ id: string; invoice_number: string; supplier_id: string; total_sen: number }> = [];
  for (const [i, b] of bills.entries()) {
    const res = await createApInvoiceCore(c, { ...b, supplierId: body.supplierId, provisional: false }, { paymentRequestId: requestId, requestPart: i === 0 ? 1 : 2 });
    if (res.status !== 201) {
      /* The second was refused (a bill number used before, an account): the first, still a draft nothing names, goes. */
      for (const m of made) {
        const trail = await trailOf(c, 'AP_INVOICE', companyId, m.id);
        await sb.from('ap_invoice_lines').delete().eq('company_id', companyId).eq('invoice_id', m.id);
        await sb.from('ap_invoices').delete().eq('company_id', companyId).eq('id', m.id).eq('status', 'DRAFT');
        await trail.keep('DELETE', { note: 'The other invoice of the split was not saved' });
      }
      const why = (await res.json()) as { message?: string; error?: string };
      return c.json({ ...why, message: `Invoice ${i + 1}: ${why.message ?? why.error ?? 'not saved'}` }, res.status as 400);
    }
    made.push(((await res.json()) as { invoice: (typeof made)[number] }).invoice);
  }
  const [first, second] = made as [(typeof made)[number], (typeof made)[number]];
  const refused = await linkBillToRequest(c, sb, companyId, got.r, first, fileIdsOf(bills[0]?.fileIds));
  if (refused) {
    const trail = await trailOf(c, 'AP_INVOICE', companyId, second.id);
    await sb.from('ap_invoices').update({ status: 'CANCELLED', cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('company_id', companyId).eq('id', second.id).eq('status', 'DRAFT');
    await trail.keep('CANCEL', { note: 'The payment request already had an AP invoice' });
    return refused;
  }
  await copyPapers(c, sb, companyId, { requestIds: [requestId], fileIds: fileIdsOf(bills[1]?.fileIds) }, toBill(second.id));
  await afterBillSavedBestEffort(sb, first.id);
  return c.json({ ok: true, invoice: first, invoices: made }, 201);
}

/** The second bill of a split request made again, after one of the two was cancelled. Its supplier is the request's. */
async function createSecondBill(c: Ctx, sb: Db, companyId: number, requestId: string, body: Row): Promise<Response> {
  const got = await addableRequest(c, sb, companyId, requestId);
  if (!got.ok) return got.res;
  const res = await createApInvoiceCore(c, { ...body, supplierId: got.r.supplier_id ?? body.supplierId, provisional: false }, { paymentRequestId: requestId, requestPart: got.part });
  if (res.status !== 201) return res;
  const inv = ((await res.clone().json()) as { invoice: { id: string } }).invoice;
  await copyPapers(c, sb, companyId, { requestIds: [requestId], fileIds: fileIdsOf(body.fileIds) }, toBill(inv.id));
  await afterBillSavedBestEffort(sb, inv.id);
  return res;
}

/** Raise a DRAFT bill from `body` (the POST / fields). `from` is set only by the engine itself: a bill made from a
    payment request (conts/request-ap-invoice.ts) names it, and takes as many lines as the request has. */
export async function createApInvoiceCore(c: any, body: any, from: { paymentRequestId?: string; requestPart?: 1 | 2 } = {}): Promise<Response> {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.create') && !hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json(NO_PERM('raise an AP invoice'), 403);
  }
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  if (!body || typeof body !== 'object') return c.json({ error: 'invalid_json' }, 400);

  const supplierId = String(body.supplierId ?? '').trim();
  if (!supplierId) return c.json({ error: 'supplier_required', message: 'Pick the supplier this bill is from.' }, 400);
  const currency = String(body.currency ?? 'MYR').trim().toUpperCase() || 'MYR';
  if (currency !== 'MYR') {
    return c.json({ error: 'currency_unsupported', message: 'AP invoices can only be in RM. For a foreign currency bill, use a purchase invoice, which carries the rate.' }, 400);
  }
  const built = buildLines(body.lines, from.paymentRequestId ? MAX_REQUEST_LINES : MAX_LINES);
  if ('error' in built) return c.json({ error: built.error, message: built.message }, 400);
  const badSub = await subRefusal(c, co.companyId, built.lines, body.lines);
  if (badSub) return badSub;
  const badProject = await projectRefusal(c, co.companyId, built.lines);
  if (badProject) return badProject;
  const invoiceDate = dateOrNull(body.invoiceDate) ?? todayMyt();
  await keepBill(c, invoiceDate, built.lines);
  const dueDate = dateOrNull(body.dueDate);

  const sup = await loadSupplier(c, supplierId);
  if ('resp' in sup) return sup.resp;
  /* Each debit line takes only ordinary LEAVES — the same door the PV's
     lines walk: headers refuse (父户不记账), controls refuse (由模块过账). */
  for (const code of [...new Set(built.lines.map((l) => l.code))]) {
    const leafErr = await requireLeafAccount(c, co.companyId, code);
    if (leafErr) return leafErr;
  }
  const trail = await openTrail(c, 'AP_INVOICE', 'CREATE', co.companyId);
  if ('resp' in trail) return trail.resp;

  const sb = c.get('supabase');
  /* One supplier bill is owed once (ported from Houzs): a live bill of this supplier with the same bill number refuses,
     naming it. A quotation and a formal invoice never pair (lib/duplicate-supplier-bill.ts). */
  {
    const dup = await findDuplicateSupplierBill(sb, 'ap_invoices', { companyId: co.companyId, supplierId: String(sup.supplier.id), ref: body.supplierInvoiceRef, excludeId: null, quotation: body.provisional === true });
    if (!dup.ok) return c.json({ error: 'lookup_failed', reason: dup.reason }, 500);
    if (dup.duplicate) return c.json(duplicateBillRefusal(body.supplierInvoiceRef, dup.duplicate), 409);
  }
  const invoiceNumber = await mintMonthlyDocNo(sb, 'ap_invoices', 'invoice_number', `${companyDocPrefix(c)}API-${docMonthTag(invoiceDate)}`);
  const { data: inv, error: insErr } = await sb.from('ap_invoices').insert({
    company_id: co.companyId,
    invoice_number: invoiceNumber,
    supplier_id: sup.supplier.id,
    supplier_invoice_ref: body.supplierInvoiceRef ? String(body.supplierInvoiceRef).trim() : null,
    invoice_date: invoiceDate,
    due_date: dueDate,
    currency: 'MYR',
    exchange_rate: 1,
    total_sen: built.total,
    paid_sen: 0,
    status: 'DRAFT',
    notes: body.notes ? String(body.notes).trim() : null,
    created_by: String(c.get('user')?.id ?? ''),
    provisional: body.provisional === true,
    ...(from.paymentRequestId ? { payment_request_id: from.paymentRequestId } : {}),
    ...(from.requestPart ? { request_part: from.requestPart } : {}),
  }).select(HEADER).single();
  if (insErr && from.paymentRequestId && isUniqueClash(insErr)) {
    return c.json({ error: 'bill_exists', message: 'This request already has a bill. Open that bill instead.' }, 409);
  }
  if (insErr || !inv) return c.json({ error: 'save_failed', reason: insErr?.message ?? 'insert returned nothing' }, 500);

  const { error: lineErr } = await sb.from('ap_invoice_lines').insert(built.lines.map((l, i) => ({
    company_id: co.companyId,
    invoice_id: (inv as Row).id,
    line_no: i + 1,
    description: l.description,
    debit_account_code: l.code,
    amount_sen: l.amountSen,
    department: l.department,
    project_id: l.projectId,
    ...(l.subDepartmentId ? { sub_department_id: l.subDepartmentId } : {}),
    unit_id: l.unitId,
    source_request_line_id: l.sourceRequestLineId,
    ...(l.itemGroup ? { item_group: l.itemGroup } : {}),
  })));
  if (lineErr) {
    await sb.from('ap_invoices').delete().eq('company_id', co.companyId).eq('id', (inv as Row).id);
    return c.json({ error: 'save_failed', reason: lineErr.message }, 500);
  }
  await trail.keep('CREATE', { id: String((inv as Row).id), note: from.paymentRequestId ? 'Made from a payment request' : undefined });
  /* The habit this bill teaches: the supplier's name → the first line's
     account, so the OCR's next reading of the same vendor's bill pre-fills
     it. A voucher paying a supplier has nothing to teach (its line is the AP
     control); the BILL is where the expense account is chosen — hence the
     source flag, which lifts memory's supplier-payment skip for this call. */
  await learnVendorMemory(sb, c, {
    payeeName: sup.supplier.name, purpose: 'SUPPLIER_PAYMENT', source: 'AP_INVOICE',
    lines: built.lines.map((l, i) => ({ line_no: i + 1, debit_account_code: l.code })),
  });
  return c.json({ ok: true, invoice: inv }, 201);
}

/* ── PATCH /:id — every field may change (owner 2026-09-06: edit 这个不能全部
   都设成可以改吗). A DRAFT simply changes. A POSTED bill RE-POSTS: the
   engine's contra voids the old entry (dated as the old bill was) and a fresh
   entry books the edited bill (dated as it now is) — the ledger keeps the
   trail instead of a silent overwrite, AutoCount's edit-and-repost with the
   history left in. Three guards: money already paid caps the new total, a
   bill with money on it keeps its supplier, a cancelled bill is left alone. */
export const updateApInvoiceHandler = async (c: any): Promise<Response> => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  return updateApInvoice(c, c.req.param('id'), body);
};

/** The edit itself; also the Check button of the Formal invoices tab (conts/formal-invoice-check.ts). */
export const updateApInvoice = async (c: Parameters<typeof updateApInvoiceHandler>[0], id: string, body: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.create') && !hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json(NO_PERM('edit an AP invoice'), 403);
  }
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const found = await loadInvoice(c, id);
  if ('resp' in found) return found.resp;
  const inv = found.inv;
  if (inv.status === 'CANCELLED') {
    return c.json({ error: 'cancelled', message: `${inv.invoice_number} is cancelled. Raise a new bill instead.` }, 409);
  }
  const follows = followsUnitReport(c, inv);
  if (follows) return follows;
  const posted = inv.status !== 'DRAFT';
  const paid = Number(inv.paid_sen ?? 0);
  /* Snapshot what the contra needs BEFORE the update: a client that hands out
     live row references (the test fake does) would otherwise show the edited
     date here, and the contra must be dated as the OLD bill was. */
  const oldDate = String(inv.invoice_date);
  const oldSupplierId = String(inv.supplier_id);
  const wasQuotation = inv.provisional === true;
  const sb = c.get('supabase');
  const patch: Row = { updated_at: new Date().toISOString() };
  if (body.supplierId !== undefined) {
    const sup = await loadSupplier(c, String(body.supplierId ?? '').trim());
    if ('resp' in sup) return sup.resp;
    if (paid > 0 && sup.supplier.id !== oldSupplierId) {
      return c.json({ error: 'supplier_locked', message: `${inv.invoice_number} has ${fmtSen(paid)} paid against it. Cancel the payment before changing the supplier.` }, 409);
    }
    patch.supplier_id = sup.supplier.id;
  }
  if (body.supplierInvoiceRef !== undefined) patch.supplier_invoice_ref = body.supplierInvoiceRef ? String(body.supplierInvoiceRef).trim() : null;
  if (body.invoiceDate !== undefined) patch.invoice_date = dateOrNull(body.invoiceDate) ?? inv.invoice_date;
  if (body.dueDate !== undefined) patch.due_date = dateOrNull(body.dueDate);
  if (body.notes !== undefined) patch.notes = body.notes ? String(body.notes).trim() : null;
  /* Quotation → formal invoice: unticked when the formal invoice replaces it (chew, 15 Nov 2026). */
  if (body.provisional !== undefined) patch.provisional = body.provisional === true;
  /* The bill as it will read: its supplier, number and kind (a quotation turned into its formal invoice is checked as
     a formal invoice, never against itself). Checked before the first write. */
  if (patch.supplier_id !== undefined || patch.supplier_invoice_ref !== undefined || patch.provisional !== undefined) {
    const ref = patch.supplier_invoice_ref !== undefined ? patch.supplier_invoice_ref : inv.supplier_invoice_ref;
    const quotation = patch.provisional !== undefined ? patch.provisional === true : inv.provisional === true;
    const dup = await findDuplicateSupplierBill(sb, 'ap_invoices', { companyId: co.companyId, supplierId: String(patch.supplier_id ?? inv.supplier_id), ref, excludeId: String(inv.id), quotation });
    if (!dup.ok) return c.json({ error: 'lookup_failed', reason: dup.reason }, 500);
    if (dup.duplicate) return c.json(duplicateBillRefusal(ref, dup.duplicate), 409);
  }
  /* A posted bill is not moved across the ledger start; before it, the books
     stay as they were (Conts). Checked before the first write. */
  let side: 'after' | 'before' = 'after';
  if (posted) {
    const s = await ledgerEditSide(sb, co.companyId, oldDate.slice(0, 10), String(patch.invoice_date ?? inv.invoice_date).slice(0, 10));
    if (!s.ok) return c.json({ error: 'load_failed', reason: s.error }, 500);
    if (s.side === 'across') return c.json({ error: s.message }, 409);
    side = s.side;
  }
  let rebuilt: { lines: CleanLine[]; total: number } | null = null;
  if (body.lines !== undefined) {
    const built = buildLines(body.lines, inv.payment_request_id ? MAX_REQUEST_LINES : MAX_LINES);
    if ('error' in built) return c.json({ error: built.error, message: built.message }, 400);
    const { data: hadSubs } = await sb.from('ap_invoice_lines').select('line_no, sub_department_id').eq('company_id', co.companyId).eq('invoice_id', inv.id).order('line_no');
    const badSub = await subRefusal(c, co.companyId, built.lines, body.lines, ((hadSubs ?? []) as Array<{ sub_department_id?: string | null }>).map((h) => h.sub_department_id ?? null));
    if (badSub) return badSub;
    const badProject = await projectRefusal(c, co.companyId, built.lines);
    if (badProject) return badProject;
    await keepBill(c, String(patch.invoice_date ?? inv.invoice_date), built.lines);
    if (built.total < paid) {
      return c.json({ error: 'total_below_paid', message: `${inv.invoice_number} already has ${fmtSen(paid)} paid against it. The total cannot be lower than that.` }, 409);
    }
    for (const code of [...new Set(built.lines.map((l) => l.code))]) {
      const leafErr = await requireLeafAccount(c, co.companyId, code);
      if (leafErr) return leafErr;
    }
    patch.total_sen = built.total;
    rebuilt = built;
  }
  if (posted) {
    const newTotal = rebuilt ? rebuilt.total : Number(inv.total_sen ?? 0);
    patch.status = newTotal <= paid ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'POSTED';
  }
  /* Conts: a bill a revised document changed has those changes booked on their own day. An edit that moves no money leaves
     them; one that does books the whole bill again, as any edit, and takes them back. */
  const changes = posted && side === 'after' ? await standingChanges(sb, co.companyId, String(inv.invoice_number)) : [];
  if ('error' in changes) return c.json({ error: 'load_failed', reason: changes.error }, 500);
  let untouched = false;
  if (changes.length > 0) {
    const { data: wasLines, error: wErr } = await sb.from('ap_invoice_lines').select(LINE).eq('company_id', co.companyId).eq('invoice_id', inv.id).order('line_no');
    if (wErr) return c.json({ error: 'load_failed', reason: wErr.message }, 500);
    untouched = (!rebuilt || sameLines((wasLines ?? []) as BillLine[], rebuilt.lines)) && String(patch.supplier_id ?? oldSupplierId) === oldSupplierId
      && String(patch.invoice_date ?? oldDate).slice(0, 10) === oldDate.slice(0, 10);
  }
  /* D4 (#1126): the lines, the header and the ledger re-post commit together or not at all. Before, the old lines
     were deleted and the new ones inserted, then the header, then contra and re-post, each on its own: a failure
     part-way left a bill whose lines, total and journal disagreed, and nothing put it right. */
  const trail = await openTrail(c, 'AP_INVOICE', 'UPDATE', co.companyId, String(inv.id));
  if ('resp' in trail) return trail.resp;
  const saved = await runScmPgCommand(c, async (tx) => {
    if (rebuilt) {
      await tx.from('ap_invoice_lines').delete().eq('company_id', co.companyId).eq('invoice_id', inv.id);
      await tx.from('ap_invoice_lines').insert(rebuilt.lines.map((l, i) => ({
        company_id: co.companyId, invoice_id: inv.id, line_no: i + 1,
        description: l.description, debit_account_code: l.code, amount_sen: l.amountSen, department: l.department, project_id: l.projectId,
        ...(l.subDepartmentId ? { sub_department_id: l.subDepartmentId } : {}),
        unit_id: l.unitId, source_request_line_id: l.sourceRequestLineId,
        ...(l.itemGroup ? { item_group: l.itemGroup } : {}),
      })));
    }
    /* Compare-and-set on what the checks above read: a voucher settling this bill, or a cancel, since then makes the
       edit refuse rather than write a status and total computed from a stale paid figure. */
    const { data, error } = await tx.from('ap_invoices').update(patch)
      .eq('company_id', co.companyId).eq('id', inv.id).eq('paid_sen', paid).neq('status', 'CANCELLED')
      .select(HEADER).maybeSingle();
    if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
    if (!data) return c.json({ error: 'changed', message: `${String(inv.invoice_number)} was paid or cancelled while you were editing it. Reload and try again.` }, 409);
    /* The request it was made from follows the bill; every request paid through it settles again (a new total may make
       it paid). Conts, chew 15 Nov 2026. After the commit, so it reads the saved bill. */
    deferScmAfterCommit(c, () => afterBillSavedBestEffort(sb, inv.id));
    /* The quotation replaced by its formal invoice: the requests it pays have theirs (conts/formal-invoice.ts; chew, 18 Dec 2026). */
    if (wasQuotation && patch.provisional === false) {
      const by = String(c.get('houzsUser')?.name ?? c.get('houzsUser')?.email ?? 'unknown');
      deferScmAfterCommit(c, () => formalInvoiceBookedBestEffort(sb, inv.id, by));
    }
    if (!posted) return c.json({ ok: true, invoice: data });
    if (side === 'before' || untouched) return c.json({ ok: true, invoice: data, reposted: false });

    /* The re-post: contra the entry the old bill wrote, then book the bill as
       it now reads — through the one gate, so numbering and the one-active-
       entry rule hold exactly as on the first post. */
    const after = (data ?? inv) as Row;
    const rev = await reverseJournal(tx, {
      sourceType: 'API',
      sourceDocNo: String(inv.invoice_number),
      companyId: co.companyId,
      narration: (orig) => `Reversal of ${orig.je_no} — AP invoice ${inv.invoice_number} edited`,
      entryDate: oldDate,
    });
    if (!rev.ok) return c.json({ error: 'reverse_failed', status: rev.status, reason: (rev as { reason?: string }).reason ?? rev.status }, 500);
    for (const docNo of changes) {
      const back = await reverseJournal(tx, { sourceType: 'API', sourceDocNo: docNo, companyId: co.companyId, narration: (orig) => `Reversal of ${orig.je_no} — AP invoice ${inv.invoice_number} edited`, onOriginalDate: true });
      if (!back.ok) return c.json({ error: 'reverse_failed', status: back.status, reason: back.reason ?? back.status }, 500);
    }
    const sup = await loadSupplier(c, String(after.supplier_id));
    if ('resp' in sup) return sup.resp;
    const { data: lineRows, error: lErr } = await scopeToCompany(tx.from('ap_invoice_lines').select(LINE).eq('invoice_id', inv.id), c).order('line_no');
    if (lErr) return c.json({ error: 'load_failed', reason: lErr.message }, 500);
    const lines = (lineRows ?? []) as BillLine[];
    const je = await postJournal(tx, {
      companyId: co.companyId,
      entryDate: String(after.invoice_date),
      sourceType: 'API',
      sourceDocNo: String(inv.invoice_number),
      narration: `AP invoice ${inv.invoice_number} — ${sup.supplier.name ?? sup.supplier.code ?? 'supplier'}${after.supplier_invoice_ref ? ` (${after.supplier_invoice_ref})` : ''} — edited`,
      lines: await billEntry(tx, co.companyId, String(inv.invoice_number), sup.supplier, lines),
    });
    if (!je.ok) return c.json({ error: 'post_failed', status: je.status, reason: (je as { reason?: string }).reason ?? je.status }, 500);
    return c.json({ ok: true, invoice: after, reposted: true, jeNo: je.jeNo });
  });
  if (saved.ok) await trail.keep('UPDATE', { changes: [fieldChange('jeNo', null, ((await saved.clone().json()) as Row).jeNo)] });
  return saved;
};

/* ── POST /:id/post — into the ledger, once ──────────────────────────────── */
export const postApInvoiceHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.post')) return c.json(NO_PERM('post to the general ledger'), 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const found = await loadInvoice(c, c.req.param('id'));
  if ('resp' in found) return found.resp;
  const inv = found.inv;
  if (inv.status === 'CANCELLED') return c.json({ error: 'cancelled', message: `${inv.invoice_number} is cancelled.` }, 409);
  const follows = followsUnitReport(c, inv);
  if (follows) return follows;
  const sb = c.get('supabase');
  const { data: lineRows, error: lErr } = await scopeToCompany(sb.from('ap_invoice_lines').select(LINE).eq('invoice_id', inv.id), c).order('line_no');
  if (lErr) return c.json({ error: 'load_failed', reason: lErr.message }, 500);
  const lines = (lineRows ?? []) as BillLine[];
  if (lines.length === 0) return c.json({ error: 'lines_required', message: 'This bill has no entries. Add an entry before posting.' }, 400);
  const sup = await loadSupplier(c, String(inv.supplier_id));
  if ('resp' in sup) return sup.resp;
  const trail = await openTrail(c, 'AP_INVOICE', 'POST', co.companyId, String(inv.id));
  if ('resp' in trail) return trail.resp;

  const je = await postJournal(sb, {
    companyId: co.companyId,
    entryDate: String(inv.invoice_date),
    sourceType: 'API',
    sourceDocNo: String(inv.invoice_number),
    narration: `AP invoice ${inv.invoice_number} — ${sup.supplier.name ?? sup.supplier.code ?? 'supplier'}${inv.supplier_invoice_ref ? ` (${inv.supplier_invoice_ref})` : ''}`,
    lines: await billEntry(sb, co.companyId, String(inv.invoice_number), sup.supplier, lines),
  });
  if (!je.ok) return c.json({ error: 'post_failed', status: je.status, reason: (je as { reason?: string }).reason ?? je.status }, 500);
  const booked = { changes: [je.status === 'posted' ? fieldChange('jeNo', null, je.jeNo) : null] };

  if (inv.status === 'DRAFT') {
    const { error: upErr } = await sb.from('ap_invoices').update({
      status: 'POSTED', posted_at: new Date().toISOString(), posted_by: String(c.get('houzsUser')?.name ?? c.get('user')?.id ?? ''), updated_at: new Date().toISOString(),
    }).eq('company_id', co.companyId).eq('id', inv.id);
    if (upErr) {
      await trail.keep('POST', booked); // its entry is in the ledger all the same
      return c.json({ error: 'save_failed', reason: upErr.message }, 500);
    }
  }
  await trail.keep('POST', booked);
  return c.json({ ok: true, jeNo: je.jeNo, status: je.status });
};

/* ── POST /:id/cancel — a draft dies quietly; a posted bill gets its contra ─ */
export const cancelApInvoiceHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.cancel')) return c.json(NO_PERM('cancel an AP invoice'), 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const found = await loadInvoice(c, c.req.param('id'));
  if ('resp' in found) return found.resp;
  const inv = found.inv;
  if (inv.status === 'CANCELLED') return c.json({ ok: true, already: true });
  const follows = followsUnitReport(c, inv);
  if (follows) return follows;
  if (Number(inv.paid_sen ?? 0) > 0) {
    return c.json({ error: 'has_payments', message: `${inv.invoice_number} has ${fmtSen(Number(inv.paid_sen))} paid against it. Cancel the payment first.` }, 409);
  }
  const sb = c.get('supabase');
  const trail = await openTrail(c, 'AP_INVOICE', 'CANCEL', co.companyId, String(inv.id));
  if ('resp' in trail) return trail.resp;
  let reversal: string | null = null;
  if (inv.status !== 'DRAFT') {
    const rev = await reverseJournal(sb, {
      sourceType: 'API',
      sourceDocNo: String(inv.invoice_number),
      companyId: co.companyId,
      narration: (orig) => `Reversal of ${orig.je_no} — AP invoice ${inv.invoice_number} cancelled`,
      entryDate: todayMyt(),
    });
    if (!rev.ok) return c.json({ error: 'reverse_failed', status: rev.status, reason: (rev as { reason?: string }).reason ?? rev.status }, 500);
    if (rev.status === 'reversed') reversal = rev.jeNo;
    /* Conts: and what its revised documents booked beside it. */
    const changes = await standingChanges(sb, co.companyId, String(inv.invoice_number));
    if ('error' in changes) return c.json({ error: 'load_failed', reason: changes.error }, 500);
    for (const docNo of changes) {
      const back = await reverseJournal(sb, { sourceType: 'API', sourceDocNo: docNo, companyId: co.companyId, narration: (orig) => `Reversal of ${orig.je_no} — AP invoice ${inv.invoice_number} cancelled`, entryDate: todayMyt() });
      if (!back.ok) return c.json({ error: 'reverse_failed', status: back.status, reason: back.reason ?? back.status }, 500);
    }
  }
  const { error: upErr } = await sb.from('ap_invoices').update({
    status: 'CANCELLED', cancelled_at: new Date().toISOString(), cancelled_by: String(c.get('houzsUser')?.name ?? c.get('user')?.id ?? ''), updated_at: new Date().toISOString(),
  }).eq('company_id', co.companyId).eq('id', inv.id);
  /* When only the bill's own status could not be saved, its entry is reversed all the same. */
  await trail.keep(upErr ? 'REVERSE' : 'CANCEL', { changes: [fieldChange('reversalJeNo', null, reversal)] });
  if (upErr) return c.json({ error: 'save_failed', reason: upErr.message }, 500);
  /* The requests paid through it are let go: they are paid by their own vouchers again, or get a new bill. */
  await releaseRequestsOfBillBestEffort(sb, inv.id);
  return c.json({ ok: true });
};

export const apInvoices = new Hono();
/* The SCM bridge is PER ROUTER (scm/index.ts mounts no global one): it stashes
   the real caller as houzsUser — what hasHouzsPerm reads — and hands out the
   service client. Without it every read here answered 403 and every write crashed. See docs/bugs/0648; tests/scmRouterBridge.test.ts pins it. */
apInvoices.use('*', supabaseAuth);
apInvoices.get('/', listApInvoicesHandler);
apInvoices.post('/', createApInvoiceHandler);
/* Before /:id, so the detail matcher never takes it. */
apInvoices.get('/duplicate-bills', listDuplicateSupplierBillsHandler);
apInvoices.get('/facets', apInvoiceFacetsHandler);
/* Files before /:id, as the PV mounts them — the evidence paths never fall
   into the detail matcher. */
apInvoices.post('/:id/files', uploadApInvoiceFileHandler);
apInvoices.get('/:id/files', listApInvoiceFilesHandler);
apInvoices.get('/:id/files/:fileId', streamApInvoiceFileHandler);
apInvoices.delete('/:id/files/:fileId', deleteApInvoiceFileHandler);
apInvoices.put('/:id/files/order', reorderApInvoiceFilesHandler);
apInvoices.get('/:id', apInvoiceDetailHandler);
apInvoices.patch('/:id', updateApInvoiceHandler);
/* Conts: the formal invoice's papers in place of the quotation's, once it was replaced (conts/formal-invoice-files.ts). */
apInvoices.post('/:id/formal-invoice-papers', formalInvoicePapersHandler);
apInvoices.post('/:id/post', postApInvoiceHandler);
apInvoices.post('/:id/cancel', cancelApInvoiceHandler);

/* Referenced so a stale import never hides that the active company is the
   scope on every write above. */
void activeCompanyId;
