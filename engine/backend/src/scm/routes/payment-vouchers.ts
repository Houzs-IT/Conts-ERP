// /payment-vouchers — a standalone "very plain" Payment Voucher (PV).
//
// Port of 2990's apps/api/src/routes/payment-vouchers.ts (migrations 0189 +
// 0202) into Houzs SCM. Phase 1-B, MYR-only: the currency/exchange_rate columns
// are kept but always resolve to MYR / 1 here — no foreign-currency UI (phase A).
//
// A PV pays a vendor that is NOT a goods invoice (freight forwarder, one-off
// service): a payee + a credit account (the bank/cash/AP the money is paid
// FROM) + a few expense lines (description + debit account + amount) + a total
// that posts to the GL. A SUPPLIER_PAYMENT PV can also SETTLE one or more
// Purchase Invoices at face value (pv_allocations → PI paid_sen on post).
//
// GL post (source_type 'PV', mirrors postPiAccounting's JE shape but with
// DYNAMIC legs — the PV's debit accounts + chosen credit account, not the PI's
// fixed Dr INVENTORY / Cr AP):
//   Dr each line.debit_account_code   round(amount_sen * exchange_rate)  (MYR)
//   Cr header.credit_account_code      = Σ of those rounded Dr legs          (MYR)
// The credit leg is the SUM of the rounded debit legs so the JE balances
// byte-for-byte even when rounding splits across lines.
//
// Houzs adaptation vs 2990:
//   * tables via the scm-scoped service-role `sb` (snake_case), scm schema.
//   * writes gated with hasHouzsPerm on flat scm.payment_voucher.* keys (2990's
//     scm.staff.role gates are dead — the SCM bridge pins every caller to one
//     super_admin row).
//   * multi-company: company_id stamped on insert (activeCompanyId / stampCompany)
//     + scopeToCompany on the list; JE + JE-lines inherit the PV's company_id.
//   * doc numbers via companyDocPrefix + mintMonthlyDocNo (max+1, self-healing)
//     with insertWithDocNoRetry on the header insert.
//   * FX: the currencies master landed with migration 0082, so a PV carries a real
//     currency + exchange_rate (MYR per 1 unit of it); MYR still defaults to rate 1,
//     a strict no-op.
//
// THE PAYMENT DEFINES THE FX RATE (owner-approved, 2026-07-30). Houzs pays its
// China suppliers BEFORE the goods and the invoice arrive, so the rate is a fact
// about the payment, not a field to maintain. When this voucher's knock-off settles
// a foreign PI that carries no real rate (stored 1 — audit finding R2), the
// voucher's rate is written onto that invoice and recostFromGrn re-costs the GRN
// behind it. An invoice that already carries a DIFFERENT deliberate rate is left
// alone and the disagreement reported. The whole decision lives in
// lib/pv-rate-adoption.ts, pure and unit-tested; see docs/modules/payment-voucher.md.
//
// Idempotent: a post guards on an existing ACTIVE (non-reversed) JE for
// source_type='PV' + the pv_number; a cancel reverses that JE (contra) keyed on
// the original JE's reversed flag — re-cancels / retries no-op.

import { replaceRowsInOneTransaction } from '../lib/replace-rows';
import { PV_DUE_SOON_DAYS, paymentListingHandler, payeeBanksOf, voucherSources, pvIdsMatching, sortByComputed, utilityPvIds, pvIdsDueOn, pvIdsOverdue, pvIdsDueSoon, PV_COMPUTED_SORT_COLS, type PayeeBank } from './payment-vouchers-listing';
import { Hono, type Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { docMonthTag, mintMonthlyDocNo, insertWithDocNoRetry } from '../lib/doc-no';
import { isDocumentHeld } from '../lib/document-hold';
import { dateOrNull } from '../lib/date-coerce';
import { postJournal, reverseJournal, validateJournal } from '../../acc/engine';
import { apControlOf, bookedTags, pvLines, customerRefundLines, resolveRoles, settlementDepartments, DEFAULT_DEPARTMENT, isDepartment, type Department } from '../../acc/rules';
import { resolveDebtorRoles } from '../../conts/parties';
import { customerPartyCode } from '../../acc/payments';
import { refundSourceHandler, refundCreateGuard, refundOwnControl, bookRefundCredit, refundHookInput } from '../lib/pv-refund';
import { refundDepositInvoicesBestEffort, releaseRefundNotesBestEffort } from '../../acc/deposit-refunds';
import { mirrorRefundBestEffort, removeMirrorRowsBestEffort } from '../lib/so-payment-row';
import { CASH_SERIES_LETTER } from '../../acc/receipts';
import { allocationHeadroomBreach, pendingReservationsHandler } from '../lib/pv-reservations';
import { uploadPvFileHandler, listPvFilesHandler, streamPvFileHandler, deletePvFileHandler, reorderPvFilesHandler, printPvBundleHandler } from './pv-files';
import { escapeForOr } from '../lib/postgrest-search';
import { withTargetLabels } from '../../conts/claims-lines';
import { scopeToCompany, activeCompanyId, stampCompany, companyDocPrefix,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY } from '../lib/companyScope';
import { PAYMENT_VOUCHER_DOC, resolveDocId } from '../lib/doc-ref';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { postNowHandler } from '../../conts/pv-post-now';
import { afterVoucherCancelledBestEffort, afterVoucherPostedBestEffort, settleRequestsOfBillBestEffort } from "../../conts/claims-voucher-hooks";
import { checkClaimLinks, checkClaimsOnVoucher, lineSources, linkClaimsToVoucher, linksAfterEdit, whoOf, type ClaimLink } from "../../conts/combined-voucher";
import { copyPapers, toVoucher } from "../../conts/copy-papers";
import { syncFromVoucherBestEffort } from "../../conts/voucher-sync";
import { recoveriesOf } from "../../conts/owner-recovery";
import { ownUseOf } from "../../conts/own-use";
import { keepPaid } from "../../conts/unit-money";
import { carryOwnerCharges, type ChargeMove } from "../../conts/owner-charges-carry";
import { ownersBillRefusal } from "../../conts/owner-vouchers";
import { payOwnersHandler, type OwnersPaid } from "../../conts/owner-payments";
import { runScmPgCommand } from '../lib/pg-supabase-transaction';
import { normalizeCurrency, normalizeExchangeRate, masterRateForCurrency } from '../lib/fx';
import { todayMyt } from '../lib/my-time';
import { recordEntityAudit, diffFields, compactChanges, fieldChange, statusChange, assertAuditWritable, auditUnavailableBody } from '../lib/entity-audit';
import { pvCanEdit, pvCanPrepare, pvCanCheck, pvCanApprove, pvCanReject, pvCanWithdraw, pvCanPost, type PvApprovalShape } from '../lib/pv-approval';
import { settlePvAllocation, unsettlePvAllocation, voucherAdvanceSen } from '../lib/pv-allocation-settle';
import { extractBillsHandler, splitPdfHandler } from './pv-extract';
import { normalizeVendor } from '../../acc/bill-extract';
import { requireLeafAccount } from './accounting-chart';
import { planPvRateAdoption, isRateRetainedFromPv, roundRate6 } from '../lib/pv-rate-adoption';
import { recostFromGrn } from '../lib/recost';
import { fmtSen } from '../shared/format';
import { billProjectLines, checkVoucherLimit, lineDepartmentOfProject, overLimitBody, resolveVoucherProject, settlementProjects } from '../../conts/project-limit';
import { loadSubDepartments, projectRenoKind, resolveLineSub, RENO_KIND_OF, type SubDepartment } from '../../conts/sub-departments';
import { dbWriteFailure } from '../lib/pg-rule-error';

export const paymentVouchers = new Hono<{ Bindings: Env; Variables: Variables }>();
paymentVouchers.use('*', supabaseAuth);

/* The auditable header fields, camel (API) -> snake (column). Money rides as
   total_sen: the INTEGER SEN, never a formatted amount. */
const PV_AUDIT_FIELDS: Array<[string, string]> = [
  ['payeeName', 'payee_name'],
  ['creditAccountCode', 'credit_account_code'],
  ['voucherDate', 'voucher_date'],
  ['supplierId', 'supplier_id'],
  ['notes', 'notes'],
  ['purpose', 'purpose'],
  ['currency', 'currency'],
  ['exchangeRate', 'exchange_rate'],
  ['totalSen', 'total_sen'],
];

const HEADER =
  'id, pv_number, voucher_date, payee_name, supplier_id, credit_account_code, currency, exchange_rate, purpose, notes, total_sen, status, posted_at, created_at, created_by, updated_at, company_id, submitted_at, submitted_by, checked_at, checked_by, approved_at, approved_by, refund_source_type, refund_source_doc_no, customer_id, debtor_code, payment_request_id, staff_receipt_id, petty_cash_float_id, owner_month, owner_kind';

const PV_LIST_SELECT = `${HEADER}, supplier:suppliers(id, code, name, bank_name, bank_account_no, bank_account_name)`;

const LINE = 'id, pv_id, line_no, description, debit_account_code, amount_sen, created_at, department, project_id, unit_id, sub_department_id, payment_request_id, staff_receipt_id, owner_statement_id';

/* Migration 0202 — the PV purpose. Only SUPPLIER_PAYMENT settles AP (its
   allocations decrement the linked PIs' paid_sen); FREIGHT / OTHER post the GL
   but touch no PI. Default SUPPLIER_PAYMENT. */
/* CUSTOMER_REFUND (mig 20260907T1700) is the third document on the same paper — lib/pv-refund.ts. */
const normalizePurpose = (raw: unknown): 'SUPPLIER_PAYMENT' | 'FREIGHT' | 'OTHER' | 'CUSTOMER_REFUND' => {
  const v = String(raw ?? '').trim().toUpperCase();
  return v === 'FREIGHT' || v === 'OTHER' || v === 'CUSTOMER_REFUND' ? v : 'SUPPLIER_PAYMENT';
};
const isRefund = (purpose: unknown): boolean => normalizePurpose(purpose) === 'CUSTOMER_REFUND';

/* FX (migration 0082) — exchange_rate = MYR per 1 unit of the PV currency, and
   the currency auto-fills its rate from the currency MASTER. normalizeCurrency /
   normalizeExchangeRate now come from the shared lib/fx (identical behaviour:
   MYR ⇒ rate 1, a foreign rate must be finite > 0 else 1 — the GL post can never
   be zeroed). */

/* A NEW voucher is born on the Draft series — {co}Draft-YYMM-NNN — and only
   earns a formal number at CHECKED (GL redesign item 8b, the owner's
   numbering rule: draft 不占正式号,checked 才有 numbering; the formal series
   is per BANK, so the sequence = the sequence of real vouchers, with no holes
   from deleted drafts). Mirrors the sibling scm minters — max(suffix)+1 via
   mintMonthlyDocNo (self-healing; never count+1). */
/* YYMM is the VOUCHER's own date, never the day the row was keyed (owner
   2026-09-07: 要根据文件日期) — a July voucher typed in September sits in July's
   series, Draft and formal alike (docMonthTag, doc-no.ts). */
const nextPvDraftNo = async (sb: any, c: any, voucherDate: string): Promise<string> =>
  mintMonthlyDocNo(sb, 'payment_vouchers', 'pv_number', `${companyDocPrefix(c)}Draft-${docMonthTag(voucherDate)}`);

const isDraftNumber = (no: string | null | undefined): boolean => /-Draft-/.test(String(no ?? ''));

/**
 * The FORMAL number, minted at CHECKED from the credit account's bank letter
 * (scm.acc_bank_letters — the owner's own table) and the company's suffix
 * width. Refuses, with the setup screen named, when the bank has no letter
 * yet: a voucher must never mint into a series nobody configured.
 */
const mintFormalPvNo = async (
  sb: any,
  c: any,
  companyId: number,
  creditAccountCode: string,
  voucherDate: string,
  kind: 'PV' | 'RF' = 'PV', // a Customer Refund mints {letter}RF (owner 2026-09-07: 用 rf)
): Promise<{ ok: true; pvNo: string } | { ok: false; status: number; body: Record<string, unknown> }> => {
  /* The cash drawer is not a configured bank: paying from roles.CASH mints on
     the FIXED cash letter — {co}CPV — the same CASH_SERIES_LETTER the receipt
     channel prints as COR (owner 2026-09-05: 我payment 出去by cash 时就会是
     cpv啊). One letter, both papers; the letters table never holds C. */
  const roles = await resolveRoles(sb, companyId);
  const isCash = creditAccountCode === roles.CASH;
  const [letterRes, digitsRes] = await Promise.all([
    isCash
      ? Promise.resolve({ data: { letter: CASH_SERIES_LETTER }, error: null as { message: string } | null })
      : sb.from('acc_bank_letters').select('letter').eq('company_id', companyId).eq('account_code', creditAccountCode).maybeSingle(),
    sb.from('acc_numbering').select('doc_digits').eq('company_id', companyId).maybeSingle(),
  ]);
  if (letterRes.error) return { ok: false, status: 500, body: { error: 'load_failed', reason: letterRes.error.message } };
  if (digitsRes.error) return { ok: false, status: 500, body: { error: 'load_failed', reason: digitsRes.error.message } };
  const letter = (letterRes.data as { letter?: string } | null)?.letter;
  if (!letter) {
    return {
      ok: false,
      status: 409,
      body: {
        error: 'bank_letter_missing',
        message: `${creditAccountCode} has no voucher letter yet, so the voucher was not checked. Set its letter on Bank and voucher numbering, then check again.`,
      },
    };
  }
  const digits = Number((digitsRes.data as { doc_digits?: number } | null)?.doc_digits ?? 3);
  const pvNo = await mintMonthlyDocNo(sb, 'payment_vouchers', 'pv_number', `${companyDocPrefix(c)}${letter}${kind}-${docMonthTag(voucherDate)}`, digits);
  return { ok: true, pvNo };
};

/* ── Money in, from the wire ─────────────────────────────────────────────────
   Returns the integer sen, or null when the caller sent something that is not a
   payable amount.

   The previous shape was `Math.max(0, Math.round(Number(x ?? 0)) || 0)`, which
   is a CLAMP, not a validation: `-500000` and `"abc"` both became a silent `0`.
   The voucher then saved with a header total short by exactly the rejected
   line, returned 200, and told the operator it was fine — the same
   swallow-the-bad-input class HOOKKA hit on its payments route
   (BUG-2026-05-20-002, negative amount accepted). A supplier payment that is
   quietly RM 0 is worse than one that is refused, because nobody goes looking
   for it.

   Sen is an INTEGER by contract, so a fractional input is a unit mistake (RM
   posted into a sen field) and is refused rather than rounded into a number
   nobody meant. Rejecting at the boundary matches the house rule the credit /
   debit-note routes already follow. */
export function parseAmountSen(raw: unknown): number | null {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n)) return null; // NaN / Infinity — never a payment
  if (!Number.isInteger(n)) return null; // sen is integer; a decimal means RM
  if (n < 0) return null;                // a refund is a different document
  return n;
}

/** Conts (spec 3.5): a supplier payment's AP-control leg, split into the departments of the AP invoices it settles
    (each allocation spread over its invoice's lines in proportion); what it pays beyond them — a purchase invoice,
    an advance — stays Supply chain. pvLines then credits the bank the same way, so each department's AP nets out. */
type DebitLeg = { description: string | null; debit_account_code: string; myrSen: number; department?: Department | null };
async function settledDepartmentLegs<L extends DebitLeg>(
  sb: Parameters<typeof postJournal>[0], companyId: number | null, pvId: string, legs: L[], apControlCode: string, rate: number,
): Promise<DebitLeg[]> {
  const onControl = legs.filter((l) => l.debit_account_code === apControlCode);
  if (onControl.length === 0) return legs;
  const { data: allocs } = await sb.from('pv_allocations').select('ap_invoice_id, amount_sen').eq('pv_id', pvId);
  const apAllocs = ((allocs ?? []) as Array<{ ap_invoice_id: string | null; amount_sen: number }>).filter((a) => a.ap_invoice_id);
  const ids = [...new Set(apAllocs.map((a) => String(a.ap_invoice_id)))];
  const linesOf = new Map<string, Array<{ department: Department; sen: number }>>();
  if (ids.length > 0) {
    let q = sb.from('ap_invoice_lines').select('invoice_id, amount_sen, department, unit_id, sub_department_id').in('invoice_id', ids);
    if (companyId != null) q = q.eq('company_id', companyId);
    const { data } = await q;
    const rows = (data ?? []) as Array<{ invoice_id: string; amount_sen: number; department?: string | null; unit_id?: string | null; sub_department_id?: string | null }>;
    const own = await ownUseOf(sb, companyId, rows.map((l) => l.unit_id));
    for (const l of rows) {
      const at = linesOf.get(String(l.invoice_id)) ?? [];
      const { department } = bookedTags({ department: isDepartment(l.department) ? l.department : DEFAULT_DEPARTMENT, unitId: l.unit_id, subDepartmentId: l.sub_department_id }, own);
      at.push({ department, sen: Number(l.amount_sen ?? 0) });
      linesOf.set(String(l.invoice_id), at);
    }
  }
  const total = onControl.reduce((s, l) => s + l.myrSen, 0);
  const bills = apAllocs.map((a) => ({ sen: Math.round(Number(a.amount_sen ?? 0) * rate), lines: linesOf.get(String(a.ap_invoice_id)) ?? [] }));
  const parts = settlementDepartments(total, bills);
  const first = onControl[0]!;
  return [
    ...parts.map((p) => ({ description: first.description, debit_account_code: apControlCode, myrSen: p.sen, department: p.department })),
    ...legs.filter((l) => l.debit_account_code !== apControlCode),
  ];
}

/* ── Normalise + validate the incoming lines, recompute the header total ──── */
type PvLineRow = { line_no: number; description: string | null; debit_account_code: string; amount_sen: number; department: Department; unit_id?: string | null; project_id?: number | null; sub_department_id?: string | null };

/** Conts (chew 11 Nov 2026): a supplier payment over bills of two or more projects is one voucher split by project —
    its line(s) on the supplier's AP control become one line per project, each bill's amount spread over its lines'
    projects in proportion (settlementProjects), what it pays beyond the bills on a line naming none. Each project's
    limit then counts its own share. Other lines (a bank charge) name no project. The department and sub-department
    stay as the control line had them: posting splits the AP leg by the bills' departments (settledDepartmentLegs). */
async function splitBillLines<R extends PvLineRow>(
  sb: any, companyId: number, rows: R[], control: string | null, allocations: ReadonlyArray<AllocationRow>,
): Promise<{ ok: true; rows: R[] } | { ok: false; status: 400 | 500; body: Record<string, unknown> }> {
  const onControl = rows.filter((r) => control != null && r.debit_account_code === control);
  if (onControl.length === 0) {
    return { ok: false, status: 400, body: { error: 'many_projects', message: "These bills belong to more than one project, and the voucher has no line on the supplier's account to split between them." } };
  }
  const loaded = await billProjectLines(sb, companyId, allocations);
  if (!loaded.ok) return { ok: false, status: 500, body: { error: 'load_failed', reason: loaded.error } };
  const parts = settlementProjects(onControl.reduce((s, r) => s + r.amount_sen, 0), loaded.bills);
  const first = onControl[0]!;
  const split = parts.map((p) => ({ ...first, project_id: p.projectId, amount_sen: p.sen }));
  const others = rows.filter((r) => !onControl.includes(r)).map((r) => ({ ...r, project_id: null }));
  return { ok: true, rows: [...split, ...others].map((r, i) => ({ ...r, line_no: i + 1 })) };
}

const KIND_LABEL: Record<string, string> = { RENOVATION: 'a Dream Crafter', INHOUSE_RENOVATION: 'a The Conts' };

/** The sub-departments the lines name (SOP 1.1; chew 4 Nov 2026): each sets its line's department; a retired one only
    on the line that already had it (`savedSub`); a unit only on a Rental one. Returns the list for lineProjects. */
export async function lineSubs(sb: any, companyId: number, rows: Array<PvLineRow>, savedSub: (r: PvLineRow) => string | null = () => null): Promise<{ ok: true; list: SubDepartment[] } | { ok: false; status: 400 | 500; body: Record<string, unknown> }> {
  if (!rows.some((r) => r.sub_department_id)) return { ok: true, list: [] };
  const loaded = await loadSubDepartments(sb, companyId);
  if (!loaded.ok) return { ok: false, status: 500, body: { error: 'load_failed', reason: loaded.error } };
  for (const r of rows) {
    if (!r.sub_department_id) continue;
    const s = resolveLineSub(loaded.list, { subDepartmentId: r.sub_department_id }, { saved: savedSub(r) });
    if (!s.ok) return { ok: false, status: 400, body: { error: s.error, message: `Line ${r.line_no} (account ${r.debit_account_code}): ${s.message}` } };
    if (r.unit_id && s.department !== 'rental') return { ok: false, status: 400, body: { error: 'unit_needs_rental', message: `Line ${r.line_no} (account ${r.debit_account_code}): a unit can only be used with the Rental department.` } };
    r.department = s.department;
  }
  return { ok: true, list: loaded.list };
}

/** The units the lines name that are not Property OS units (public.conts_units). */
export async function unknownUnits(sb: any, rows: Array<{ unit_id?: string | null }>): Promise<string[] | { error: string }> {
  const ids = [...new Set(rows.map((r) => r.unit_id).filter((u): u is string => !!u))];
  if (ids.length === 0) return [];
  const { data, error } = await sb.schema('public').from('conts_units').select('id').in('id', ids);
  if (error) return { error: error.message };
  const known = new Set(((data ?? []) as Array<{ id: string }>).map((u) => String(u.id)));
  return ids.filter((u) => !known.has(u));
}

/** The projects the lines name: each must be the company's, and sets its line's department (lineDepartmentOfProject) —
    except on a line whose project is the one it already had (`savedDepartment` gives that line's saved department), which keeps it,
    so opening and saving an older voucher moves nothing between departments. */
export async function lineProjects(sb: any, companyId: number, rows: Array<PvLineRow>, savedDepartment: (r: PvLineRow) => Department | null = () => null, subs: readonly SubDepartment[] = []): Promise<{ ok: true } | { ok: false; status: 400 | 500; body: Record<string, unknown> }> {
  const ids = [...new Set(rows.map((r) => r.project_id).filter((x): x is number => x != null))];
  if (ids.length === 0) return { ok: true };
  const { data, error } = await sb.schema('public').from('projects').select('id, name, funding, internal_department').eq('company_id', companyId).in('id', ids);
  if (error) return { ok: false, status: 500, body: { error: 'load_failed', reason: error.message } };
  const byId = new Map(((data ?? []) as Array<{ id: number; name: string; funding: string | null; internal_department: string | null }>).map((p) => [Number(p.id), p]));
  const missing = ids.find((id) => !byId.has(id));
  if (missing != null) return { ok: false, status: 400, body: { error: 'project_invalid', message: "A project on this voucher is not one of this company's. Choose the project again." } };
  const kinds = rows.some((r) => r.project_id != null && r.sub_department_id) ? await projectRenoKind(sb, companyId, ids) : new Map<number, string>();
  const refuse = (message: string) => ({ ok: false as const, status: 400 as const, body: { error: 'project_mismatch', message } });
  for (const r of rows) {
    if (r.project_id == null) continue;
    const p = byId.get(r.project_id)!;
    /* A line naming its sub-department keeps the department that gives; the project must fit it (SOP 1.1). */
    if (r.sub_department_id) {
      const side = lineDepartmentOfProject(p);
      if (r.department === 'shared') return refuse('A Company line names no project.');
      if (r.department !== side) return refuse(`${p.name} is a ${side === 'rental' ? 'Rental' : 'Renovation'} project.`);
      const fixed = subs.find((x) => x.id === r.sub_department_id)?.fixedKey;
      const want = fixed ? RENO_KIND_OF[fixed] : undefined;
      const kind = kinds.get(r.project_id);
      if (want && side === 'supply' && kind && kind !== want) return refuse(`${p.name} is ${KIND_LABEL[kind]} project.`);
      continue;
    }
    r.department = savedDepartment(r) ?? lineDepartmentOfProject(p);
  }
  return { ok: true };
}

/** Conts (3 Dec 2026): an AP payment may name the unit it pays for instead of a project. Bills that belong to a project
    pay that project (its limit counts them), so a unit on a voucher paying them is refused. */
export function unitOnProjectBills(rows: ReadonlyArray<{ unit_id?: string | null }>, paysBills: boolean, voucherProject: number | null | undefined, split: boolean): Record<string, unknown> | null {
  if (!paysBills || !rows.some((r) => r.unit_id)) return null;
  if (voucherProject == null && !split) return null;
  return { error: 'unit_and_project', message: 'The invoices this voucher pays belong to a project. Leave Unit empty: the payment goes to that project.' };
}

/** A voucher made from a payment request, a claim or a petty cash top-up keeps its lines (each pays what its source
 *  owes, on its project and unit), but finance chooses the account (chew, 7 Dec 2026). The edit must name the same
 *  lines with the same amount, description, unit, project and sub-department; only the accounts may differ. Returns
 *  the accounts that change, or the refusal. A field the edit does not send is unchanged. */
export async function madeFromAccountsOnly(
  sb: any, pvId: string, rows: readonly PvLineRow[], day: string, // eslint-disable-line @typescript-eslint/no-explicit-any -- PostgREST client
): Promise<{ changes: Array<{ lineNo: number; code: string }>; lines: Array<{ line_no: number; debit_account_code: string }> } | { resp: { body: Record<string, unknown>; status: 400 | 409 | 500 } }> {
  const { data, error } = await sb.from('payment_voucher_lines')
    .select('line_no, description, debit_account_code, amount_sen, unit_id, project_id, sub_department_id').eq('pv_id', pvId).order('line_no');
  if (error) return { resp: { body: { error: 'load_failed', reason: error.message }, status: 500 } };
  const had = (data ?? []) as Array<{ line_no: number; description: string | null; debit_account_code: string; amount_sen: number; unit_id: string | null; project_id: number | null; sub_department_id: string | null }>;
  const refuse = { resp: { body: { error: 'lines_fixed', message: 'This voucher was made from a request, a receipt or a petty cash top-up: only each line\'s account can change here. To change anything else, cancel it and make it again from there.' }, status: 409 as const } };
  if (had.length !== rows.length) return refuse;
  const kept = had.map((h, i) => ({ debit_account_code: rows[i]!.debit_account_code, description: h.description, unit_id: h.unit_id }));
  await keepPaid(sb, day, kept);
  const text = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const changes: Array<{ lineNo: number; code: string }> = [];
  for (const [i, r] of rows.entries()) {
    const h = had[i]!, code = kept[i]!.debit_account_code;
    if (Number(h.amount_sen) !== r.amount_sen || text(h.description) !== text(r.description)) return refuse;
    if (r.unit_id !== undefined && (r.unit_id ?? null) !== (h.unit_id ?? null)) return refuse;
    if (r.project_id !== undefined && (r.project_id ?? null) !== (h.project_id == null ? null : Number(h.project_id))) return refuse;
    if (r.sub_department_id !== undefined && (r.sub_department_id ?? null) !== (h.sub_department_id ?? null)) return refuse;
    if (code !== h.debit_account_code) changes.push({ lineNo: Number(h.line_no), code });
  }
  return { changes, lines: had.map((h, i) => ({ line_no: Number(h.line_no), debit_account_code: kept[i]!.debit_account_code })) };
}
/** The unit a line has after an edit: the one it names, else the one it had while it stays a Rental line of no project. */
const unitKept = (r: PvLineRow, had: { unit_id: string | null } | undefined): string | null =>
  (r.unit_id !== undefined ? r.unit_id : r.department === 'rental' && r.project_id == null ? had?.unit_id ?? null : null);

export function buildLines(
  raw: unknown,
): { rows: Array<PvLineRow>; total: number } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'lines_required' };
  const rows: Array<PvLineRow> = [];
  let total = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const line = raw[i] as Record<string, unknown>;
    const debit = (line.debitAccountCode as string | undefined)?.trim();
    const amount = parseAmountSen(line.amountSen);
    if (amount === null) return { error: 'line_amount_invalid' };
    // Conts: the line's department (spec 3.5); none is Supply chain.
    if (line.department != null && !isDepartment(line.department)) return { error: 'department_invalid' };
    /* Conts (chew 2 Nov 2026; plan 2026-11-02-voucher-line-purpose): each line says what it is for — a unit (Rental),
       a project (its department is set from the project by lineProjects) or neither (the department sent). Absent =
       unchanged on an edit. */
    const unitRaw = line.unitId;
    const unitId = unitRaw === undefined ? undefined : unitRaw === null || String(unitRaw).trim() === '' ? null : String(unitRaw).trim();
    const projectRaw = line.projectId;
    const projectId = projectRaw === undefined ? undefined : projectRaw === null || projectRaw === '' ? null : Number(projectRaw);
    if (projectId != null && (!Number.isInteger(projectId) || projectId <= 0)) return { error: 'project_invalid' };
    if (unitId && projectId) return { error: 'unit_and_project' };
    /* SOP 1.1 (chew 4 Nov 2026): the line's sub-department; lineSubs checks it and sets the department. Absent =
       unchanged on an edit. */
    const subRaw = line.subDepartmentId;
    const subId = subRaw === undefined ? undefined : subRaw === null || String(subRaw).trim() === '' ? null : String(subRaw).trim();
    rows.push({
      line_no: i + 1,
      description: (line.description as string | undefined)?.trim() || null,
      debit_account_code: debit ?? '',
      amount_sen: amount,
      department: unitId ? 'rental' : isDepartment(line.department) ? line.department : DEFAULT_DEPARTMENT,
      ...(unitId !== undefined ? { unit_id: unitId } : {}),
      ...(projectId !== undefined ? { project_id: projectId } : {}),
      ...(subId !== undefined ? { sub_department_id: subId } : {}),
    });
    total += amount;
  }
  if (rows.some((r) => !r.debit_account_code)) return { error: 'debit_account_required' };
  return { rows, total };
}

/* ── Normalise + validate the incoming PV→PI allocations (migration 0202) ──── */
export type AllocationRow = { pi_id: string | null; ap_invoice_id: string | null; amount_sen: number };
export function buildAllocations(
  raw: unknown,
): { rows: AllocationRow[]; total: number } | { error: string } {
  if (raw === undefined || raw === null) return { rows: [], total: 0 };
  if (!Array.isArray(raw)) return { error: 'allocations_invalid' };
  const rows: AllocationRow[] = [];
  let total = 0;
  for (const a of raw) {
    const row = a as Record<string, unknown>;
    /* One target per row: a purchase invoice (stock) OR an AP invoice (the
       non-stock supplier bill — owner 2026-09-06, both listed side by side on
       the AP Payment). Naming both, or neither, is refused. */
    const piId = (row.piId as string | undefined)?.trim() || null;
    const apInvoiceId = (row.apInvoiceId as string | undefined)?.trim() || null;
    /* Same reason as buildLines: a negative allocation used to clamp to 0 and
       then get skipped by the `<= 0` continue below, so "apply -RM 500 to this
       PI" silently applied nothing while the voucher still posted. */
    const amount = parseAmountSen(row.amountSen);
    if (!piId && !apInvoiceId) return { error: 'allocation_pi_required' };
    if (piId && apInvoiceId) return { error: 'allocation_two_targets' };
    if (amount === null) return { error: 'allocation_amount_invalid' };
    if (amount === 0) continue; // an explicit zero settles nothing — drop the row
    rows.push({ pi_id: piId, ap_invoice_id: apInvoiceId, amount_sen: amount });
    total += amount;
  }
  return { rows, total };
}

const piIdsOf = (rows: AllocationRow[]): string[] => rows.flatMap((r) => (r.pi_id ? [r.pi_id] : []));
const apInvoiceIdsOf = (rows: AllocationRow[]): string[] => rows.flatMap((r) => (r.ap_invoice_id ? [r.ap_invoice_id] : []));

/* settlePiPaidSen moved to lib/pi-settlement, where the clamp that stops two
   vouchers over-paying one invoice lives next to the SQL function that enforces
   it. It used to live here as an optimistic loop whose cap (total − paid) was
   read in the CALLER, one round trip before the write — see the header of
   src/db/migrations-pg/0147_scm_settle_pi_paid_centi.sql for how that
   over-pays. */

/* ── The allocation's pi_id is CALLER-SUPPLIED, so it is checked here ────────
   An allocation row is stamped with the ACTIVE company (stampCompany, below),
   but `piId` arrives in the request body and nothing verified that the invoice
   it names is this company's. Post the voucher and settlePiPaidSen moves that
   invoice's paid_sen and status by id alone — the service-role client bypasses
   RLS (mig 0061 enabled it with NO policies) — so a company-A voucher marked a
   company-B supplier invoice PARTIALLY_PAID / PAID, and the FX-adoption branch
   further down POST /:id/post could then rewrite that invoice's exchange_rate
   and re-cost the GRN behind it. Company B sees an invoice settle with no
   voucher of its own to explain it.

   Checked where the id ENTERS, not at post time: nothing has been written yet,
   so the operator gets a straight refusal instead of a voucher that silently
   settles nothing. scm.purchase_invoices.company_id is NOT NULL (mig 0083), so
   this filter is exact — an invoice of this company can never fail it.

   FAILS CLOSED on a read error: absence is what REFUSES here, so folding a blip
   into "all present" would authorise exactly the write this guard exists to
   stop. Returns the offending ids. */
async function allocationPisOutsideCompany(
  sb: any,
  c: any,
  piIds: string[],
): Promise<string[]> {
  const ids = [...new Set(piIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const { data, error } = await scopeToCompany(
    sb.from('purchase_invoices').select('id').in('id', ids), c,
  );
  if (error) return ids;
  const seen = new Set(((data ?? []) as Array<{ id: string }>).map((r) => r.id));
  return ids.filter((id) => !seen.has(id));
}

const ALLOCATION_NOT_THIS_COMPANY = (ids: string[]) => ({
  error: 'allocation_not_in_company',
  message: 'One of the invoices this voucher applies to is not available in the company you are working in.',
  purchaseInvoiceIds: ids.slice(0, 20),
});

/* The AP-invoice twin of the guard above — same reason, same fail-closed
   shape: an AP invoice id arrives in the body and settles by id alone. It
   also refuses a bill that is not live (DRAFT / CANCELLED cannot be paid). */
async function allocationApInvoicesOutsideCompany(
  sb: any,
  c: any,
  ids0: string[],
): Promise<string[]> {
  const ids = [...new Set(ids0.filter(Boolean))];
  if (ids.length === 0) return [];
  const { data, error } = await scopeToCompany(
    sb.from('ap_invoices').select('id, status').in('id', ids), c,
  );
  if (error) return ids;
  const live = new Set(((data ?? []) as Array<{ id: string; status: string }>)
    .filter((r) => r.status !== 'DRAFT' && r.status !== 'CANCELLED')
    .map((r) => r.id));
  return ids.filter((id) => !live.has(id));
}

/* ── A HELD INVOICE IS NOT PAYABLE (owner, 2026-08-21: "PI also hold") ───────
   ON_HOLD arrived on scm.purchase_invoice_status with migration 0320, for the
   disputed supplier bill that must not go out while it is being queried.

   THIS ONE HAD TO BE WRITTEN, and the other two holds did not — worth knowing,
   because it says where to look when a fourth is added. A PO on hold is not
   receivable because grns.ts filters receivable POs through an ALLOW-list; a
   GRN on hold cannot be invoiced because the billable-GRN read is
   `.eq('status','POSTED')`. Both blocks came for free. The settle path reads
   invoices BY ID and had no status gate at all, so a held invoice would have
   been paid exactly as before.

   Checked where the id ENTERS, beside the company guard, for the same reason
   that one gives: nothing has been written yet, so the operator gets a straight
   refusal rather than a voucher that quietly pays a bill somebody stopped.

   FAILS CLOSED on a read error — absence is what refuses here, so folding a
   blip into "none are held" would authorise the write this exists to stop.

   IT READS THE MARKER SINCE MIG 0324. The hold is no longer a status, so a held
   invoice reads POSTED or PARTIALLY_PAID here and the old `status === 'ON_HOLD'`
   test would have matched nothing, for ever, while still looking like a guard.
   `isDocumentHeld` checks the flag AND the retired label, so a legacy row is
   still caught. Selecting `on_hold` is half the fix: an unselected column reads
   `undefined`, which is not held, which is the permissive answer. */
async function allocationPisOnHold(
  sb: any,
  c: any,
  piIds: string[],
): Promise<string[]> {
  const ids = [...new Set(piIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const { data, error } = await scopeToCompany(
    sb.from('purchase_invoices').select('id, status, on_hold').in('id', ids), c,
  );
  if (error) return ids;
  return ((data ?? []) as Array<{ id: string; status: string | null; on_hold: boolean | null }>)
    .filter((r) => isDocumentHeld(r))
    .map((r) => r.id);
}

const ALLOCATION_ON_HOLD = (ids: string[]) => ({
  error: 'allocation_on_hold',
  message: 'One of the invoices this voucher pays is on hold. Take it off hold first.',
  purchaseInvoiceIds: ids.slice(0, 20),
});


/* ────────────────────────────────────────────────────────────────────────
   List / get
   ──────────────────────────────────────────────────────────────────────── */

/* GET / — the list. Each row also says what remains of its ADVANCE (owner
   2026-09-06: 如果这个 prepay 还没有 knock off 单,在 listing 要特别显示):
   acc_supplier_advances for the page's vouchers, remaining = amount − applied,
   only when > 0 — the list paints those rows and offers a chip for them.

   The PRESENCE of `page` switches server paging on (page 0-based, pageSize
   default 50, capped 100) and returns `total`; `export=1` reads the SAME filters
   with no page, for the list's Export. Without either, the query is the legacy
   500-row read other callers rely on. */
type PvListFilterable = {
  eq(col: string, val: unknown): PvListFilterable;
  is(col: string, val: null): PvListFilterable;
  not(col: string, op: string, val: null): PvListFilterable;
  in(col: string, vals: string[]): PvListFilterable;
  or(filters: string): PvListFilterable;
  gte(col: string, val: string): PvListFilterable;
  lte(col: string, val: string): PvListFilterable;
  order(col: string, opts: { ascending: boolean }): PvListFilterable;
  range(from: number, to: number): PvListFilterable;
};

type PvCtx = Context<{ Bindings: Env; Variables: Variables }>;
type PvSupabase = PvCtx['var']['supabase'];

type PvListFilters = {
  chip: string;
  q: string;
  from: string | null;
  to: string | null;
  paidFrom: string[];
  sort: string | null;
  /** Payments or Utility bills (finance, 11 Dec 2026); null is both. */
  group: 'payments' | 'utilities' | null;
  /** Only the vouchers still to pay that fall due on this day; the chip and group then do not apply. */
  due: string | null;
  /** Only the vouchers still to pay that fell due before this day (overdue); as `due`, the chip and group do not apply. */
  overdue: string | null;
  /** Only the vouchers still to pay due in the few days after this day (Due soon). */
  soon: string | null;
};

type PvAdvanceRow = { pv_id: string; amount_sen: number; applied_sen: number };

const PV_SORT_COLS = new Set(['pv_number', 'voucher_date', 'total_sen', 'credit_account_code', 'payee_name', 'status']);
const PV_LIST_PAGE_SIZE_DEFAULT = 50;
/* 1000: the list's "All" (finance, 8 Dec 2026), one read of the database's own row cap. */
const PV_LIST_PAGE_SIZE_MAX = 1000;
const PV_LIST_EXPORT_CHUNK = 1000;
const PV_LIST_EXPORT_MAX_ROWS = 10_000;
const PV_ENRICH_CHUNK = 200;
const PV_NO_MATCH_ID = '00000000-0000-0000-0000-000000000000';
const PV_ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function readPvListFilters(query: (key: string) => string | undefined): PvListFilters {
  let paidFrom: string[] = [];
  try {
    const parsed = JSON.parse(query('paidFrom') || '[]') as unknown;
    if (Array.isArray(parsed)) paidFrom = parsed.filter((v): v is string => typeof v === 'string' && v.length > 0);
  } catch {
    paidFrom = [];
  }
  return {
    chip: query('chip') || 'all',
    q: escapeForOr(query('q') ?? ''),
    from: PV_ISO_DATE.test(query('from') ?? '') ? (query('from') ?? null) : null,
    to: PV_ISO_DATE.test(query('to') ?? '') ? (query('to') ?? null) : null,
    paidFrom,
    sort: query('sort') || null,
    group: query('group') === 'utilities' ? 'utilities' : query('group') === 'payments' ? 'payments' : null,
    due: PV_ISO_DATE.test(query('due') ?? '') ? (query('due') ?? null) : null,
    overdue: PV_ISO_DATE.test(query('overdue') ?? '') && !PV_ISO_DATE.test(query('due') ?? '') ? (query('overdue') ?? null) : null,
    soon: PV_ISO_DATE.test(query('soon') ?? '') && !PV_ISO_DATE.test(query('due') ?? '') && !PV_ISO_DATE.test(query('overdue') ?? '') ? (query('soon') ?? null) : null,
  };
}

/* The chip's meaning is the page's own (PaymentVouchers.tsx chipMatches): Prepared and Checked are DRAFTs wearing marks. */
function filterPvList(q: PvListFilterable, f: PvListFilters, advancePvIds: string[], supplierIds: string[], matchedPvIds: string[] = [], dueIds: string[] = []): PvListFilterable {
  let out = q;
  const dueOnly = f.due != null || f.overdue != null || f.soon != null;
  if (dueOnly) out = out.in('id', dueIds.length > 0 ? dueIds : [PV_NO_MATCH_ID]);
  switch (dueOnly ? 'all' : f.chip) {
    case 'all': break;
    case 'DRAFT': out = out.eq('status', 'DRAFT').is('submitted_at', null); break;
    case 'PREPARED': out = out.eq('status', 'DRAFT').not('submitted_at', 'is', null).is('checked_at', null); break;
    case 'CHECKED': out = out.eq('status', 'DRAFT').not('checked_at', 'is', null); break;
    case 'ADVANCE': out = out.in('id', advancePvIds.length > 0 ? advancePvIds : [PV_NO_MATCH_ID]); break;
    default: out = out.eq('status', f.chip);
  }
  if (f.q) {
    out = out.or([
      `pv_number.ilike.%${f.q}%`, `payee_name.ilike.%${f.q}%`, `credit_account_code.ilike.%${f.q}%`,
      ...(supplierIds.length > 0 ? [`supplier_id.in.(${supplierIds.join(',')})`] : []),
      /* What it pays: a request or claim number, a requester, a unit or project (pvIdsMatching). */
      ...(matchedPvIds.length > 0 ? [`id.in.(${matchedPvIds.join(',')})`] : []),
      ...(PV_ISO_DATE.test(f.q) ? [`voucher_date.eq.${f.q}`] : []),
    ].join(','));
  }
  if (f.from) out = out.gte('voucher_date', f.from);
  if (f.to) out = out.lte('voucher_date', f.to);
  if (f.paidFrom.length > 0) out = out.in('credit_account_code', f.paidFrom);
  const [rawCol = 'voucher_date', rawDir] = (f.sort ?? 'voucher_date:desc').split(':');
  const sortCol = PV_SORT_COLS.has(rawCol) ? rawCol : 'voucher_date';
  const ascending = rawDir === 'asc';
  return out.order(sortCol, { ascending }).order('id', { ascending });
}

/* Voucher ids whose advance still has money left: the amount − applied test cannot be written as a PostgREST filter. */
async function openAdvancePvIds(sb: PvSupabase, c: PvCtx): Promise<{ ids: string[]; error: string | null }> {
  const remaining = new Map<string, number>();
  for (let from = 0; ; from += PV_LIST_EXPORT_CHUNK) {
    const { data, error } = await scopeToCompany(
      sb.from('acc_supplier_advances').select('pv_id, amount_sen, applied_sen').order('pv_id').range(from, from + PV_LIST_EXPORT_CHUNK - 1), c,
    );
    if (error) return { ids: [], error: error.message };
    const batch = data as PvAdvanceRow[];
    for (const a of batch) remaining.set(a.pv_id, (remaining.get(a.pv_id) ?? 0) + Number(a.amount_sen) - Number(a.applied_sen));
    if (batch.length < PV_LIST_EXPORT_CHUNK) break;
  }
  return { ids: [...remaining].filter(([, left]) => left > 0).map(([pvId]) => pvId), error: null };
}

async function supplierIdsByName(sb: PvSupabase, term: string): Promise<{ ids: string[]; error: string | null }> {
  if (!term) return { ids: [], error: null };
  const { data, error } = await sb.from('suppliers').select('id').ilike('name', `%${term}%`).limit(500);
  if (error) return { ids: [], error: error.message };
  return { ids: (data as Array<{ id: string }>).map((r) => r.id), error: null };
}

async function enrichPvRows(sb: PvSupabase, c: PvCtx, rows: Array<Record<string, unknown> & { id: string }>): Promise<{ rows: Array<Record<string, unknown>>; error: string | null }> {
  const remaining = new Map<string, number>();
  const banks = new Map<string, PayeeBank>();
  for (let at = 0; at < rows.length; at += PV_ENRICH_CHUNK) {
    const chunk = rows.slice(at, at + PV_ENRICH_CHUNK);
    const { data: adv, error: advErr } = await scopeToCompany(
      sb.from('acc_supplier_advances').select('pv_id, amount_sen, applied_sen').in('pv_id', chunk.map((r) => r.id)), c,
    );
    if (advErr) return { rows: [], error: advErr.message };
    for (const a of adv as PvAdvanceRow[]) {
      const left = Number(a.amount_sen) - Number(a.applied_sen);
      if (left > 0) remaining.set(a.pv_id, (remaining.get(a.pv_id) ?? 0) + left);
    }
    for (const [id, bank] of await payeeBanksOf(sb, activeCompanyId(c) ?? null, chunk)) banks.set(id, bank);
  }
  const targets = await voucherSources(sb, c, rows);
  return { rows: rows.map((r) => ({ ...r, advance_remaining_sen: remaining.get(r.id) ?? 0, payee_bank: banks.get(r.id) ?? null, targets: targets.get(r.id)?.targets ?? [], wanted_on: targets.get(r.id)?.wantedOn ?? null, requesters: targets.get(r.id)?.requesters ?? [], requester_emails: targets.get(r.id)?.requesterEmails ?? [] })), error: null };
}

async function listPaymentVouchersFiltered(c: PvCtx, paginate: boolean): Promise<Response> {
  const sb = c.get('supabase');
  const filters = readPvListFilters((k) => c.req.query(k));
  const noIds = Promise.resolve({ ids: [] as string[], error: null as string | null });
  const [advances, suppliers, matched, due, utilities] = await Promise.all([
    filters.chip === 'ADVANCE' && !filters.due && !filters.overdue && !filters.soon ? openAdvancePvIds(sb, c) : noIds,
    supplierIdsByName(sb, filters.q),
    filters.q ? pvIdsMatching(sb, c, c.req.query('q') ?? '') : Promise.resolve([] as string[]),
    filters.due ? pvIdsDueOn(sb, c, filters.due) : filters.overdue ? pvIdsOverdue(sb, c, filters.overdue) : filters.soon ? pvIdsDueSoon(sb, c, filters.soon) : noIds,
    filters.group && !filters.due && !filters.overdue && !filters.soon ? utilityPvIds(sb, c) : Promise.resolve({ ids: null as Set<string> | null, error: null as string | null }),
  ]);
  const loadError = advances.error ?? suppliers.error ?? due.error ?? utilities.error;
  if (loadError) return c.json({ error: 'load_failed', reason: loadError }, 500);
  const base = (select: string = PV_LIST_SELECT) => filterPvList(
    scopeToCompany(sb.from('payment_vouchers').select(select, { count: 'exact' }) as unknown as PvListFilterable, c),
    filters, advances.ids, suppliers.ids, matched, due.ids,
  );
  /* Payments or Utility bills (finance, 11 Dec 2026: "the utilities payments are too many"). Which vouchers pay
     utilities is worked out (utilityPvIds), so the split is made on the ids the other filters match, and the page cut
     after it. Both tabs' counts ride along. */
  const utilityIds = utilities.ids;
  const inGroup = (id: string): boolean => utilityIds == null || (filters.group === 'utilities') === utilityIds.has(id);
  const groupCounts = (ids: readonly string[]) => (utilityIds == null ? undefined : {
    payments: ids.filter((id) => !utilityIds.has(id)).length, utilities: ids.filter((id) => utilityIds.has(id)).length,
  });
  /* A column the list works out (Requester, Unit / Project, Wanted by, Bank Account) sorts the whole list here, not the
     page shown (finance, 7 Dec 2026). */
  const [sortKey = '', sortDir] = (filters.sort ?? '').split(':');
  const computedSort = PV_COMPUTED_SORT_COLS.has(sortKey) ? { key: sortKey, ascending: sortDir === 'asc' } : null;
  const readAll = async (): Promise<{ rows: Array<Record<string, unknown> & { id: string }>; error: string | null }> => {
    const all: Array<Record<string, unknown> & { id: string }> = [];
    for (let from = 0; from < PV_LIST_EXPORT_MAX_ROWS; from += PV_LIST_EXPORT_CHUNK) {
      const { data, error } = await base().range(from, from + PV_LIST_EXPORT_CHUNK - 1) as unknown as { data: Array<Record<string, unknown> & { id: string }> | null; error: { message: string } | null };
      if (error) return { rows: [], error: error.message };
      all.push(...(data ?? []));
      if ((data?.length ?? 0) < PV_LIST_EXPORT_CHUNK) break;
    }
    return { rows: all, error: null };
  };

  if (paginate) {
    const page = Math.max(0, Math.trunc(Number(c.req.query('page'))) || 0);
    const sizeRaw = Number(c.req.query('pageSize'));
    const pageSize = Number.isFinite(sizeRaw) && sizeRaw > 0 ? Math.min(PV_LIST_PAGE_SIZE_MAX, Math.max(1, Math.trunc(sizeRaw))) : PV_LIST_PAGE_SIZE_DEFAULT;
    if (computedSort) {
      const read = await readAll();
      if (read.error) return c.json({ error: 'load_failed', reason: read.error }, 500);
      const enrichedAll = await enrichPvRows(sb, c, read.rows.filter((r) => inGroup(r.id)));
      if (enrichedAll.error) return c.json({ error: 'load_failed', reason: enrichedAll.error }, 500);
      const sorted = sortByComputed(enrichedAll.rows, computedSort.key, computedSort.ascending);
      return c.json({ paymentVouchers: sorted.slice(page * pageSize, page * pageSize + pageSize), total: sorted.length, page, pageSize, groupCounts: groupCounts(read.rows.map((r) => r.id)) });
    }
    if (utilityIds != null) {
      /* The ids in list order, split, then the page's rows read whole. */
      const allIds: string[] = [];
      for (let from = 0; from < PV_LIST_EXPORT_MAX_ROWS; from += PV_LIST_EXPORT_CHUNK) {
        const { data, error } = await base('id').range(from, from + PV_LIST_EXPORT_CHUNK - 1) as unknown as { data: Array<{ id: string }> | null; error: { message: string } | null };
        if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
        allIds.push(...(data ?? []).map((r) => String(r.id)));
        if ((data?.length ?? 0) < PV_LIST_EXPORT_CHUNK) break;
      }
      const mine = allIds.filter(inGroup);
      const pageIds = mine.slice(page * pageSize, page * pageSize + pageSize);
      let pageRows: Array<Record<string, unknown> & { id: string }> = [];
      if (pageIds.length > 0) {
        const { data, error } = await scopeToCompany(sb.from('payment_vouchers').select(PV_LIST_SELECT), c).in('id', pageIds) as unknown as { data: Array<Record<string, unknown> & { id: string }> | null; error: { message: string } | null };
        if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
        const at = new Map(pageIds.map((id, i) => [id, i]));
        pageRows = [...(data ?? [])].sort((a, b) => (at.get(String(a.id)) ?? 0) - (at.get(String(b.id)) ?? 0));
      }
      const enrichedPage = await enrichPvRows(sb, c, pageRows);
      if (enrichedPage.error) return c.json({ error: 'load_failed', reason: enrichedPage.error }, 500);
      return c.json({ paymentVouchers: enrichedPage.rows, total: mine.length, page, pageSize, groupCounts: groupCounts(allIds) });
    }
    const { data, error, count } = await base().range(page * pageSize, page * pageSize + pageSize - 1) as unknown as { data: Array<Record<string, unknown> & { id: string }> | null; error: { message: string } | null; count: number | null };
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    const enriched = await enrichPvRows(sb, c, data ?? []);
    if (enriched.error) return c.json({ error: 'load_failed', reason: enriched.error }, 500);
    return c.json({ paymentVouchers: enriched.rows, total: count ?? (data?.length ?? 0), page, pageSize });
  }

  const read = await readAll();
  if (read.error) return c.json({ error: 'load_failed', reason: read.error }, 500);
  const all = read.rows.filter((r) => inGroup(r.id));
  const enriched = await enrichPvRows(sb, c, all);
  if (enriched.error) return c.json({ error: 'load_failed', reason: enriched.error }, 500);
  const exported = computedSort ? sortByComputed(enriched.rows, computedSort.key, computedSort.ascending) : enriched.rows;
  return c.json({ paymentVouchers: exported, truncated: read.rows.length >= PV_LIST_EXPORT_MAX_ROWS });
}

export const listPaymentVouchersHandler = async (c: any): Promise<Response> => {
  const pageRaw = c.req.query('page');
  if ((pageRaw !== undefined && pageRaw !== '') || c.req.query('export') === '1') {
    return listPaymentVouchersFiltered(c, pageRaw !== undefined && pageRaw !== '');
  }
  const sb = c.get('supabase');
  let q = sb.from('payment_vouchers')
    .select(`${HEADER}, supplier:suppliers(id, code, name, bank_name, bank_account_no, bank_account_name)`)
    .order('voucher_date', { ascending: false })
    // Bound the result so PostgREST's default 1000-row cap can't silently
    // truncate the list — matches the PI/SI/DO list convention.
    .limit(500);
  const status = c.req.query('status'); if (status) q = q.eq('status', status);
  q = scopeToCompany(q, c); // multi-company: isolate to the active company
  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const rows = (data ?? []) as Array<Record<string, unknown> & { id: string }>;
  const remaining = new Map<string, number>();
  if (rows.length > 0) {
    const { data: adv, error: advErr } = await scopeToCompany(
      sb.from('acc_supplier_advances').select('pv_id, amount_sen, applied_sen').in('pv_id', rows.map((r) => r.id)), c,
    );
    if (advErr) return c.json({ error: 'load_failed', reason: advErr.message }, 500);
    for (const a of (adv ?? []) as Array<{ pv_id: string; amount_sen: number; applied_sen: number }>) {
      const left = Number(a.amount_sen) - Number(a.applied_sen);
      if (left > 0) remaining.set(a.pv_id, (remaining.get(a.pv_id) ?? 0) + left);
    }
  }
  const [banks, targets] = await Promise.all([payeeBanksOf(sb, activeCompanyId(c) ?? null, rows), voucherSources(sb, c, rows)]);
  return c.json({ paymentVouchers: rows.map((r) => ({ ...r, advance_remaining_sen: remaining.get(r.id) ?? 0, payee_bank: banks.get(r.id) ?? null, targets: targets.get(r.id)?.targets ?? [], wanted_on: targets.get(r.id)?.wantedOn ?? null, requesters: targets.get(r.id)?.requesters ?? [], requester_emails: targets.get(r.id)?.requesterEmails ?? [] })) });
};
paymentVouchers.get('/', listPaymentVouchersHandler);

/** How many vouchers still to pay fall due on a day (finance, 11 Dec 2026: the "Due today" count on the list). */
export const dueOnHandler = async (c: PvCtx): Promise<Response> => {
  const on = c.req.query('on') ?? '';
  if (!PV_ISO_DATE.test(on)) return c.json({ error: 'bad_date' }, 400);
  const [due, overdue, soon] = await Promise.all([pvIdsDueOn(c.get('supabase'), c, on), pvIdsOverdue(c.get('supabase'), c, on), pvIdsDueSoon(c.get('supabase'), c, on)]);
  const error = due.error ?? overdue.error ?? soon.error;
  if (error) return c.json({ error: 'load_failed', reason: error }, 500);
  /* overdue: still to pay, Wanted by before the day (finance, 11 Dec 2026). */
  return c.json({ on, count: due.ids.length, overdue: overdue.ids.length, soon: soon.ids.length, soonDays: PV_DUE_SOON_DAYS });
};
paymentVouchers.get('/due-on', dueOnHandler);

/* PV attachments (0352) — the bill lives with its voucher. Registered BEFORE
   GET /:id so /:id/files never falls into the detail matcher. */
/* print-bundle sits with the other literal paths, BEFORE '/:id'. */
paymentVouchers.post('/print-bundle', printPvBundleHandler);
/* The Payment listing (ported from Houzs): the vouchers to pay, a line each, with the bank each pays into. */
paymentVouchers.get('/listing', paymentListingHandler);
paymentVouchers.get('/refund-source', refundSourceHandler); // the document a Customer Refund refunds (lib/pv-refund.ts)
paymentVouchers.post('/:id/files', uploadPvFileHandler);
paymentVouchers.get('/:id/files', listPvFilesHandler);
paymentVouchers.get('/:id/files/:fileId', streamPvFileHandler);
paymentVouchers.delete('/:id/files/:fileId', deletePvFileHandler);
paymentVouchers.put('/:id/files/order', reorderPvFilesHandler);

paymentVouchers.get('/:id', async (c) => {
  const sb = c.get('supabase');
  const resolved = await resolveDocId(PAYMENT_VOUCHER_DOC, c.req.param('id'), (q) => scopeToCompany(q, c), sb);
  if (!resolved.ok) return c.json(resolved.body, resolved.status);
  const id = resolved.id;
  const [h, i, a] = await Promise.all([
    scopeToCompany(sb.from('payment_vouchers').select(`${HEADER}, supplier:suppliers(id, code, name)`).eq('id', id), c).maybeSingle(),
    scopeToCompany(sb.from('payment_voucher_lines').select(LINE).eq('pv_id', id), c).order('line_no'),
    /* PV→PI settlement (0202) — the PIs this PV applies to, joined for the PI
       number + the live total/paid so the detail page can show "Apply to PI". */
    scopeToCompany(sb.from('pv_allocations')
      .select('id, amount_sen, applied_sen, settled_at, pi:purchase_invoices(id, invoice_number, supplier_invoice_ref, currency, total_sen, paid_sen, status), api:ap_invoices(id, invoice_number, supplier_invoice_ref, currency, total_sen, paid_sen, status)')
      .eq('pv_id', id), c),
  ]);
  if (h.error) return c.json({ error: 'load_failed', reason: h.error.message }, 500);
  if (!h.data) return c.json({ error: 'not_found' }, 404);
  /* Flatten the joined invoice (Supabase returns a to-one FK as an array) —
     a row settles a purchase invoice OR an AP invoice; `kind` says which. */
  type Inv = { id: string; invoice_number: string; supplier_invoice_ref: string | null; currency: string | null; total_sen: number; paid_sen: number; status: string };
  const allocations = ((a.data ?? []) as Array<{
    id: string; amount_sen: number; applied_sen?: number | null; settled_at?: string | null;
    pi: Inv | Inv[] | null;
    api?: Inv | Inv[] | null;
  }>).map((row) => {
    const pi = Array.isArray(row.pi) ? row.pi[0] : row.pi;
    const api = Array.isArray(row.api) ? row.api[0] : row.api;
    const inv = pi ?? api ?? null;
    return {
      id: row.id,
      amountSen: Number(row.amount_sen ?? 0),
      /* What the invoice actually took when the voucher posted (the clamp may refuse part); null until settled. */
      appliedSen: row.settled_at ? Number(row.applied_sen ?? 0) : null,
      kind: pi ? 'PI' : api ? 'API' : null,
      piId: pi?.id ?? null,
      apInvoiceId: api?.id ?? null,
      invoiceNumber: inv?.invoice_number ?? null,
      supplierInvoiceRef: inv?.supplier_invoice_ref ?? null,
      currency: inv?.currency ?? null,
      totalSen: inv ? Number(inv.total_sen ?? 0) : null,
      paidSen: inv ? Number(inv.paid_sen ?? 0) : null,
      status: inv?.status ?? null,
    };
  });
  /* A post or cancel that did not finish (D1/D2, #1126): the page offers the button that finishes it. A posted supplier
     payment with an allocation never settled, or a cancelled voucher still carrying an applied allocation or an
     un-reversed journal. */
  const head = h.data as { status?: string; purpose?: string | null; pv_number?: string; company_id?: number | null };
  const rawAllocs = (a.data ?? []) as Array<{ applied_sen?: number | null; settled_at?: string | null }>;
  let unfinished: 'post' | 'cancel' | null = null;
  if (head.status === 'POSTED' && normalizePurpose(head.purpose ?? null) === 'SUPPLIER_PAYMENT' && rawAllocs.some((r) => !r.settled_at)) unfinished = 'post';
  if (head.status === 'CANCELLED') {
    if (rawAllocs.some((r) => Number(r.applied_sen ?? 0) > 0)) unfinished = 'cancel';
    else if (head.pv_number) {
      let jq = sb.from('journal_entries').select('id').eq('source_type', 'PV').eq('source_doc_no', head.pv_number).or('reversed.is.null,reversed.eq.false');
      if (head.company_id != null) jq = jq.eq('company_id', head.company_id);
      const { data: liveJe } = await jq.limit(1);
      if (((liveJe ?? []) as unknown[]).length > 0) unfinished = 'cancel';
    }
  }
  /* The unit or project each line names, by line id (finance, 11 Dec 2026: printed under the line's description), as
     the list's Unit / Project column names them. Best effort: a failed read prints none. */
  const lineRows = (i.data ?? []) as Array<{ id: string; unit_id?: string | null; project_id?: number | string | null; payment_request_id?: string | null; staff_receipt_id?: string | null }>;
  const lineTargets: Record<string, string> = {};
  const coId = activeCompanyId(c);
  if (coId != null && lineRows.some((l) => l.unit_id || l.project_id != null)) {
    try {
      const [labelled] = await withTargetLabels(sb, coId, [{ lines: lineRows.map((l) => ({ unitId: l.unit_id ?? null, maintenanceIssueId: null, projectId: l.project_id == null ? null : Number(l.project_id) })) }]);
      labelled!.lines.forEach((l, k) => { if (l.targetLabel) lineTargets[lineRows[k]!.id] = l.targetLabel; });
    } catch (e) {
      console.warn('[payment-vouchers] line units and projects not read:', e instanceof Error ? e.message : e);
    }
  }
  /* The request or claim each line pays, by line id (chew, 17 Dec 2026): on a voucher for several, the page says it on
     each line. Best effort, as above. */
  let paysNo: Record<string, string> = {};
  try { paysNo = await lineSources(sb, lineRows); } catch (e) { console.warn('[payment-vouchers] what each line pays not read:', e instanceof Error ? e.message : e); }
  return c.json({ paymentVoucher: h.data, lines: i.data ?? [], allocations, unfinished, lineTargets, lineSources: paysNo });
});

/* ────────────────────────────────────────────────────────────────────────
   Create (DRAFT)
   ──────────────────────────────────────────────────────────────────────── */

/* Exported for the same reason postPaymentVoucherHandler and
   cancelPaymentVoucherHandler are: the supabaseAuth bridge cannot run in the
   vitest harness, so the scope test mounts the handler on a bare Hono app. */
/* Paid From must be a money account (bank / cash — the acc_money set Daily
   Bank reads). Returns a Response to send on refusal, null when fine. Fails
   CLOSED on a read error: an unverifiable account does not get to move money. */
const requireMoneyAccount = async (c: any, code: string): Promise<Response | null> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const { data, error } = await scopeToCompanyId(
    sb.from('accounts').select('account_code, account_name, acc_money, is_active').eq('account_code', code),
    co.companyId,
  ).maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'no_such_account', message: `${code} is not an account of this company. Choose an account from the list.` }, 400);
  const a = data as { account_name: string; acc_money: boolean | null; is_active: boolean };
  if (!a.is_active) return c.json({ error: 'account_inactive', message: `${code} ${a.account_name} is inactive.` }, 400);
  if (a.acc_money !== true) {
    return c.json({
      error: 'not_a_money_account',
      message: `${code} ${a.account_name} is not a bank or cash account. Pick one of the accounts shown in Daily Bank.`,
    }, 400);
  }
  return null;
};

/* ── Vendor memory (mig 0341) — 我想要你要有记忆我下次submit 同个类型的invoice
   自动帮我填，选account 等等 (the owner, 2026-09-02).

   Remember what the operator ACTUALLY saved — the payee's casing, the FIRST
   line's expense account, the purpose — keyed by the same normalizeVendor()
   the supplier matcher uses, so the OCR's reading of the next same-vendor
   bill finds it. NOT learned: AP payments (their one line debits the AP
   control, fixed by role — nothing to remember) and model guesses (only a
   human's save teaches). last-saved-wins; times_seen only grows.

   BEST-EFFORT ON PURPOSE: this rides a voucher save that already succeeded,
   and a habit cache must never turn a saved voucher into an error — both
   legs bind their failure and simply skip; the habit is relearned on the
   next save. */
export async function learnVendorMemory(
  sb: any,
  c: any,
  input: {
    payeeName: string | null | undefined;
    purpose: string | null;
    lines: Array<{ line_no: number; debit_account_code: string }>;
    /* 'AP_INVOICE' (routes/ap-invoices.ts create): the BILL's lines carry the
       expense account, so the supplier-payment skip below does not apply —
       the voucher that later pays it is the one with nothing to teach. */
    source?: 'PV' | 'AP_INVOICE';
  },
): Promise<void> {
  const coId = activeCompanyId(c);
  if (coId == null) return;
  if (input.source !== 'AP_INVOICE' && normalizePurpose(input.purpose) === 'SUPPLIER_PAYMENT') return;
  const payee = (input.payeeName ?? '').trim();
  if (!payee) return;
  const key = normalizeVendor(payee);
  if (!key) return;
  const first = [...input.lines].sort((a, b) => a.line_no - b.line_no)[0];
  if (!first?.debit_account_code) return;

  /* try/catch around BOTH legs, not just bound errors: a client that THROWS
     (a rejected fetch, a harness without upsert) must be as skippable as one
     that answers { error } — the voucher this rides on has already saved. */
  try {
    const { data: existing, error: readErr } = await sb
      .from('acc_vendor_memory')
      .select('times_seen')
      .eq('company_id', coId)
      .eq('vendor_key', key)
      .maybeSingle();
    if (readErr) return; // best-effort: an unreadable habit is skipped, not raised

    const { error: writeErr } = await sb.from('acc_vendor_memory').upsert({
      company_id: coId,
      vendor_key: key,
      payee_name: payee,
      debit_account_code: first.debit_account_code,
      purpose: normalizePurpose(input.purpose),
      times_seen: ((existing as { times_seen?: number } | null)?.times_seen ?? 0) + 1,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'company_id,vendor_key' });
    if (writeErr) return; // best-effort: the voucher saved; next save teaches again
  } catch {
    /* best-effort: same rule as the bound errors above. */
  }
}

/* A supplier payment's OWN AP control (400-0000 or 405-0000 by the
   supplier's code) and the other one: what the control lock exempts and
   what the wrong-control door refuses. Nothing when the voucher is not a
   supplier payment or names no supplier; a supplier we cannot read fails
   CLOSED (500), the same way requireLeafAccount does. */
async function supplierOwnControl(
  c: any, purposeRaw: unknown, supplierIdRaw: unknown, refundControl: string | null = null,
): Promise<{ code: string | null; control: string | null; wrong: string | null } | { resp: Response }> {
  const none = { code: null, control: null, wrong: null };
  /* A refund's line is the customer's own control (Conts), which its guard worked out. */
  if (isRefund(purposeRaw)) return { ...none, control: refundControl ?? await refundOwnControl(c.get('supabase'), activeCompanyId(c)) };
  if (normalizePurpose(purposeRaw) !== 'SUPPLIER_PAYMENT' || !supplierIdRaw) return none;
  const coId = activeCompanyId(c);
  if (coId == null) return none;
  const sb = c.get('supabase');
  const { data: sup, error: supErr } = await sb.from('suppliers')
    .select('code, control_account').eq('id', String(supplierIdRaw)).maybeSingle();
  if (supErr) return { resp: c.json({ error: 'load_failed', reason: supErr.message }, 500) };
  const row = sup as { code?: string | null; control_account?: string | null } | null;
  const code = row?.code ?? null;
  if (!code) return none;
  const roles = await resolveRoles(sb, coId);
  /* Conts: the supplier's own control when its record names one, else the 405- rule. */
  const control = apControlOf(roles, { code, control_account: row?.control_account ?? null });
  return { code, control, wrong: control === roles.AP ? roles.AP_OTHER : roles.AP };
}

export const createPaymentVoucherHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.create')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  return createPaymentVoucherCore(c, body);
};
/** The voucher raised from a body already in hand — the door above, and lib/so-money's refund draft (docs/bugs/0927).
    `owners` (Conts): whom it pays, when Paid on the Unit report raises it (conts/owner-payments.ts); never off the wire. */
export const createPaymentVoucherCore = async (c: any, body: Record<string, unknown>, owners: OwnersPaid | null = null) => {
  const payeeName = (body.payeeName as string | undefined)?.trim();
  if (!payeeName) return c.json({ error: 'payee_required' }, 400);
  const creditAccountCode = (body.creditAccountCode as string | undefined)?.trim();
  if (!creditAccountCode) return c.json({ error: 'credit_account_required' }, 400);
  {
    /* Paid From must BE money (owner, 2026-08-30: paid from 应该只能选cash 和
       银行). Guarded here, not just in the picker: a voucher crediting an
       expense account would "pay" without any money leaving. */
    const moneyErr = await requireMoneyAccount(c, creditAccountCode);
    if (moneyErr) return moneyErr;
  }

  /* A Customer Refund's one line is composed by the guard (Dr AR for the amount), never taken from the wire. */
  const refund = isRefund(body.purpose) ? await refundCreateGuard(c, body) : null;
  if (refund && !refund.ok) return refund.resp;
  const built = refund && refund.ok ? { rows: refund.rows, total: refund.total } : buildLines(body.lines);
  if ('error' in built) return c.json({ error: built.error }, 400);
  const voucherDate = dateOrNull(body.voucherDate) ?? todayMyt();
  {
    const bad = await unknownUnits(c.get('supabase'), built.rows as Array<{ unit_id?: string | null }>);
    if (!Array.isArray(bad)) return c.json({ error: 'load_failed', reason: bad.error }, 500);
    if (bad.length > 0) return c.json({ error: 'unit_unknown', message: 'Choose the unit from the list.' }, 400);
    const ls = await lineSubs(c.get('supabase'), activeCompanyId(c) ?? 0, built.rows as Array<PvLineRow>);
    if (!ls.ok) return c.json(ls.body, ls.status);
    const lp = await lineProjects(c.get('supabase'), activeCompanyId(c) ?? 0, built.rows as Array<PvLineRow>, () => null, ls.list);
    if (!lp.ok) return c.json(lp.body, lp.status);
    /* Conts: money for a unit is taken from the account its contract gives (conts/unit-money.ts). */
    await keepPaid(c.get('supabase'), voucherDate, built.rows as Array<PvLineRow>);
  }
  /* A line debiting the SAME account the voucher pays from would post money
     into itself — meaningless for an expense and a self-transfer for the
     internal-transfer shape (GL redesign item 10). Refused at typing time. */
  if (built.rows.some((r) => r.debit_account_code === creditAccountCode)) {
    return c.json({ error: 'same_account', message: 'An account on this voucher is the same as Paid From. Choose a different account.' }, 400);
  }

  /* The AP split (owner 2026-09-03): a 405-x supplier's paper belongs to
     AP_OTHER (405-0000), everyone else's to AP (400-0000) — apControlRole in
     acc/rules.ts is the ONE home. Resolved FIRST because two doors need it:
     the control lock below must let the supplier payment's OWN control line
     through (docs/bugs/0649 — it refused every AP Payment for three days),
     and the wrong-control door refuses the OTHER control. */
  const own = await supplierOwnControl(c, body.purpose, body.supplierId, refund && refund.ok ? refund.arControl : null);
  if ('resp' in own) return own.resp;

  if (own.control != null && own.wrong != null && built.rows.some((r) => r.debit_account_code === own.wrong)) {
    return c.json({
      error: 'wrong_ap_control',
      message: `Supplier ${own.code} is set up under ${own.control}, not ${own.wrong}. Reload the page and make the payment again.`,
    }, 400);
  }
  /* 父户不记账 (owner 2026-09-02) at TYPING time — the GL gate (engine rule 3)
     would refuse the same header at approval, but the operator should hear it
     while the form is still open. The supplier payment's own AP-control line
     is the one line this door does not judge: the system wrote it, and the
     wrong-control door ABOVE is its check — that door runs first, so a line
     on the OTHER control is refused by name, not as a stray control. */
  {
    const coIdForLeaf = activeCompanyId(c);
    if (coIdForLeaf != null) {
      for (const dCode of [...new Set(built.rows.map((r) => r.debit_account_code))]) {
        if (own.control != null && dCode === own.control) continue;
        const leafErr = await requireLeafAccount(c, coIdForLeaf, dCode);
        if (leafErr) return leafErr;
      }
    }
  }

  // PV→PI settlement (migration 0202) — optional allocations + purpose.
  const allocBuilt = buildAllocations(body.allocations);
  if ('error' in allocBuilt) return c.json({ error: allocBuilt.error }, 400);
  const purpose = normalizePurpose(body.purpose);
  // Guard: Σ allocations ≤ PV total (you can't apply more than the voucher pays).
  if (allocBuilt.total > built.total) {
    return c.json({ error: 'allocations_exceed_total', allocated: allocBuilt.total, total: built.total }, 400);
  }

  const sb = c.get('supabase'); const user = c.get('user');

  // Every applied-to invoice must be THIS company's — see allocationPisOutsideCompany.
  {
    const outside = await allocationPisOutsideCompany(sb, c, piIdsOf(allocBuilt.rows));
    if (outside.length > 0) return c.json(ALLOCATION_NOT_THIS_COMPANY(outside), 404);
    const held = await allocationPisOnHold(sb, c, piIdsOf(allocBuilt.rows));
    if (held.length > 0) return c.json(ALLOCATION_ON_HOLD(held), 409);
    const outsideApi = await allocationApInvoicesOutsideCompany(sb, c, apInvoiceIdsOf(allocBuilt.rows));
    if (outsideApi.length > 0) return c.json(ALLOCATION_NOT_THIS_COMPANY(outsideApi), 404);
    const owned = owners ? null : await ownersBillRefusal(sb, activeCompanyId(c) ?? null, apInvoiceIdsOf(allocBuilt.rows));
    if (owned) return c.json(owned.body, owned.status);
    /* Headroom (docs/bugs/0653): what other unposted vouchers already applied
       to these invoices is spoken for. */
    const breach = await allocationHeadroomBreach(sb, c, allocBuilt.rows, null);
    if (breach) return c.json(breach, breach.error === 'load_failed' ? 500 : 409);
  }
  /* Conts (finance phase 1.5; SOP 3.4): the project it pays — named, else its bills' — on every line, for the limit. */
  const vp = await resolveVoucherProject(sb, activeCompanyId(c) ?? 0, body.projectId, { piIds: piIdsOf(allocBuilt.rows), apInvoiceIds: apInvoiceIdsOf(allocBuilt.rows) });
  if (!vp.ok) return c.json(vp.body, vp.status);
  const voucherProject = vp.projectId;
  {
    const clash = unitOnProjectBills(built.rows as Array<PvLineRow>, allocBuilt.rows.length > 0, voucherProject, vp.split);
    if (clash) return c.json(clash, 409);
  }
  /* Bills of two or more projects: its AP line split by project (chew 11 Nov 2026), worked out before anything is written. */
  let lineRows = built.rows as Array<PvLineRow>;
  if (vp.split && allocBuilt.rows.length > 0) {
    const sp = await splitBillLines(sb, activeCompanyId(c) ?? 0, lineRows, own.control, allocBuilt.rows);
    if (!sp.ok) return c.json(sp.body, sp.status);
    lineRows = sp.rows;
  }
  const currency = normalizeCurrency(body.currency);
  /* Migration 0082 — the rate auto-fills from the currency MASTER (rate_to_myr)
     unless the body sends an explicit one; MYR ⇒ 1, a strict no-op. */
  const pvRateRaw = body.exchangeRate !== undefined && body.exchangeRate !== null
    ? body.exchangeRate
    : await masterRateForCurrency(sb, currency);
  const exchangeRate = normalizeExchangeRate(pvRateRaw, currency);

  /* Asked BEFORE the first write, not at the recordEntityAudit call below: that
     one runs after the voucher exists, where "please try again" would be a lie
     the operator acts on. Refusing here is the only point at which nothing has
     yet moved. */
  const pf = await assertAuditWritable(sb, { entityType: 'PAYMENT_VOUCHER', action: 'CREATE', companyId: activeCompanyId(c) });
  if (!pf.ok) return c.json(auditUnavailableBody(), 409);
  /* Conts (chew, 16 Nov 2026): a voucher opened from payment requests or staff claims names, per line, what it pays
     (conts/combined-voucher.ts); checked before anything is written. */
  const claimCo = activeCompanyId(c);
  const claims = claimCo == null ? null : await checkClaimLinks(sb, claimCo, body.claimLinks, built.rows.length);
  if (claims && !claims.ok) return c.json(claims.body, claims.status);

  const { data: header, error: hErr } = await insertWithDocNoRetry<{ id: string; pv_number: string }>(
    () => nextPvDraftNo(sb, c, voucherDate),
    (pvNumber) => sb.from('payment_vouchers').insert({
      company_id:          activeCompanyId(c), // multi-company: stamp the active company
      pv_number:           pvNumber,
      voucher_date:        voucherDate,
      payee_name:          payeeName,
      supplier_id:         (body.supplierId as string | undefined) ?? null,
      credit_account_code: creditAccountCode,
      currency,
      exchange_rate:       exchangeRate,
      purpose,
      notes:               (body.notes as string | undefined) ?? null,
      total_sen:         built.total,
      status:              'DRAFT',
      created_by:          user.id,
      ...(refund && refund.ok ? refund.fields : {}),
      ...(owners ? { owner_month: owners.month, owner_kind: owners.kind } : {}),
    }).select(HEADER).single(),
  );
  if (hErr) return c.json({ error: 'insert_failed', reason: hErr.message }, 500);
  const h = header as unknown as { id: string; pv_number: string };
  const auditActor = c.get('houzsUser');
  /* Compensating delete for the failure paths below — scoped like every other
     PV write when the company is known (it stamped the row one insert ago);
     the fresh unique id carries the delete either way. */
  const rollbackHeader = () => {
    const del = sb.from('payment_vouchers').delete().eq('id', h.id);
    const coId = activeCompanyId(c);
    return coId == null ? del : scopeToCompanyId(del, coId);
  };

  /* A voucher paying bills pays their one project, on every line, or is split over their projects (lineRows). A plain
     voucher's lines keep the project each names; the header's (an older caller) fills the lines that name neither a
     unit nor a project. */
  const paysBills = allocBuilt.rows.length > 0;
  const rowsWithId = lineRows.map((r, i) => ({ ...r, pv_id: h.id, ...(owners ? { owner_statement_id: owners.statementIds[i] ?? null } : {}),
    project_id: paysBills ? (vp.split ? r.project_id ?? null : voucherProject)
      : r.project_id != null ? r.project_id
      : r.unit_id ? null : voucherProject }));
  const { error: lErr } = await sb.from('payment_voucher_lines').insert(stampCompany(rowsWithId, c));
  if (lErr) { await rollbackHeader(); return c.json({ error: 'lines_insert_failed', reason: lErr.message }, 500); }

  // PV→PI settlement links (0202) — persist the allocations (compensating-delete
  // the whole PV on failure). They settle paid_sen only on POST, not here.
  if (allocBuilt.rows.length > 0) {
    const allocRows = allocBuilt.rows.map((r) => ({ ...r, pv_id: h.id }));
    const { error: aErr } = await sb.from('pv_allocations').insert(stampCompany(allocRows, c));
    if (aErr) { await rollbackHeader(); return c.json({ error: 'allocations_insert_failed', reason: aErr.message }, 500); }
  }

  /* Recorded only after every compensating-delete path above is behind us, so
     the log never claims a voucher that was rolled back. */
  await recordEntityAudit(sb, {
    entityType: 'PAYMENT_VOUCHER',
    entityId: h.id,
    entityDocNo: h.pv_number,
    action: 'CREATE',
    actor: auditActor,
    companyId: activeCompanyId(c),
    statusSnapshot: 'DRAFT',
    fieldChanges: compactChanges([
      fieldChange('payeeName', null, payeeName),
      fieldChange('creditAccountCode', null, creditAccountCode),
      fieldChange('purpose', null, purpose),
      fieldChange('currency', null, currency),
      fieldChange('exchangeRate', null, exchangeRate),
      fieldChange('totalSen', null, built.total),
      fieldChange('lineCount', null, built.rows.length),
      fieldChange('allocatedSen', null, allocBuilt.total),
      ...(refund && refund.ok ? [fieldChange('refundSourceDocNo', null, String(refund.fields.refund_source_doc_no))] : []),
    ]),
  });

  /* Conts: each line names the request or claim it pays; a claim taken meanwhile drops this voucher. */
  if (claims?.ok && claims.links.length) {
    const lost = await linkClaimsToVoucher(sb, h.id, claims.links);
    if (lost) {
      await sb.from('payment_vouchers').update({ status: 'CANCELLED', updated_at: new Date().toISOString() }).eq('id', h.id).eq('status', 'DRAFT');
      return c.json({ error: 'already_vouchered', message: lost }, 409);
    }
    /* A handed-in claim is checked by its voucher (chew, 30 Nov 2026), then what finance changed on the form goes back
       to them (chew, 16 Nov 2026). */
    await checkClaimsOnVoucher(sb, h.id, [...new Set(claims.links.map((l) => l.staffReceiptId).filter((x): x is string => !!x))], whoOf(c));
    await syncFromVoucherBestEffort(sb, h.id);
    /* The papers handed in with them come onto the voucher (chew, 16 Nov 2026). */
    if (claimCo != null) {
      await copyPapers(c, sb, claimCo, {
        requestIds: claims.links.map((l) => l.paymentRequestId).filter((x): x is string => !!x),
        receiptIds: claims.links.map((l) => l.staffReceiptId).filter((x): x is string => !!x),
      }, toVoucher(h.id));
    }
  }

  /* Vendor memory (0341) — after every rollback path, so only a voucher that
     actually stands teaches. */
  await learnVendorMemory(sb, c, { payeeName, purpose, lines: built.rows });

  return c.json({ id: h.id, pvNumber: h.pv_number }, 201);
};
paymentVouchers.post('/', createPaymentVoucherHandler);
// Conts: Paid on the Unit report, called by Property OS as the person who pressed it (conts/owner-payments.ts).
paymentVouchers.post('/owners', payOwnersHandler);

/* ────────────────────────────────────────────────────────────────────────
   Update — DRAFT only (a POSTED / CANCELLED voucher is read-only)
   ──────────────────────────────────────────────────────────────────────── */

/* Exported like post/cancel: the vitest harness mounts it on a bare Hono app
   (the phase-3 edit gate is proved in tests/pvApproval.test.ts). */
export const updatePaymentVoucherHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const id = c.req.param('id');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const sb = c.get('supabase');

  /* The FULL header, not just status: this row is the BEFORE half of every
     from->to pair recorded at the end of the handler. Reading it here also
     removes the second round-trip the currency branch used to make. */
  /* Company scope. This was an unscoped `.eq('id', id)`, so a holder of the
     cross-company `scm.payment_voucher.write` permission could edit ANOTHER
     company's DRAFT voucher - payee, amount, currency, lines. The sibling
     cancel handler in this same file already does exactly this and its comment
     names the class ('an unscoped load let one company cancel another's
     voucher'); the PATCH was never aligned. Found 2026-08-13 by a scanner over
     all 632 SCM handlers, then read here before changing anything. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: cur } = await scopeToCompanyId(
    sb.from('payment_vouchers').select(HEADER).eq('id', id), co.companyId,
  ).maybeSingle();
  if (!cur) return c.json({ error: 'not_found' }, 404);
  const before = cur as unknown as Record<string, unknown>;
  if ((before as { status: string }).status !== 'DRAFT') {
    return c.json({ error: 'not_editable', message: 'Only a draft voucher can be edited.' }, 409);
  }
  /* Phase 3: a voucher in the approval cycle is frozen — what was approved is
     what gets paid. Withdraw first; it then needs approval again. */
  const editable = pvCanEdit(before as PvApprovalShape);
  if (!editable.ok) return c.json({ error: editable.error, message: editable.message }, 409);
  /* Conts: each of its lines pays one unit's owner, as the Unit report had it (conts/owner-payments.ts). */
  if (before.owner_month) {
    return c.json({ error: 'pays_owners', message: 'Paid on the Unit report made this voucher, a line for each unit. To change it, cancel it and press Paid there again.' }, 409);
  }

  /* Conts (finance phase 1.5; SOP 3.4): the project it pays, settled before anything is written — named in this edit,
     else the one it named before, checked against the bills it will pay. */
  let voucherProject: number | null | undefined;
  /* A voucher paying bills pays one project on every line; a plain voucher's lines each keep their own
     (plan 2026-11-02-voucher-line-purpose). */
  let paysBills = false;
  /* Bills of two or more projects (chew 11 Nov 2026): the voucher's AP line is split over them, by what it pays each. */
  let splitBills = false;
  let billAllocs: AllocationRow[] = [];
  if (body.projectId !== undefined || body.allocations !== undefined || body.lines !== undefined) {
    const { data: was } = await sb.from('payment_voucher_lines').select('project_id').eq('company_id', co.companyId).eq('pv_id', id).limit(1);
    const before0 = ((was ?? []) as Array<{ project_id: number | null }>)[0]?.project_id ?? null;
    let bills: { piIds: string[]; apInvoiceIds: string[] };
    if (body.allocations !== undefined) {
      const ab = buildAllocations(body.allocations);
      if ('error' in ab) return c.json({ error: ab.error }, 400);
      bills = { piIds: piIdsOf(ab.rows), apInvoiceIds: apInvoiceIdsOf(ab.rows) };
      billAllocs = ab.rows;
      const owned = await ownersBillRefusal(sb, co.companyId, bills.apInvoiceIds);
      if (owned) return c.json(owned.body, owned.status);
    } else {
      const { data: al } = await sb.from('pv_allocations').select('pi_id, ap_invoice_id, amount_sen').eq('company_id', co.companyId).eq('pv_id', id);
      const rows = (al ?? []) as Array<{ pi_id: string | null; ap_invoice_id: string | null; amount_sen: number }>;
      bills = { piIds: rows.map((r) => r.pi_id).filter(Boolean) as string[], apInvoiceIds: rows.map((r) => r.ap_invoice_id).filter(Boolean) as string[] };
      billAllocs = rows.map((r) => ({ pi_id: r.pi_id, ap_invoice_id: r.ap_invoice_id, amount_sen: Number(r.amount_sen ?? 0) }));
    }
    const vp = await resolveVoucherProject(sb, co.companyId, body.projectId !== undefined ? body.projectId : before0, bills);
    if (!vp.ok) return c.json(vp.body, vp.status);
    voucherProject = vp.projectId;
    splitBills = vp.split;
    /* Bills linked while it was a supplier payment no longer decide its lines once it is something else. */
    const purposeNow = normalizePurpose(body.purpose !== undefined ? body.purpose : before.purpose);
    paysBills = purposeNow === 'SUPPLIER_PAYMENT' && bills.piIds.length + bills.apInvoiceIds.length > 0;
  }

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.payeeName !== undefined) {
    const v = String(body.payeeName).trim();
    if (!v) return c.json({ error: 'payee_required' }, 400);
    updates.payee_name = v;
  }
  if (body.creditAccountCode !== undefined) {
    const v = String(body.creditAccountCode).trim();
    if (!v) return c.json({ error: 'credit_account_required' }, 400);
    const moneyErr = await requireMoneyAccount(c, v);
    if (moneyErr) return moneyErr;
    updates.credit_account_code = v;
  }
  /* voucher_date is `date NOT NULL DEFAULT current_date` (mig 0081), and the
     detail form sends this key on every save — cleared, DateField emits "".
     NULL would trade one 500 for another, so a blank is refused by NAME here,
     exactly as payeeName and creditAccountCode above are. */
  if (body.voucherDate !== undefined) {
    const d = dateOrNull(body.voucherDate);
    if (!d) return c.json({ error: 'voucher_date_required' }, 400);
    updates.voucher_date = d;
  }
  if (body.supplierId !== undefined) updates.supplier_id = (body.supplierId as string | null) || null;
  if (body.notes !== undefined) updates.notes = (body.notes as string | null) ?? null;
  // PV→PI settlement (0202) — purpose is editable while DRAFT.
  if (body.purpose !== undefined) updates.purpose = normalizePurpose(body.purpose);

  // Effective currency = the new currency if set, else the stored one — so the
  // exchange_rate stays consistent (MYR-only today → 1).
  let effectiveCurrency: string | undefined = body.currency !== undefined ? normalizeCurrency(body.currency) : undefined;
  if (body.currency !== undefined) updates.currency = effectiveCurrency;
  if (body.exchangeRate !== undefined || updates.currency !== undefined) {
    if (effectiveCurrency === undefined) {
      effectiveCurrency = (before.currency as string | null) ?? 'MYR';
    }
    if (body.exchangeRate !== undefined) {
      updates.exchange_rate = normalizeExchangeRate(body.exchangeRate, effectiveCurrency);
    } else if (String(effectiveCurrency).toUpperCase() === 'MYR') {
      updates.exchange_rate = 1;
    }
  }

  const pf = await assertAuditWritable(sb, { entityType: 'PAYMENT_VOUCHER', entityId: id, action: 'UPDATE', companyId: (before.company_id as number | null) ?? null });
  if (!pf.ok) return c.json(auditUnavailableBody(), 409);

  // Lines (optional) — full replace + recompute total when supplied.
  let newTotal: number | undefined;
  let newLines: Array<{ line_no: number; debit_account_code: string }> | undefined;
  let refundControl: string | null = null;
  if (isRefund(before.purpose) && body.refundAmountSen !== undefined) {
    const re = await refundCreateGuard(c, { refundSourceType: before.refund_source_type, refundSourceDocNo: before.refund_source_doc_no, refundAmountSen: body.refundAmountSen }, id);
    if (!re.ok) return re.resp;
    refundControl = re.arControl;
    body.lines = re.rows.map((r) => ({ description: r.description, debitAccountCode: r.debit_account_code, amountSen: r.amount_sen }));
  } else if (isRefund(before.purpose) && body.lines !== undefined) {
    return c.json({ error: 'refund_lines_fixed', message: 'A refund voucher is filled in by the system. Change the refund amount instead.' }, 400);
  }
  if (body.lines !== undefined) {
    /* Conts: a voucher made from a payment request, a staff receipt or a petty cash top-up keeps the lines it was made
       with (each carries its request line's project and unit, and pays only what is owed). Cancel it and make it again. */
    const { data: made } = await sb.from('payment_vouchers').select('payment_request_id, staff_receipt_id, petty_cash_float_id').eq('id', id).maybeSingle();
    const m = made as { payment_request_id?: string | null; staff_receipt_id?: string | null; petty_cash_float_id?: string | null } | null;
    const built = buildLines(body.lines);
    if ('error' in built) return c.json({ error: built.error }, 400);
    const voucherDay = String(updates.voucher_date ?? before.voucher_date);
    /* Finance chooses the account, not the person who asked (chew, 7 Dec 2026: "the account code is decided by
       finance, not by the submitter"): on such a voucher each line's account may change, and nothing else. */
    if (m?.payment_request_id || m?.staff_receipt_id || m?.petty_cash_float_id) {
      const fixed = await madeFromAccountsOnly(sb, id, built.rows, voucherDay);
      if ('resp' in fixed) return c.json(fixed.resp.body, fixed.resp.status);
      const effective = updates.credit_account_code != null ? String(updates.credit_account_code) : String(before.credit_account_code ?? '');
      if (fixed.changes.some((x) => x.code === effective)) {
        return c.json({ error: 'same_account', message: 'An account on this voucher is the same as Paid From. Choose a different account.' }, 400);
      }
      for (const code of [...new Set(fixed.changes.map((x) => x.code))]) {
        const leafErr = await requireLeafAccount(c, co.companyId, code);
        if (leafErr) return leafErr;
      }
      for (const x of fixed.changes) {
        const { error: aErr } = await sb.from('payment_voucher_lines').update({ debit_account_code: x.code }).eq('pv_id', id).eq('line_no', x.lineNo);
        if (aErr) return c.json({ error: 'lines_update_failed', reason: aErr.message }, 500);
      }
      newLines = fixed.lines;
    } else {
    {
      const bad = await unknownUnits(sb, built.rows);
      if (!Array.isArray(bad)) return c.json({ error: 'load_failed', reason: bad.error }, 500);
      if (bad.length > 0) return c.json({ error: 'unit_unknown', message: 'Choose the unit from the list.' }, 400);
      const { data: oldLines } = await sb.from('payment_voucher_lines').select('line_no, project_id, unit_id, department, sub_department_id').eq('pv_id', id);
      const old = new Map(((oldLines ?? []) as Array<{ line_no: number; project_id: number | null; unit_id: string | null; department: Department; sub_department_id?: string | null }>).map((l) => [Number(l.line_no), l]));
      const ls = await lineSubs(sb, co.companyId, built.rows, (r) => old.get(r.line_no)?.sub_department_id ?? null);
      if (!ls.ok) return c.json(ls.body, ls.status);
      const lp = await lineProjects(sb, co.companyId, built.rows, (r) => { const o = old.get(r.line_no); return o && o.project_id === r.project_id ? o.department : null; }, ls.list);
      if (!lp.ok) return c.json(lp.body, lp.status);
      const clash = unitOnProjectBills(built.rows, paysBills, voucherProject, splitBills);
      if (clash) return c.json(clash, 409);
      await keepPaid(sb, voucherDay, built.rows, (r) => unitKept(r, old.get(r.line_no)));
    }
    /* Same self-debit door as the create path, against the EFFECTIVE Paid
       From (the incoming one when this edit changes it, else the stored). */
    const effectiveCredit = updates.credit_account_code != null
      ? String(updates.credit_account_code)
      : String(before.credit_account_code ?? '');
    if (built.rows.some((r) => r.debit_account_code === effectiveCredit)) {
      return c.json({ error: 'same_account', message: 'An account on this voucher is the same as Paid From. Choose a different account.' }, 400);
    }
    /* 父户不记账 — the same typing-time door the create path holds, BEFORE the
       old lines are deleted, so a refused edit changes nothing — and the same
       exemption for a supplier payment's own AP-control line (docs/bugs/0649),
       against the EFFECTIVE purpose and supplier of this edit. */
    const own = await supplierOwnControl(
      c,
      body.purpose !== undefined ? body.purpose : before.purpose,
      body.supplierId !== undefined ? body.supplierId : before.supplier_id,
      refundControl,
    );
    if ('resp' in own) return own.resp;
    for (const dCode of [...new Set(built.rows.map((r) => r.debit_account_code))]) {
      if (own.control != null && dCode === own.control) continue;
      const leafErr = await requireLeafAccount(c, co.companyId, dCode);
      if (leafErr) return leafErr;
    }
    /* A line the edit does not name a unit or a project for keeps the one it had (by line number): the unit unless it
       is no longer Rental, the project unless it now names a unit. A voucher paying bills pays its one project on every
       line; on a plain voucher a project named in the header (an older caller) fills only lines naming neither. */
    const { data: hadLines, error: hadErr } = await sb.from('payment_voucher_lines').select('line_no, description, amount_sen, unit_id, project_id, department, sub_department_id, payment_request_id, staff_receipt_id').eq('pv_id', id).order('line_no');
    if (hadErr) return c.json({ error: 'load_failed', reason: hadErr.message }, 500);
    const hadRows = (hadLines ?? []) as Array<{ line_no: number; description: string | null; amount_sen: number; unit_id: string | null; project_id: number | null; department: Department; sub_department_id?: string | null; payment_request_id?: string | null; staff_receipt_id?: string | null }>;
    const had = new Map(hadRows.map((l) => [Number(l.line_no), l]));
    /* Conts (0330): the payment request or claim each line pays, through the edit (conts/combined-voucher.ts). */
    const pays = paysBills ? { ok: true as const, links: [] as ClaimLink[] } : linksAfterEdit(hadRows, built.rows, body.claimLinks);
    if (!pays.ok) return c.json(pays.body, 400);
    const keptRows = built.rows.map((r, i) => {
      const unit_id = unitKept(r, had.get(r.line_no));
      const project_id = paysBills ? voucherProject ?? null
        : r.project_id !== undefined ? r.project_id
        : unit_id ? null
        : body.projectId !== undefined ? voucherProject ?? null
        : had.get(r.line_no)?.project_id ?? null;
      /* The sub-department too (SOP 1.1): kept when the edit names none and the line stays in its department. */
      const h0 = had.get(r.line_no);
      const sub_department_id = r.sub_department_id !== undefined ? r.sub_department_id : h0 && h0.department === r.department ? h0.sub_department_id ?? null : null;
      const link = pays.links.at(i);
      return { ...r, unit_id, project_id, sub_department_id, ...(link ? { payment_request_id: link.paymentRequestId, staff_receipt_id: link.staffReceiptId } : {}) };
    });
    /* Bills of two or more projects: the AP line split over them (chew 11 Nov 2026), before the old lines go. */
    let finalRows = keptRows;
    if (paysBills && splitBills) {
      const sp = await splitBillLines(sb, co.companyId, keptRows, own.control, billAllocs);
      if (!sp.ok) return c.json(sp.body, sp.status);
      finalRows = sp.rows;
    }
    // One transaction (review of #1768): the voucher's lines are the new ones or still the old ones, never none.
    const replaced = await replaceRowsInOneTransaction(c, 'payment_voucher_lines', { pv_id: id }, stampCompany(finalRows.map((r) => ({ ...r, pv_id: id })), c));
    if (!replaced.ok) return c.json({ error: 'lines_update_failed', reason: replaced.reason }, 500);
    updates.total_sen = built.total;
    newTotal = built.total;
    newLines = built.rows;
    }
  }

  // Allocations (optional, 0202) — full replace. Σ ≤ the effective PV total.
  if (body.allocations !== undefined) {
    const allocBuilt = buildAllocations(body.allocations);
    if ('error' in allocBuilt) return c.json({ error: allocBuilt.error }, 400);
    /* total_sen is NOT NULL on a row we have already read, so this is the real
       stored total — not a `?? 0` standing in for an unknown one. */
    const total = newTotal ?? Number(before.total_sen);
    if (allocBuilt.total > total) {
      return c.json({ error: 'allocations_exceed_total', allocated: allocBuilt.total, total }, 400);
    }
    /* Same check as the create path, and it has to be here too: a DRAFT edit is
       the other door the caller-supplied pi_id comes through, and it REPLACES
       the whole allocation set. Refused before the delete, so a rejected edit
       cannot leave the voucher with no allocations at all. */
    {
      const outside = await allocationPisOutsideCompany(sb, c, piIdsOf(allocBuilt.rows));
      if (outside.length > 0) return c.json(ALLOCATION_NOT_THIS_COMPANY(outside), 404);
      const held = await allocationPisOnHold(sb, c, piIdsOf(allocBuilt.rows));
      if (held.length > 0) return c.json(ALLOCATION_ON_HOLD(held), 409);
      const outsideApi = await allocationApInvoicesOutsideCompany(sb, c, apInvoiceIdsOf(allocBuilt.rows));
      if (outsideApi.length > 0) return c.json(ALLOCATION_NOT_THIS_COMPANY(outsideApi), 404);
      /* Headroom (docs/bugs/0653) — this voucher's own rows are excluded by id,
         so re-saving what it already applies is never a breach. */
      const breach = await allocationHeadroomBreach(sb, c, allocBuilt.rows, id);
      if (breach) return c.json(breach, breach.error === 'load_failed' ? 500 : 409);
    }
    // One transaction (review of #1768): the bills it pays are the new set or still the old one, never none.
    const replacedAllocs = await replaceRowsInOneTransaction(c, 'pv_allocations', { pv_id: id }, allocBuilt.rows.length > 0 ? stampCompany(allocBuilt.rows.map((r) => ({ ...r, pv_id: id })), c) : []);
    if (!replacedAllocs.ok) return c.json({ error: 'allocations_update_failed', reason: replacedAllocs.reason }, 500);
  }

  const { data, error } = await sb.from('payment_vouchers').update(updates).eq('id', id).select(HEADER).single();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  /* The header's project on lines the edit did not rewrite: every line of a voucher paying bills; on a plain voucher
     only when the header names one, and only lines naming neither a unit nor a project (a voucher made from a payment
     request or a receipt keeps its lines' own projects). */
  if (voucherProject !== undefined && body.lines === undefined && paysBills && splitBills) {
    /* Bills of two or more projects and no new lines (chew 11 Nov 2026): the lines it has, split again over the bills. */
    const { data: hadRows, error: hrErr } = await sb.from('payment_voucher_lines')
      .select('line_no, description, debit_account_code, amount_sen, department, unit_id, project_id, sub_department_id')
      .eq('company_id', co.companyId).eq('pv_id', id).order('line_no');
    if (hrErr) return c.json({ error: 'load_failed', reason: hrErr.message }, 500);
    const ownNow = await supplierOwnControl(c, body.purpose !== undefined ? body.purpose : before.purpose, body.supplierId !== undefined ? body.supplierId : before.supplier_id);
    if ('resp' in ownNow) return ownNow.resp;
    const sp = await splitBillLines(sb, co.companyId, ((hadRows ?? []) as Array<PvLineRow>).map((r) => ({ ...r, amount_sen: Number(r.amount_sen) })), ownNow.control, billAllocs);
    if (!sp.ok) return c.json(sp.body, sp.status);
    await sb.from('payment_voucher_lines').delete().eq('company_id', co.companyId).eq('pv_id', id);
    const { error: sErr } = await sb.from('payment_voucher_lines').insert(stampCompany(sp.rows.map((r) => ({ ...r, pv_id: id })), c));
    if (sErr) return c.json({ error: 'update_failed', reason: sErr.message }, 500);
  } else if (voucherProject !== undefined && body.lines === undefined && (paysBills || body.projectId !== undefined)) {
    let q = sb.from('payment_voucher_lines').update({ project_id: voucherProject }).eq('company_id', co.companyId).eq('pv_id', id);
    if (!paysBills) q = q.is('unit_id', null).is('project_id', null);
    const { error: pErr } = await q;
    if (pErr) return c.json({ error: 'update_failed', reason: pErr.message }, 500);
  }

  /* Diff the NORMALISED values actually written (updates), not the raw body:
     purpose/currency/exchangeRate are all coerced above, and a log of what the
     client asked for rather than what was stored is a log of the wrong thing. */
  const auditPatch: Record<string, unknown> = {};
  for (const [camel, snake] of PV_AUDIT_FIELDS) {
    if (updates[snake] !== undefined) auditPatch[camel] = updates[snake];
  }
  await recordEntityAudit(sb, {
    entityType: 'PAYMENT_VOUCHER',
    entityId: id,
    entityDocNo: (before.pv_number as string | null) ?? null,
    action: 'UPDATE',
    actor: c.get('houzsUser'),
    companyId: (before.company_id as number | null) ?? null,
    statusSnapshot: (before.status as string | null) ?? null,
    fieldChanges: diffFields(before, auditPatch, PV_AUDIT_FIELDS),
  });

  /* Vendor memory (0341) — an edit that replaced the lines is the operator
     CORRECTING the answer (often the account the last prefill got wrong), the
     strongest signal there is. Effective values, not just the patch: the
     payee/purpose may be unchanged while the account moved. */
  if (newLines !== undefined) {
    await learnVendorMemory(sb, c, {
      payeeName: (updates.payee_name as string | undefined) ?? ((before.payee_name as string | null) ?? null),
      purpose: (updates.purpose as string | undefined) ?? ((before.purpose as string | null) ?? null),
      lines: newLines,
    });
  }

  /* Conts: what finance corrected on the draft goes back to the requests and claims it pays (chew, 16 Nov 2026). */
  await syncFromVoucherBestEffort(sb, id);
  return c.json({ paymentVoucher: data });
};
paymentVouchers.patch('/:id', updatePaymentVoucherHandler);

/* ────────────────────────────────────────────────────────────────────────
   Lines — what each line is for, at any stage (chew, 2 Dec 2026: 我要什么阶段都可以改)
   ──────────────────────────────────────────────────────────────────────── */

type PvEditLine = PvLineRow & { payment_request_id?: string | null; staff_receipt_id?: string | null };
const LINE_FIELDS: Array<[keyof PvEditLine, string]> = [
  ['debit_account_code', 'account'], ['description', 'description'], ['department', 'department'],
  ['sub_department_id', 'subDepartment'], ['project_id', 'project'], ['unit_id', 'unit'],
];
const same = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');
/** Absent = unchanged; null or blank = none. */
const optText = (v: unknown): string | null | undefined => (v === undefined ? undefined : v === null || String(v).trim() === '' ? null : String(v).trim());

/** PATCH /:id/lines — each line's account, description, sub-department (and with it the department), project and unit,
 *  at any stage: draft at any layer (a voucher made from a request, a claim or a top-up too, whose lines the full edit
 *  keeps), approved, or posted (chew, 2 Dec 2026). Never an amount, a line added or removed, the bank, the payee or the
 *  date: the money moved as it was (cancel the voucher for that). A voucher paying supplier bills or refunding a customer
 *  changes only its descriptions: its lines sit on a control account, and the bill booked the cost (change that on the
 *  AP invoice). A voucher whose journal entry is in changes that entry IN PLACE, in one transaction: the same entry and
 *  number (bank reconciliation claims an entry by its number), its lines rebuilt from the voucher's lines as posting
 *  builds them, so the bank is credited the same account and amount, split by department again. An entry that would
 *  come out with other totals is refused. The audit trail keeps each line's before and after. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Hono context, untyped as every handler in this file
export const updatePvLinesHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  if (!Array.isArray(body.lines) || body.lines.length === 0) return c.json({ error: 'lines_required' }, 400);
  const id = c.req.param('id');
  const sb = c.get('supabase');
  const { data: pvRaw } = await scopeToCompanyId(sb.from('payment_vouchers')
    .select(`${HEADER}, supplier:suppliers(code, name, control_account)`).eq('id', id), co.companyId).maybeSingle();
  if (!pvRaw) return c.json(NOT_THIS_COMPANY, 404);
  const pv = pvRaw as unknown as {
    id: string; pv_number: string; voucher_date: string; payee_name: string; credit_account_code: string; exchange_rate: string | number | null;
    status: string; purpose: string | null; company_id: number | null; owner_month?: string | null; supplier: { code: string | null; name: string | null; control_account?: string | null } | null;
  };
  if (pv.status === 'CANCELLED') return c.json({ error: 'cancelled', message: 'This voucher is cancelled.' }, 409);

  const { data: curRaw, error: curErr } = await sb.from('payment_voucher_lines')
    .select('line_no, description, debit_account_code, amount_sen, department, project_id, unit_id, sub_department_id, payment_request_id, staff_receipt_id')
    .eq('pv_id', id).order('line_no');
  if (curErr) return c.json({ error: 'load_failed', reason: curErr.message }, 500);
  const before = ((curRaw ?? []) as PvEditLine[]).map((l) => ({ ...l, line_no: Number(l.line_no), amount_sen: Number(l.amount_sen) }));
  const next = before.map((l) => ({ ...l }));
  const purpose = normalizePurpose(pv.purpose);
  /* A supplier payment's and a refund's lines sit on a control account: only their descriptions change. */
  const descriptionOnly = purpose === 'SUPPLIER_PAYMENT' || purpose === 'CUSTOMER_REFUND';

  for (const raw of body.lines as Array<Record<string, unknown>>) {
    const n = Number(raw.lineNo);
    const at = next.find((l) => l.line_no === n);
    if (!at) return c.json({ error: 'line_unknown', message: `${Number.isInteger(n) ? `Line ${n}` : 'One of the entries'} is not on this voucher. Reload the page and try again.` }, 400);
    if (raw.amountSen !== undefined && parseAmountSen(raw.amountSen) !== at.amount_sen) {
      return c.json({ error: 'amount_fixed', message: `Line ${at.line_no} (account ${at.debit_account_code}): the amount cannot be changed. Cancel the voucher and make a new one to pay another amount.` }, 400);
    }
    if (raw.description !== undefined) at.description = optText(raw.description) ?? null;
    const account = optText(raw.debitAccountCode);
    const sub = optText(raw.subDepartmentId);
    const unit = optText(raw.unitId);
    const projectRaw = raw.projectId;
    const project = projectRaw === undefined ? undefined : projectRaw === null || projectRaw === '' ? null : Number(projectRaw);
    if (project != null && (!Number.isInteger(project) || project <= 0)) return c.json({ error: 'project_invalid' }, 400);
    const moves = (account !== undefined && !same(account, at.debit_account_code)) || (sub !== undefined && !same(sub, at.sub_department_id))
      || (unit !== undefined && !same(unit, at.unit_id)) || (project !== undefined && !same(project, at.project_id));
    if (moves && descriptionOnly) {
      return c.json({ error: 'description_only', message: purpose === 'CUSTOMER_REFUND'
        ? 'A refund line stays on the customer’s account: only its description changes.'
        : 'A supplier payment’s lines stay on the supplier’s account: change the account, project or unit on the bill it pays.' }, 400);
    }
    if (account !== undefined) {
      if (!account) return c.json({ error: 'debit_account_required' }, 400);
      at.debit_account_code = account;
    }
    if (sub !== undefined) at.sub_department_id = sub;
    if (unit !== undefined) at.unit_id = unit;
    if (project !== undefined) at.project_id = project;
    if (at.unit_id && at.project_id != null) return c.json({ error: 'unit_and_project', message: `Line ${at.line_no} (account ${at.debit_account_code}): choose a unit or a project, not both.` }, 400);
    if (at.unit_id) at.department = 'rental';
  }

  if (!descriptionOnly) await keepPaid(sb, String(pv.voucher_date), next);
  const changed = next.filter((l, i) => LINE_FIELDS.some(([k]) => !same(l[k], before[i]![k])));
  if (changed.length === 0) return c.json({ ok: true, changed: 0 });

  if (!descriptionOnly) {
    const bad = await unknownUnits(sb, next);
    if (!Array.isArray(bad)) return c.json({ error: 'load_failed', reason: bad.error }, 500);
    if (bad.length > 0) return c.json({ error: 'unit_unknown', message: 'Choose the unit from the list.' }, 400);
    const was = new Map(before.map((l) => [l.line_no, l]));
    const ls = await lineSubs(sb, co.companyId, next, (r) => was.get(r.line_no)?.sub_department_id ?? null);
    if (!ls.ok) return c.json(ls.body, ls.status);
    const lp = await lineProjects(sb, co.companyId, next, (r) => { const o = was.get(r.line_no); return o && o.project_id === r.project_id ? o.department : null; }, ls.list);
    if (!lp.ok) return c.json(lp.body, lp.status);
    if (next.some((r) => r.debit_account_code === pv.credit_account_code)) {
      return c.json({ error: 'same_account', message: 'An account on this voucher is the same as Paid From. Choose a different account.' }, 400);
    }
    for (const code of [...new Set(changed.map((r) => r.debit_account_code))]) {
      const leafErr = await requireLeafAccount(c, co.companyId, code);
      if (leafErr) return leafErr;
    }
    /* An owner already charged back for a unit (0352, 0363) stays charged for it: a line paying that request or claim
       keeps its unit, and the owner's statement takes the correction. */
    const unitMoved = next.filter((l, i) => !same(l.unit_id, before[i]!.unit_id) && before[i]!.unit_id && (l.payment_request_id || l.staff_receipt_id));
    if (unitMoved.length) {
      const [byReq, byRec] = await Promise.all([
        recoveriesOf(sb, [...new Set(unitMoved.map((l) => l.payment_request_id).filter((x): x is string => !!x))]),
        recoveriesOf(sb, [...new Set(unitMoved.map((l) => l.staff_receipt_id).filter((x): x is string => !!x))], 'receipt'),
      ]);
      for (const l of unitMoved) {
        const old = before.find((b) => b.line_no === l.line_no)!;
        const rec = l.payment_request_id ? byReq.get(l.payment_request_id) : byRec.get(String(l.staff_receipt_id));
        if ((rec ?? []).some((r) => r.charged && r.unitId === old.unit_id)) {
          return c.json({ error: 'unit_charged', message: `Line ${l.line_no} (account ${l.debit_account_code}): the unit's owner was already charged for it. Keep the unit and correct the owner statement instead.` }, 409);
        }
      }
    }
  }

  const pf = await assertAuditWritable(sb, { entityType: 'PAYMENT_VOUCHER', entityId: id, action: 'UPDATE', companyId: pv.company_id ?? null });
  if (!pf.ok) return c.json(auditUnavailableBody(), 409);

  /* The voucher's journal entry, when it is in: posted, or approved and posted halfway. */
  const { data: jes, error: jeErr } = await scopeToCompanyId(sb.from('journal_entries')
    .select('id, je_no, total_debit_sen, total_credit_sen, reversed').eq('source_type', 'PV').eq('source_doc_no', pv.pv_number), co.companyId);
  if (jeErr) return c.json({ error: 'load_failed', reason: jeErr.message }, 500);
  const je = ((jes ?? []) as Array<{ id: string; je_no: string; total_debit_sen: number | null; total_credit_sen: number | null; reversed: boolean | null }>).find((j) => !j.reversed) ?? null;
  let journalRows: Array<Record<string, unknown>> | null = null;
  /* A refund's entry is written from its refund, not its lines' descriptions: it stays as it is. */
  if (je && purpose !== 'CUSTOMER_REFUND') {
    const rawRate = Number(pv.exchange_rate ?? 1);
    const rate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1;
    const debitLegs = next.map((l) => ({ ...l, myrSen: Math.round(Number(l.amount_sen) * rate) }));
    const supplier = pv.supplier ?? { code: null, name: null };
    const companyId = pv.company_id ?? null;
    const apControlCode = purpose === 'SUPPLIER_PAYMENT' && supplier.code ? apControlOf(await resolveRoles(sb, companyId), supplier) : null;
    const rule = pvLines(pv, apControlCode && !pv.owner_month ? await settledDepartmentLegs(sb, companyId, id, debitLegs, apControlCode, rate) : debitLegs, supplier, apControlCode,
      await ownUseOf(sb, companyId, debitLegs.map((l) => l.unit_id)));
    const checked = await validateJournal(sb, { companyId, entryDate: pv.voucher_date, sourceType: 'PV', sourceDocNo: pv.pv_number, narration: '', lines: rule });
    if (!checked.ok) return c.json({ error: 'journal_invalid', message: `The journal entry for this change cannot be posted (${checked.reason ?? checked.status}). Check the accounts and amounts.` }, 400);
    if (Number(je.total_debit_sen ?? checked.totalSen) !== checked.totalSen) {
      return c.json({ error: 'journal_total_changed', message: `This change would alter the total of ${je.je_no}. Nothing was changed.` }, 409);
    }
    journalRows = rule.map((l, i) => ({
      ...(companyId != null ? { company_id: companyId } : {}),
      journal_entry_id: je.id, line_no: i + 1, account_code: l.accountCode, debit_sen: l.debitSen, credit_sen: l.creditSen,
      party_type: l.partyType ?? null, party_code: l.partyCode ?? null, party_name: l.partyName ?? null, notes: l.notes ?? null,
      department: l.department ?? DEFAULT_DEPARTMENT, project_id: l.projectId ?? null,
      ...(l.unitId ? { unit_id: l.unitId } : {}), ...(l.subDepartmentId ? { sub_department_id: l.subDepartmentId } : {}),
    }));
  }
  /* What finance charged owners on the entry's lines (Maintenance spend, Paid by finance) moves to the rebuilt lines,
     so the O2 charges and deductions it made stay as they are (conts/owner-charges-carry.ts). */
  let chargeMoves: ChargeMove[] = [];
  if (journalRows && je) {
    try {
      const carried = await carryOwnerCharges(sb, je.id, journalRows);
      if (!carried.ok) return c.json({ error: 'owner_charged', message: carried.message }, 409);
      journalRows = carried.rows;
      chargeMoves = carried.moves;
    } catch (e) {
      return c.json({ error: 'load_failed', reason: e instanceof Error ? e.message : String(e) }, 500);
    }
  }

  const written = await runScmPgCommand(c, async (tx) => {
    for (const l of changed) {
      const { error } = await tx.from('payment_voucher_lines').update({
        debit_account_code: l.debit_account_code, description: l.description, department: l.department,
        sub_department_id: l.sub_department_id ?? null, project_id: l.project_id ?? null, unit_id: l.unit_id ?? null,
      }).eq('pv_id', id).eq('line_no', l.line_no);
      if (error) return c.json({ error: 'lines_update_failed', reason: error.message }, 500);
    }
    if (journalRows && je) {
      const gone = await tx.from('journal_entry_lines').delete().eq('journal_entry_id', je.id);
      if (gone.error) return c.json({ error: 'journal_update_failed', reason: gone.error.message }, 500);
      const ins = await tx.from('journal_entry_lines').insert(journalRows);
      if (ins.error) return c.json({ error: 'journal_update_failed', reason: ins.error.message }, 500);
      for (const m of chargeMoves) {
        const moved = await tx.from('ledger_owner_charges').update({ line_id: m.to }).eq('line_id', m.from);
        if (moved.error) return c.json({ error: 'journal_update_failed', reason: moved.error.message }, 500);
      }
    }
    return c.json({ ok: true });
  });
  if (!written.ok) return written;

  await recordEntityAudit(sb, {
    entityType: 'PAYMENT_VOUCHER',
    entityId: id,
    entityDocNo: pv.pv_number,
    action: 'UPDATE',
    actor: c.get('houzsUser'),
    companyId: pv.company_id ?? null,
    statusSnapshot: pv.status,
    note: journalRows && je
      ? `Lines changed; journal ${je.je_no} rewritten in place (same entry and number, bank unchanged)${chargeMoves.length ? '; the owner charges on its lines kept on the rebuilt lines' : ''}`
      : 'Lines changed',
    fieldChanges: compactChanges(changed.flatMap((l) => {
      const b = before.find((x) => x.line_no === l.line_no)!;
      return LINE_FIELDS.map(([k, label]) => fieldChange(`line${l.line_no}.${label}`, b[k] ?? null, l[k] ?? null));
    })),
  });
  if (changed.some((l) => !same(l.debit_account_code, before.find((b) => b.line_no === l.line_no)!.debit_account_code))) {
    await learnVendorMemory(sb, c, { payeeName: pv.payee_name, purpose: pv.purpose, lines: next });
  }
  /* A draft's corrections go back to the requests and claims it pays, as the full edit's do (voucher-sync.ts); a paid
     request or claim keeps what it was paid as. */
  await syncFromVoucherBestEffort(sb, id);
  return c.json({ ok: true, changed: changed.length, journal: journalRows && je ? { id: je.id, jeNo: je.je_no, rewritten: true } : null });
};
paymentVouchers.patch('/:id/lines', updatePvLinesHandler);

/* ────────────────────────────────────────────────────────────────────────
   POST /:id/post — write the balanced GL entry, flip DRAFT → POSTED
   ──────────────────────────────────────────────────────────────────────── */

/* Exported for the same reason cancelPaymentVoucherHandler is: the supabaseAuth
   bridge cannot run in the vitest harness, so the tests mount the handler on a bare
   Hono app with a fake PostgREST client (precedent: tests/companyScopeHardening.test.ts). */
export const postPaymentVoucherHandler = async (c: any) => {
  /* The approve key implies the post door — approval IS the posting now
     (owner 2026-09-02: 当approved 了才会进gl), and approvePaymentVoucherHandler
     walks straight in here. The standalone post key still opens it alone. */
  if (!hasHouzsPerm(c, 'scm.payment_voucher.post') && !hasHouzsPerm(c, 'scm.payment_voucher.approve')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const sb = c.get('supabase'); const id = c.req.param('id');

  /* Scoped before the load. POSTING is a write, and the service-role client
     bypasses RLS (mig 0061 enabled it with NO policies), so an app-level
     predicate is the ONLY isolation there is. Everything downstream keys off
     this row — the GL entry is written from pv.pv_number, pv.credit_account_code
     and pv.company_id — so an unscoped load let one company POST another
     company's voucher and stamp a journal entry into that company's ledger. The
     GET at :208 and cancelPaymentVoucherHandler both already scoped it; post is
     the same door and was the one left unlocked.

     Found twice independently — by this audit and by #2086 — which is why the
     merge of the two kept the shared NOT_THIS_COMPANY refusal rather than a
     second bespoke `not_found` shape. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: pvRaw } = await scopeToCompanyId(sb.from('payment_vouchers')
    .select(`${HEADER}, supplier:suppliers(code, name, control_account)`).eq('id', id), co.companyId).maybeSingle();
  if (!pvRaw) return c.json(NOT_THIS_COMPANY, 404);
  const pv = pvRaw as unknown as {
    id: string; pv_number: string; voucher_date: string; payee_name: string;
    credit_account_code: string; total_sen: number; currency: string | null;
    exchange_rate: string | number | null; status: string; purpose: string | null;
    company_id: number | null; owner_month?: string | null;
    supplier: { code: string | null; name: string | null } | null;
  };
  if (pv.status === 'CANCELLED') return c.json({ error: 'cannot_post', message: 'This voucher is cancelled and cannot be posted.' }, 409);

  // Idempotency — an ACTIVE (non-reversed) PV JE already exists? (mirror
  // postPiAccounting). Flip POSTED + echo without re-writing the GL.
  /* The error is READ, not dropped. This is the idempotency check: if the
     query fails, `existingRows` is undefined, `?? []` turns that into "no
     journal entry exists", and the handler goes on to post a SECOND one
     against the same voucher. A failed read must never read as an absence
     when the absence is what authorises the write.

     Scoped as well — a pv_number is unique per company, so an unscoped lookup
     could match the other company's JE and skip a posting that never happened
     here. */
  const { data: existingRows, error: existingErr } = await scopeToCompanyId(sb.from('journal_entries')
    .select('id, je_no, reversed').eq('source_type', 'PV').eq('source_doc_no', pv.pv_number), co.companyId);
  if (existingErr) {
    return c.json({ error: 'post_failed', message: `Could not check whether this voucher is already posted: ${existingErr.message}` }, 500);
  }
  const active = ((existingRows ?? []) as Array<{ id: string; je_no: string; reversed: boolean | null }>).find((r) => !r.reversed);
  if (active) {
    if (pv.status !== 'POSTED') {
      const { error: flipErr } = await scopeToCompanyId(sb.from('payment_vouchers')
        .update({ status: 'POSTED', posted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', id), co.companyId).neq('status', 'CANCELLED');
      if (flipErr) return c.json({ error: 'post_failed', message: `The journal is in, but the voucher could not be marked posted: ${flipErr.message}. Press Post again.` }, 500);
    }
    /* D1 (#1126): a post that died after its journal resumes here. Every step below is idempotent - each allocation
       settles once (settled_at, mig 0355), the advance is UNIQUE per voucher, the refund hooks key on the voucher -
       so pressing Post again finishes what the first press left, instead of answering "already posted" over
       invoices that were never settled. */
    const finished = await finishPostedVoucher(c, sb, pvRaw as Record<string, unknown>, { id, totalSen: Number(pv.total_sen), companyId: pv.company_id ?? null });
    return c.json({ ok: true, alreadyPosted: true, jeNo: active.je_no, jeId: active.id, ...finished });
  }

  /* PHASE 3 GATE — the one door money leaves through. Placed AFTER the
     idempotency echo above: a voucher whose ACTIVE journal entry already
     exists has already paid, and re-posting it must stay an echo whatever
     its approval marks say. A fresh post, though, does not start without a
     recorded yes. */
  const gate = pvCanPost(pv as unknown as PvApprovalShape);
  if (!gate.ok) return c.json({ error: gate.error, message: gate.message }, 409);

  const { data: linesRaw } = await sb.from('payment_voucher_lines')
    .select('line_no, description, debit_account_code, amount_sen, department, project_id, unit_id, sub_department_id').eq('pv_id', id).order('line_no');
  const lines = (linesRaw ?? []) as Array<{ line_no: number; description: string | null; debit_account_code: string; amount_sen: number; department?: Department | null; project_id?: number | null; unit_id?: string | null; sub_department_id?: string | null }>;
  if (lines.length === 0) return c.json({ error: 'no_lines', message: 'This voucher has no entries. Add an entry before posting.' }, 400);

  /* FX conversion AT POST TIME (MYR-only today → rate 1). Each Dr leg =
     round(line.amount * rate); the single Cr leg = Σ of those rounded Dr legs,
     so the JE balances exactly regardless of per-line rounding. */
  const rawRate = Number(pv.exchange_rate ?? 1);
  const rate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1;
  const debitLegs = lines.map((l) => ({ ...l, myrSen: Math.round(Number(l.amount_sen) * rate) }));
  const totalSen = debitLegs.reduce((s, l) => s + l.myrSen, 0);  // MYR amount posted to the GL
  if (totalSen <= 0) return c.json({ error: 'zero_total', message: 'This voucher total is RM 0.00. Type an amount before posting.' }, 400);

  const supplier = pv.supplier ?? { code: null, name: null };
  // Multi-company (mig 0061/0081): the JE + its lines belong to the PV's company.
  const companyId = pv.company_id ?? null;
  /* The supplier's own AP control, for the rule to stamp the supplier on the
     leg that IS the sub-ledger (owner 2026-09-06: Dr 405-H001 / Cr bank — the
     invoice side already stamps its Cr leg). Only a supplier payment has one. */
  const apControlCode = normalizePurpose(pv.purpose) === 'SUPPLIER_PAYMENT' && supplier.code
    ? apControlOf(await resolveRoles(sb, companyId), supplier)
    : null;

  const pf = await assertAuditWritable(sb, { entityType: 'PAYMENT_VOUCHER', entityId: id, action: 'POST', companyId });
  if (!pf.ok) return c.json(auditUnavailableBody(), 409);

  /* Through the ONE gate (acc/engine). rules.pvLines builds the entry — Dr
     each expense/charge line, Cr the header's bank/cash/AP account, payee
     stamped on the credit leg — and the engine owns numbering, validation and
     the write sequence. The scoped already-posted check above stays as the
     handler's own guard (it also heals the PV status flag); the engine's
     internal guard is the second net, and the acc_je_one_active_source index
     is the third. */
  /* The customer's party code: the debtor code when kept, else the header's
     customer_id — the same rule the payment booked with (owner 2026-09-08). */
  const refundPv = pvRaw as { refund_source_type?: string | null; refund_source_doc_no?: string | null; debtor_code?: string | null; customer_id?: string | null };
  /* Conts: a refund debits the customer's own control (scm.debtors), where its money was booked. */
  const refundParty = customerPartyCode(refundPv.debtor_code, refundPv.customer_id);
  let refundArControl = '';
  if (isRefund(pv.purpose)) {
    const dr = await resolveDebtorRoles(sb, companyId, refundParty);
    if (!dr.ok) return dr.noAccount ? c.json({ error: 'customer_no_account', message: dr.error }, 409) : c.json({ error: 'post_failed', reason: dr.error }, 500);
    refundArControl = dr.roles.AR;
  }
  const r = await postJournal(sb, {
    companyId,
    entryDate: pv.voucher_date,
    sourceType: 'PV',
    sourceDocNo: pv.pv_number,
    narration: isRefund(pv.purpose) ? `Customer refund ${pv.pv_number} — ${pv.payee_name} (${refundPv.refund_source_doc_no ?? '?'})` : `Payment voucher ${pv.pv_number} — ${pv.payee_name}`,
    lines: isRefund(pv.purpose)
      ? customerRefundLines({ ...pv, refund_source_doc_no: refundPv.refund_source_doc_no ?? null }, refundArControl, { code: refundParty, name: pv.payee_name }, totalSen)
      : pvLines(pv, apControlCode && !pv.owner_month ? await settledDepartmentLegs(sb, companyId, id, debitLegs, apControlCode, rate) : debitLegs, supplier, apControlCode,
        await ownUseOf(sb, companyId, debitLegs.map((l) => l.unit_id))),
  });
  if (!r.ok) {
    if (r.status === 'before_ledger_start') return c.json({ error: r.reason }, 409);
    if (r.status === 'je_insert_failed') return c.json({ error: 'je_insert_failed', reason: r.reason }, 500);
    if (r.status === 'lines_insert_failed') return c.json({ error: 'lines_insert_failed', reason: r.reason }, 500);
    return c.json({ error: 'post_failed', reason: r.reason ?? r.status }, 500);
  }
  const je = { id: r.jeId, je_no: r.jeNo };

  /* Checked, and the posting stops here on a miss: the journal is in, and Post pressed again resumes through the
     already-posted branch above, which finishes every step below. */
  const { error: flipErr } = await sb.from('payment_vouchers').update({
    status: 'POSTED', posted_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq('id', id).neq('status', 'CANCELLED');
  if (flipErr) {
    return c.json({ error: 'post_failed', message: `Journal ${je.je_no} is in, but the voucher could not be marked posted: ${flipErr.message}. Press Post again to finish.` }, 500);
  }

  /* The money-out event. Recorded here rather than after the PI settlement loop
     below so a settlement hiccup cannot cost us the record that the GL was
     posted — the JE exists from this point regardless. totalSen is the INTEGER
     SEN posted to the ledger. */
  await recordEntityAudit(sb, {
    entityType: 'PAYMENT_VOUCHER',
    entityId: id,
    entityDocNo: pv.pv_number,
    action: 'POST',
    actor: c.get('houzsUser'),
    companyId,
    statusSnapshot: 'POSTED',
    note: `GL entry ${je.je_no}`,
    fieldChanges: compactChanges([
      ...statusChange(pv.status, 'POSTED'),
      fieldChange('jeNo', null, je.je_no),
      fieldChange('creditAccountCode', null, pv.credit_account_code),
      fieldChange('postedTotalSen', null, totalSen),
    ]),
  });

  const finished = await finishPostedVoucher(c, sb, pvRaw as Record<string, unknown>, { id, totalSen: Number(pv.total_sen), companyId, postedTotalSen: totalSen });
  return c.json({ ok: true, jeNo: je.je_no, jeId: je.id, totalSen, ...finished });
};
paymentVouchers.post('/:id/post', postPaymentVoucherHandler);

/* Everything a voucher post does after its journal: the refund's credit, deposit notes and mirror row, the claim
   hooks, each invoice settled, the rate work, and the supplier advance. Shared by a fresh post and by Post pressed
   again on a voucher whose journal is already in, so a post that died part-way is finished, not skipped (D1, #1126).
   Every step is idempotent: allocations settle once (settled_at, mig 0355), the advance is UNIQUE per voucher, and
   the refund and claim hooks key on the voucher. What did not finish is returned as settleErrors, never dropped. */
async function finishPostedVoucher(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Hono context and the PostgREST client are untyped across this route file, as in every handler above
  c: any, sb: any,
  pvRaw: Record<string, unknown>,
  o: { id: string; totalSen: number; companyId: number | null; postedTotalSen?: number },
): Promise<{ advanceSen?: number; overAllocated?: string[]; rateAdopted?: string[]; rateMismatch?: string[]; settleErrors?: string[] }> {
  const id = o.id;
  const companyId = o.companyId;
  const pv = pvRaw as {
    pv_number: string; voucher_date: string; payee_name: string; purpose: string | null; currency: string | null;
    exchange_rate: string | number | null; total_sen: number; company_id: number | null; supplier_id?: string | null;
    refund_source_type?: string | null; refund_source_doc_no?: string | null; debtor_code?: string | null;
  };
  const settleErrors: string[] = [];
  const rawRate = Number(pv.exchange_rate ?? 1);
  const postedTotalSen = o.postedTotalSen ?? Math.round(Number(pv.total_sen) * (Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1));

  if (isRefund(pv.purpose)) {
    await bookRefundCredit(sb, { id, pv_number: pv.pv_number, company_id: companyId, debtor_code: pv.debtor_code ?? null, payee_name: pv.payee_name, total_sen: Number(pv.total_sen) }, 'refund');
    /* The deposit-invoice half of a refund (docs/bugs/0860): a credit note per invoice it draws on. */
    const hook = refundHookInput({ ...pv, id, company_id: companyId }, postedTotalSen, approvalActor(c));
    await refundDepositInvoicesBestEffort(sb, hook);
    /* D14 (#1126): the order's mirror row. Idempotent on the voucher; a miss is said, and Post again writes it. */
    const mirrorErr = await mirrorRefundBestEffort(sb, hook);
    if (mirrorErr) settleErrors.push(mirrorErr);
  }
  /* Conts: a top-up, a staff pay-back or a payment request settles with its voucher (conts/claims-voucher-hooks.ts). */
  await afterVoucherPostedBestEffort(sb, id);

  /* PV→PI settlement (migration 0202) — a SUPPLIER_PAYMENT PV moves each linked invoice's paid_sen at FACE VALUE,
     ONCE per allocation (mig 0355): the database clamps at the invoice's outstanding at write time and stamps what
     it APPLIED on the allocation in the same transaction - a later cancel reverses exactly that figure. FREIGHT /
     OTHER settle nothing. */
  const overAllocated: string[] = [];
  /* "The payment defines the FX rate" (owner, 2026-07-30) — see lib/pv-rate-adoption.
     rateAdopted names the invoices whose un-rated foreign rate this payment filled
     in (and whose GRN was therefore re-costed); rateMismatch names the ones that
     already carried a DIFFERENT deliberate rate and were LEFT ALONE. Both are
     handed back to the caller: they are money facts an operator has to see. */
  const rateAdopted: string[] = [];
  const rateMismatch: string[] = [];
  let allSettled = true;
  if (normalizePurpose(pv.purpose) === 'SUPPLIER_PAYMENT') {
    const { data: allocs, error: allocErr } = await sb.from('pv_allocations')
      .select('id, pi_id, ap_invoice_id, amount_sen, from_advance').eq('pv_id', id);
    if (allocErr) {
      allSettled = false;
      settleErrors.push(`The invoices this voucher pays could not be read, so none was settled: ${allocErr.message}. Press Post again to finish.`);
    }
    for (const a of (allocs ?? []) as Array<{ id: string; pi_id: string | null; ap_invoice_id: string | null; amount_sen: number; from_advance: boolean | null }>) {
      if (a.from_advance === true) continue;
      const settled = await settlePvAllocation(sb, a);
      if (!settled.ok) {
        allSettled = false;
        /* eslint-disable-next-line no-console */
        console.error('[pv-settle] allocation left unsettled:', pv.pv_number, a.id, settled.reason);
        settleErrors.push(`${a.pi_id ? 'Purchase invoice' : 'AP invoice'} ${a.pi_id ?? a.ap_invoice_id} was not settled: ${settled.reason ?? 'unknown error'}. Press Post again to finish.`);
        continue;
      }
      if (settled.alreadySettled) continue;
      const clampedSen = settled.askedSen - settled.appliedSen;
      /* A clamp is a real event: somebody tried to pay a supplier more than the invoice asks for, and the difference
         did NOT go onto the invoice. It stays in AP as this voucher's advance (below) and is handed back here. */
      if (clampedSen > 0) {
        /* eslint-disable-next-line no-console */
        console.error('[pv-settle] allocation exceeded the invoice outstanding — clamped:',
          pv.pv_number, a.pi_id ?? a.ap_invoice_id, 'requested', settled.askedSen, 'applied', settled.appliedSen);
        overAllocated.push(a.ap_invoice_id
          ? `AP invoice ${a.ap_invoice_id}: ${fmtSen(clampedSen)} refused`
          : `${a.pi_id}: asked ${fmtSen(settled.askedSen)}, applied ${fmtSen(settled.appliedSen)}`);
      }
      if (!a.pi_id || a.ap_invoice_id) continue;

      /* ── THE PAYMENT DEFINES THE FX RATE (owner-approved, 2026-07-30) ────────
         The knock-off is the moment the true MYR-per-foreign-unit figure becomes
         known, so it is the moment an un-rated foreign invoice gets its rate and
         its GRN gets re-costed. The whole decision is in planPvRateAdoption, which
         is pure — see lib/pv-rate-adoption.ts for the table and the reasoning.
  
         BEST-EFFORT BY CONTRACT, and this is not a preference. By the time we are
         here the journal entry is committed and the money has left the bank; there
         is no transaction to roll back into and nothing about a costing refresh
         justifies 500-ing a payment that already happened. So every failure below
         is logged and stepped over, exactly as the settle failure above is. */
      if (settled.appliedSen > 0) {
        try {
          const { data: piRaw } = await sb.from('purchase_invoices')
            .select('id, invoice_number, currency, exchange_rate, grn_id').eq('id', a.pi_id).maybeSingle();
          const piRow = piRaw as {
            id: string; invoice_number: string | null; currency: string | null;
            exchange_rate: string | number | null; grn_id: string | null;
          } | null;
          if (piRow) {
            const plan = planPvRateAdoption({
              appliedSen: settled.appliedSen,
              pvCurrency: pv.currency,
              pvExchangeRate: pv.exchange_rate,
              pi: {
                piId: piRow.id,
                docNo: piRow.invoice_number,
                currency: piRow.currency,
                exchangeRate: piRow.exchange_rate,
                grnId: piRow.grn_id,
              },
            });
            const piLabel = piRow.invoice_number ?? a.pi_id;
  
            if (plan.action === 'adopt') {
              const { error: rateErr } = await sb.from('purchase_invoices')
                .update({ exchange_rate: plan.rate, updated_at: new Date().toISOString() })
                .eq('id', a.pi_id);
              if (rateErr) {
                /* eslint-disable-next-line no-console */
                console.error('[pv-fx-rate] rate adoption write failed — invoice left un-rated:',
                  pv.pv_number, 'pi', piLabel, rateErr.message);
              } else {
                rateAdopted.push(`${piLabel}: rate ${plan.oldRate} -> ${plan.rate} (from ${pv.pv_number})`);
                /* Audited against the PURCHASE INVOICE, not the voucher: the invoice
                   is the row that changed, so this is where "who changed this PI's
                   rate and on what evidence" belongs. The note carries the voucher
                   number — the evidence itself. NOTE: the PI detail page does not
                   mount EntityHistoryPanel yet (only GRN / PV / stock take / stock
                   transfer do), so this row is correct by data model but not yet
                   READABLE — which is why the voucher-side summary row below exists
                   as well. A PI History drawer is the obvious follow-up. */
                await recordEntityAudit(sb, {
                  entityType: 'PURCHASE_INVOICE',
                  entityId: a.pi_id,
                  entityDocNo: piRow.invoice_number ?? null,
                  action: 'UPDATE',
                  actor: c.get('houzsUser'),
                  companyId,
                  note: `Exchange rate adopted from payment voucher ${pv.pv_number}`,
                  fieldChanges: compactChanges([
                    fieldChange('exchangeRate', plan.oldRate, plan.rate),
                    fieldChange('currency', null, normalizeCurrency(piRow.currency)),
                    fieldChange('rateSourcePv', null, pv.pv_number),
                    fieldChange('appliedSen', null, settled.appliedSen),
                  ]),
                });
                /* Re-cost the GRN this invoice bills so the corrected rate reaches
                   the FIFO lot and cascades to consumptions / DO lines / SI lines.
                   Its own try/catch: recostFromGrn is best-effort internally, but a
                   throw here must not escape into the payment's response. */
                if (plan.grnId) {
                  try {
                    await recostFromGrn(sb, plan.grnId);
                  } catch (e) {
                    /* eslint-disable-next-line no-console */
                    console.error('[pv-fx-rate] recost after rate adoption failed — rate stored, lots stale:',
                      pv.pv_number, 'pi', piLabel, 'grn', plan.grnId, e);
                  }
                }
              }
            } else if (plan.action === 'report_mismatch') {
              /* The invoice carries a rate somebody entered on purpose that
                 disagrees with what was actually paid. Overwriting it is a policy
                 call the owner has not made, and a partial payment at a second rate
                 is legitimate — so the invoice is left exactly as it is, and the
                 disagreement is surfaced instead of resolved. */
              /* eslint-disable-next-line no-console */
              console.error('[pv-fx-rate] invoice rate differs from the payment rate — invoice LEFT UNCHANGED:',
                pv.pv_number, 'pi', piLabel, 'invoice rate', plan.piRate, 'payment rate', plan.pvRate);
              rateMismatch.push(`${piLabel}: invoice rate ${plan.piRate}, payment rate ${plan.pvRate} — invoice rate kept`);
            }
          }
        } catch (e) {
          /* eslint-disable-next-line no-console */
          console.error('[pv-fx-rate] rate adoption skipped after an unexpected failure — payment stands:',
            pv.pv_number, 'pi', a.pi_id, e);
        }
      }
    }
  }

  /* A SECOND audit row, on the VOUCHER this time, summarising the rate work.
     Not a duplicate of the per-invoice rows above, and needed for a practical
     reason: the Purchase Invoice detail page has no History drawer yet (only GRN,
     PV, stock take and stock transfer mount EntityHistoryPanel), so the invoice-side
     rows are recorded correctly but not yet READABLE. The voucher's own History is
     where the owner will look, and "this payment set the rate on PI-x" belongs there
     regardless — the voucher is the evidence. Written after the loop because it
     summarises it; the POST row above is untouched so a settlement hiccup can still
     never cost us the record that the GL posted. */
  if (rateAdopted.length > 0 || rateMismatch.length > 0) {
    await recordEntityAudit(sb, {
      entityType: 'PAYMENT_VOUCHER',
      entityId: id,
      entityDocNo: pv.pv_number,
      action: 'UPDATE',
      actor: c.get('houzsUser'),
      companyId,
      statusSnapshot: 'POSTED',
      note: 'Exchange rate propagated from this payment to the invoices it settled',
      fieldChanges: compactChanges([
        fieldChange('currency', null, normalizeCurrency(pv.currency)),
        fieldChange('exchangeRate', null, roundRate6(pv.exchange_rate)),
        fieldChange('fxRateAdoptedOnPi', null, rateAdopted.length > 0 ? rateAdopted.join('; ') : null),
        fieldChange('fxRateMismatchOnPi', null, rateMismatch.length > 0 ? rateMismatch.join('; ') : null),
      ]),
    });
  }


  /* ── 预付挂在 supplier (the owner, 2026-08-30) ─────────────────────────────
     Whatever this supplier voucher paid BEYOND what its invoices took is an advance: the GL already debited the
     whole amount into AP, so the supplier's ledger runs ahead. Counted from applied_sen (D12, #1126): money an
     invoice refused is still in AP and belongs here, not to nobody. Recorded only once every allocation is settled,
     so an unsettled one is never booked as advance and then settled as well on the retry. UNIQUE(pv_id) makes a
     resumed post harmless. */
  let advanceSen = 0;
  if (normalizePurpose(pv.purpose) === 'SUPPLIER_PAYMENT' && pv.supplier_id && allSettled) {
    const { data: allocRows, error: alErr } = await sb.from('pv_allocations')
      .select('applied_sen, from_advance').eq('pv_id', id);
    const { data: hadAdv, error: hadErr } = await sb.from('acc_supplier_advances').select('id').eq('pv_id', id).limit(1);
    if (hadErr) {
      settleErrors.push(`The supplier advance was not checked (${hadErr.message}). Press Post again to finish.`);
    } else if (((hadAdv ?? []) as unknown[]).length > 0) {
      /* Recorded by an earlier press; UNIQUE(pv_id) would refuse a second anyway. */
    } else if (alErr) {
      settleErrors.push(`The supplier advance was not recorded (allocations unreadable: ${alErr.message}). Press Post again to finish.`);
    } else {
      advanceSen = voucherAdvanceSen(Number(pv.total_sen), (allocRows ?? []) as Array<{ applied_sen: number; from_advance: boolean | null }>);
      if (advanceSen > 0) {
        const { error: advErr } = await sb.from('acc_supplier_advances').insert({
          company_id: companyId, supplier_id: pv.supplier_id,
          pv_id: id, pv_number: pv.pv_number, amount_sen: advanceSen, applied_sen: 0,
        });
        const dup = advErr && (String(advErr.code ?? '') === '23505' || /duplicate key/i.test(String(advErr.message ?? '')));
        if (advErr && !dup) {
          /* eslint-disable-next-line no-console */
          console.error('[pv-advance] advance NOT recorded:', pv.pv_number, advErr.message);
          settleErrors.push(`The supplier advance of ${fmtSen(advanceSen)} was not recorded: ${advErr.message}. Press Post again to finish.`);
          advanceSen = 0;
        } else if (dup) {
          advanceSen = 0;
        } else {
          await recordEntityAudit(sb, {
            entityType: 'PAYMENT_VOUCHER', entityId: id, entityDocNo: pv.pv_number,
            action: 'UPDATE', actor: c.get('houzsUser'), companyId,
            statusSnapshot: 'POSTED',
            note: `Paid ${fmtSen(advanceSen)} ahead of any invoice — recorded as this supplier's advance, to knock off against invoices to come`,
            fieldChanges: compactChanges([fieldChange('supplierAdvanceSen', null, advanceSen)]),
          });
        }
      }
    }
  }

  return {
    ...(advanceSen > 0 ? { advanceSen } : {}),
    ...(overAllocated.length > 0 ? { overAllocated } : {}),
    ...(rateAdopted.length > 0 ? { rateAdopted } : {}),
    ...(rateMismatch.length > 0 ? { rateMismatch } : {}),
    ...(settleErrors.length > 0 ? { settleErrors } : {}),
  };
}


/* ────────────────────────────────────────────────────────────────────────
   Phase 3 — the approval cycle. Markers on the DRAFT, never new statuses
   (the 0324 lesson); the rules live in lib/pv-approval.ts as a pure table.
   submit / withdraw need write permission; approve / reject need
   scm.payment_voucher.approve — a key nobody holds by default except '*'
   (the owner and IT admin), grantable per position like every other key.
   ──────────────────────────────────────────────────────────────────────── */

const loadPvForApproval = async (c: any) => {
  const sb = c.get('supabase'); const id = c.req.param('id');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return { refusal: c.json(co.refusal, 409) };
  const { data, error } = await scopeToCompanyId(
    sb.from('payment_vouchers').select(HEADER).eq('id', id), co.companyId,
  ).maybeSingle();
  if (error) return { refusal: c.json({ error: 'load_failed', reason: error.message }, 500) };
  if (!data) return { refusal: c.json(NOT_THIS_COMPANY, 404) };
  return { sb, id, pv: data as Record<string, any>, companyId: co.companyId };
};

const approvalActor = (c: any): string =>
  String((c.get('houzsUser') as { name?: string } | undefined)?.name ?? 'unknown');

/* PREPARE — the old /submit route keeps its path (nothing external breaks)
   but carries the owner's word: the voucher is declared ready and enters the
   checker's queue. It stays EDITABLE (owner: prepare 还可以改) — the first
   yes is what locks it. */
export const submitPaymentVoucherHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const loaded = await loadPvForApproval(c);
  if ('refusal' in loaded) return loaded.refusal;
  const { sb, id, pv, companyId } = loaded;
  const v = pvCanPrepare(pv as PvApprovalShape);
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 409);
  /* Conts (finance phase 1.5; SOP 3.4): within the project's limit, or not submitted. */
  const lim = await checkVoucherLimit(sb, companyId, id);
  if (!lim.ok) {
    if ('error' in lim) return c.json({ error: 'load_failed', reason: lim.error }, 500);
    return c.json(overLimitBody(lim.over), 409);
  }
  const who = approvalActor(c);
  const at = new Date().toISOString();
  const { error } = await scopeToCompanyId(sb.from('payment_vouchers')
    .update({ submitted_at: at, submitted_by: who, updated_at: at }).eq('id', id), companyId);
  if (error) return dbWriteFailure(c, error, 'save_failed', 'payment voucher');
  await recordEntityAudit(sb, {
    entityType: 'PAYMENT_VOUCHER', entityId: id, entityDocNo: pv.pv_number,
    action: 'SUBMIT_FOR_APPROVAL', actor: c.get('houzsUser'), statusSnapshot: 'DRAFT',
    fieldChanges: compactChanges([fieldChange('submitted_by', null, who)]),
  });
  return c.json({ id, submittedAt: at, submittedBy: who });
};
paymentVouchers.post('/:id/submit', submitPaymentVoucherHandler);

/* WITHDRAW — the preparer pulls their own voucher back, only BEFORE the
   first yes; a checked voucher belongs to the checkers and comes back via
   reject. */
export const withdrawPaymentVoucherHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const loaded = await loadPvForApproval(c);
  if ('refusal' in loaded) return loaded.refusal;
  const { sb, id, pv, companyId } = loaded;
  const v = pvCanWithdraw(pv as PvApprovalShape);
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 409);
  const { error } = await scopeToCompanyId(sb.from('payment_vouchers')
    .update({ submitted_at: null, submitted_by: null, updated_at: new Date().toISOString() })
    .eq('id', id), companyId);
  if (error) return dbWriteFailure(c, error, 'save_failed', 'payment voucher');
  await recordEntityAudit(sb, {
    entityType: 'PAYMENT_VOUCHER', entityId: id, entityDocNo: pv.pv_number,
    action: 'WITHDRAW_FROM_APPROVAL', actor: c.get('houzsUser'), statusSnapshot: 'DRAFT',
    fieldChanges: compactChanges([fieldChange('submitted_by', pv.submitted_by ?? null, null)]),
  });
  return c.json({ id, withdrawn: true });
};
paymentVouchers.post('/:id/withdraw', withdrawPaymentVoucherHandler);

/* CHECK — the first of the owner's two yeses (2026-09-02: prepare 后会多
   两层checking). Locks the voucher and puts it on Daily Bank's pending.
   Its own key; the same person MAY also hold approve (可以同一个人). */
export const checkPaymentVoucherHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.check')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const loaded = await loadPvForApproval(c);
  if ('refusal' in loaded) return loaded.refusal;
  const { sb, id, pv, companyId } = loaded;
  const v = pvCanCheck(pv as PvApprovalShape);
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 409);
  /* Conts (finance phase 1.5; SOP 3.4): again here — a prepared voucher can still be edited until it is checked, and
     after the check it cannot; so the amount that is checked is the amount that fits. */
  {
    const lim = await checkVoucherLimit(sb, companyId, id);
    if (!lim.ok) {
      if ('error' in lim) return c.json({ error: 'load_failed', reason: lim.error }, 500);
      return c.json(overLimitBody(lim.over), 409);
    }
  }
  const who = approvalActor(c);
  const at = new Date().toISOString();

  /* THE FIRST YES MINTS THE NUMBER (item 8b). A voucher still on the Draft
     series takes its formal per-bank number here — {co}{letter}PV-YYMM-NNN
     from the credit account's letter — so the formal sequence is the sequence
     of vouchers a checker actually accepted. One already carrying a formal
     number (a reject → re-check round) KEEPS it: the number was minted, and
     re-minting would burn a slot for the same paper. Collision-retried the
     way inserts are — the loser of a same-second race re-mints. */
  const oldPvNo = String(pv.pv_number ?? '');
  let newPvNo: string | null = null;
  if (isDraftNumber(oldPvNo)) {
    for (let attempt = 0; attempt < 8 && newPvNo == null; attempt += 1) {
      const minted = await mintFormalPvNo(sb, c, companyId, String(pv.credit_account_code ?? ''), String(pv.voucher_date ?? ''), isRefund(pv.purpose) ? 'RF' : 'PV');
      if (!minted.ok) return c.json(minted.body, minted.status as 409);
      const { error: numErr } = await scopeToCompanyId(sb.from('payment_vouchers')
        .update({ pv_number: minted.pvNo, updated_at: at }).eq('id', id), companyId);
      if (!numErr) { newPvNo = minted.pvNo; break; }
      const collided = String(numErr.code ?? '') === '23505' || /duplicate key/i.test(String(numErr.message ?? ''));
      if (!collided) return dbWriteFailure(c, numErr, 'save_failed', 'payment voucher');
    }
    if (newPvNo == null) return c.json({ error: 'save_failed', reason: 'could not mint a formal voucher number after 8 attempts' }, 500);
  }

  const { error } = await scopeToCompanyId(sb.from('payment_vouchers')
    .update({ checked_at: at, checked_by: who, updated_at: at }).eq('id', id), companyId);
  if (error) return dbWriteFailure(c, error, 'save_failed', 'payment voucher');
  await recordEntityAudit(sb, {
    entityType: 'PAYMENT_VOUCHER', entityId: id, entityDocNo: newPvNo ?? oldPvNo,
    action: 'CHECK', actor: c.get('houzsUser'), statusSnapshot: 'DRAFT',
    fieldChanges: compactChanges([
      fieldChange('checked_by', null, who),
      ...(newPvNo ? [fieldChange('pv_number', oldPvNo, newPvNo)] : []),
    ]),
  });
  return c.json({ id, checkedAt: at, checkedBy: who, ...(newPvNo ? { pvNumber: newPvNo } : {}) });
};
paymentVouchers.post('/:id/check', checkPaymentVoucherHandler);

/* APPROVE — the second yes IS the posting (owner: 当approved 了才会进gl).
   Stamps approval, then walks straight through the post door in the same
   request; the response is the post's (jeNo and all). If posting dies after
   the stamp, approving again resumes it — the stamp is not rewritten, and
   the post handler's idempotency echo makes the retry safe. */
export const approvePaymentVoucherHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.approve')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const loaded = await loadPvForApproval(c);
  if ('refusal' in loaded) return loaded.refusal;
  const { sb, id, pv, companyId } = loaded;
  const resume = pv.status === 'DRAFT' && pv.approved_at != null;
  if (!resume) {
    const v = pvCanApprove(pv as PvApprovalShape);
    if (!v.ok) return c.json({ error: v.error, message: v.message }, 409);
    const who = approvalActor(c);
    const at = new Date().toISOString();
    const { error } = await scopeToCompanyId(sb.from('payment_vouchers')
      .update({ approved_at: at, approved_by: who, updated_at: at }).eq('id', id), companyId);
    if (error) return dbWriteFailure(c, error, 'save_failed', 'payment voucher');
    await recordEntityAudit(sb, {
      entityType: 'PAYMENT_VOUCHER', entityId: id, entityDocNo: pv.pv_number,
      action: 'APPROVE', actor: c.get('houzsUser'), statusSnapshot: 'DRAFT',
      fieldChanges: compactChanges([fieldChange('approved_by', null, who)]),
    });
  }
  return postPaymentVoucherHandler(c);
};
paymentVouchers.post('/:id/approve', approvePaymentVoucherHandler);
// Conts: prepare, check, approve and post in one request for a person holding all three keys (conts/pv-post-now.ts).
paymentVouchers.post('/:id/post-now', postNowHandler);

/* REJECT — at EITHER checking layer, by either key; everything comes off
   and the voucher is a raw draft again (owner: 一律退回 Draft), the why on
   its audit trail. */
export const rejectPaymentVoucherHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.approve') && !hasHouzsPerm(c, 'scm.payment_voucher.check')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const loaded = await loadPvForApproval(c);
  if ('refusal' in loaded) return loaded.refusal;
  const { sb, id, pv, companyId } = loaded;
  const v = pvCanReject(pv as PvApprovalShape);
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 409);
  let note = '';
  try { note = String(((await c.req.json()) as { note?: unknown })?.note ?? '').trim(); } catch { /* empty body is a valid no-note reject */ }
  const { error } = await scopeToCompanyId(sb.from('payment_vouchers')
    .update({ submitted_at: null, submitted_by: null, checked_at: null, checked_by: null, approved_at: null, approved_by: null, updated_at: new Date().toISOString() })
    .eq('id', id), companyId);
  if (error) return dbWriteFailure(c, error, 'save_failed', 'payment voucher');
  /* The reason lives on the audit trail, where the preparer reads it — a
     rejected voucher goes back to editable with the WHY on its history. */
  await recordEntityAudit(sb, {
    entityType: 'PAYMENT_VOUCHER', entityId: id, entityDocNo: pv.pv_number,
    action: 'REJECT', actor: c.get('houzsUser'), statusSnapshot: 'DRAFT',
    fieldChanges: compactChanges([fieldChange('rejection_note', null, note || '(no note)')]),
  });
  return c.json({ id, rejected: true });
};
paymentVouchers.post('/:id/reject', rejectPaymentVoucherHandler);

/* ────────────────────────────────────────────────────────────────────────
   POST /:id/cancel — reverse the JE (if posted), flip → CANCELLED.
   ──────────────────────────────────────────────────────────────────────── */

export const cancelPaymentVoucherHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.cancel')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const sb = c.get('supabase'); const id = c.req.param('id');

  /* Scoped before the load: everything downstream keys off what this returns —
     the GL reversal (by pv_number) and the PV→PI settlement unwind (by pv_id) —
     so an unscoped load let one company cancel another's voucher AND reverse
     its ledger entry. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: cur } = await scopeToCompanyId(
    /* currency + exchange_rate join the select for the FX-rate retention notice at
       the end of this handler — the voucher's own rate is what identifies the
       invoices whose rate it established. */
    sb.from('payment_vouchers').select('id, status, pv_number, purpose, currency, exchange_rate, company_id, total_sen, payee_name, debtor_code').eq('id', id), co.companyId,
  ).maybeSingle();
  if (!cur) return c.json(NOT_THIS_COMPANY, 404);
  const head = cur as {
    id: string; status: string; pv_number: string; purpose: string | null;
    currency: string | null; exchange_rate: string | number | null; company_id: number | null;
    total_sen: number; payee_name: string; debtor_code?: string | null;
  };
  /* Already cancelled: finish what an earlier cancel left (D2, #1126). Before, this echoed success, so a cancel
     whose ledger reversal or invoice unwind had failed could never be completed - the voucher read CANCELLED while
     its journal stood and its invoices still showed paid. Every step below is idempotent, so a cancel that did
     finish changes nothing here. */
  if (head.status === 'CANCELLED') {
    const finished = await finishCancelledVoucher(c, sb, head, { id, companyId: co.companyId, resumed: true });
    return c.json({ paymentVoucher: { id, status: 'CANCELLED' }, ...finished });
  }

  /* An advance that has been SPENT pins its voucher: the knock-offs settled
     real invoices with this voucher's money, and cancelling would reverse a
     payment whose value is now inside other documents. Un-apply first (not
     built yet — deliberately: it has not been needed), or leave the voucher
     standing. An UNSPENT advance cancels fine — the row is removed with it. */
  {
    const { data: adv, error: advErr } = await sb.from('acc_supplier_advances')
      .select('id, applied_sen').eq('pv_id', id).maybeSingle();
    if (advErr) return c.json({ error: 'load_failed', reason: advErr.message }, 500);
    const a = adv as { applied_sen: number } | null;
    if (a && Number(a.applied_sen) > 0) {
      return c.json({
        error: 'advance_applied',
        message: `This voucher's advance has already knocked off ${fmtSen(Number(a.applied_sen))} of invoices. A payment whose value now lives inside other documents cannot be cancelled.`,
      }, 409);
    }
  }

  /* One probe covers BOTH history rows this handler writes (the CANCEL and the
     REVERSE): they share a sink, and past this point the flip has happened, so a
     second check further down could only report a failure it can no longer undo. */
  const pf = await assertAuditWritable(sb, { entityType: 'PAYMENT_VOUCHER', entityId: id, action: 'CANCEL' });
  if (!pf.ok) return c.json(auditUnavailableBody(), 409);

  /* ATOMIC ACTIVE→CANCELLED — the conditional UPDATE excludes CANCELLED, so two
     concurrent cancels race and only ONE flips it (the other gets no row back →
     idempotent no-op). Guarantees the reversal below runs at most once. */
  const { data, error } = await scopeToCompanyId(sb.from('payment_vouchers').update({
    status: 'CANCELLED', updated_at: new Date().toISOString(),
  }).eq('id', id), co.companyId).neq('status', 'CANCELLED').select('id, status, pv_number').maybeSingle();
  if (error) return c.json({ error: 'cancel_failed', reason: error.message }, 500);
  if (!data) {
    const { data: now } = await scopeToCompanyId(
      sb.from('payment_vouchers').select('id, status').eq('id', id), co.companyId,
    ).maybeSingle();
    if ((now as { status: string } | null)?.status === 'CANCELLED') return c.json({ paymentVoucher: now });
    return c.json({ error: 'cannot_cancel' }, 409);
  }
  const cancelled = data as { id: string; status: string; pv_number: string };

  /* The (unspent — the guard above) advance goes with its voucher. */
  const { error: advDelErr } = await sb.from('acc_supplier_advances').delete().eq('pv_id', id).eq('applied_sen', 0);
  if (advDelErr) {
    /* eslint-disable-next-line no-console */
    console.error('[pv-advance] cancelled voucher kept its unspent advance:', cancelled.pv_number, advDelErr.message);
  }

  /* Recorded immediately after the ATOMIC flip won the race, so exactly one
     CANCEL row is ever written for a voucher — the losing concurrent call
     early-returned above and never reaches here. */
  await recordEntityAudit(sb, {
    entityType: 'PAYMENT_VOUCHER',
    entityId: id,
    entityDocNo: cancelled.pv_number,
    action: 'CANCEL',
    actor: c.get('houzsUser'),
    statusSnapshot: 'CANCELLED',
    fieldChanges: statusChange(head.status, 'CANCELLED'),
  });

  const finished = await finishCancelledVoucher(c, sb, head, { id, companyId: co.companyId, resumed: false });
  return c.json({
    paymentVoucher: { id: cancelled.id, status: cancelled.status },
    ...finished,
  });
};
paymentVouchers.post('/:id/cancel', cancelPaymentVoucherHandler);

/* Everything a voucher cancel does after the status flip: the journal contra, the refund's credit, notes and mirror
   rows, the claim hooks, and each invoice unwound by exactly what it took. Run by the first cancel and again by
   Cancel pressed on a voucher already CANCELLED (D2, #1126), so a cancel that died or failed part-way can be
   finished. Every step is idempotent: the contra keys on the original entry, an allocation unwinds once (mig 0355),
   the mirror and note hooks key on the voucher. What did not finish is returned as settleErrors - never a bare 200. */
async function finishCancelledVoucher(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Hono context and the PostgREST client are untyped across this route file, as in every handler above
  c: any, sb: any,
  head: {
    pv_number: string; purpose: string | null; currency: string | null; exchange_rate: string | number | null;
    company_id: number | null; total_sen: number; payee_name: string; debtor_code?: string | null;
  },
  o: { id: string; companyId: number; resumed: boolean },
): Promise<{ fxRateRetained?: string[]; settleErrors?: string[] }> {
  const id = o.id;
  const settleErrors: string[] = [];

  // Reverse the GL post if one exists. The contra is idempotent.
  const rev = await reversePvAccounting(sb, head.pv_number);
  if (rev.ok && isRefund(head.purpose)) {
    await bookRefundCredit(sb, { id, ...head }, 'reversal');
    await releaseRefundNotesBestEffort(sb, { companyId: o.companyId, pvId: id, pvNumber: head.pv_number, actor: approvalActor(c) });
    const missed = await removeMirrorRowsBestEffort(sb, { companyId: o.companyId, match: { refund_pv_id: id }, why: `refund voucher ${head.pv_number} cancelled` });
    for (const m of missed) settleErrors.push(`${m} Press Cancel again to finish.`);
  }
  /* Conts: undo what posting settled (a top-up, a staff pay-back, a payment request). */
  if (rev.ok) await afterVoucherCancelledBestEffort(sb, id);
  if (!rev.ok) {
    // eslint-disable-next-line no-console
    console.error(`[pv-accounting] reversal failed for ${head.pv_number}:`, rev.status, rev.reason);
    settleErrors.push(`The voucher is cancelled, but its journal was NOT reversed (${rev.status}${rev.reason ? `: ${rev.reason}` : ''}). Press Cancel again to finish.`);
  }
  /* A SEPARATE row from the CANCEL, not a duplicate of it: the cancel is a document-status event, this is a LEDGER
     event with its own JE number, and a cancel whose reversal failed must be distinguishable from one whose reversal
     landed. A resumed cancel writes it only when the ledger moved or failed again, so pressing Cancel on a finished
     voucher adds no history. */
  if (!o.resumed || !rev.ok || rev.status === 'reversed') {
    await recordEntityAudit(sb, {
      entityType: 'PAYMENT_VOUCHER',
      entityId: id,
      entityDocNo: head.pv_number,
      action: 'REVERSE',
      actor: c.get('houzsUser'),
      statusSnapshot: 'CANCELLED',
      note: rev.ok ? `GL reversal: ${rev.status}` : `GL reversal FAILED: ${rev.status} — ${rev.reason ?? 'no reason given'}`,
      fieldChanges: compactChanges([
        fieldChange('reversalJeNo', null, rev.jeNo ?? null),
        fieldChange('reversalOk', null, rev.ok),
      ]),
    });
  }

  /* PV→PI settlement reversal (0202) — un-apply what this PV settled: each invoice drops by the EXACT applied_sen
     recorded at post, and the allocation is zeroed in the same transaction (mig 0355), so a retry never takes it
     off twice. Only a SUPPLIER_PAYMENT PV ever moved paid_sen. */
  /* FX-RATE RETENTION on cancel (2026-07-30) — the invoices still carrying the rate
     this voucher established, named so the History panel says so out loud. See
     lib/pv-rate-adoption.ts (isRateRetainedFromPv) for WHY the rate and the re-cost
     are deliberately NOT reverted: the only value to revert to is 1, which is the
     R2 mis-cost itself, so "undoing" it would knowingly push a 1:1 foreign basis
     back through every lot, DO and SI the recost had corrected. */
  const fxRateRetained: string[] = [];
  if (normalizePurpose(head.purpose) === 'SUPPLIER_PAYMENT') {
    const { data: allocs, error: allocErr } = await sb.from('pv_allocations')
      .select('id, pi_id, ap_invoice_id, applied_sen').eq('pv_id', id);
    if (allocErr) settleErrors.push(`The invoices this voucher paid could not be read, so none was unwound: ${allocErr.message}. Press Cancel again to finish.`);
    for (const a of (allocs ?? []) as Array<{ id: string; pi_id: string | null; ap_invoice_id: string | null; applied_sen: number }>) {
      const applied = Math.max(0, Number(a.applied_sen ?? 0));
      if (applied <= 0) continue;
      if (a.pi_id && !a.ap_invoice_id) {
      /* Read BEFORE the reversal: the settle moves paid_sen and status, never the
         rate, but reading first keeps this notice about the state the operator was
         looking at when they pressed Cancel. */
      try {
        const { data: piRaw } = await sb.from('purchase_invoices')
          .select('invoice_number, currency, exchange_rate').eq('id', a.pi_id).maybeSingle();
        const piRow = piRaw as { invoice_number: string | null; currency: string | null; exchange_rate: string | number | null } | null;
        if (piRow && isRateRetainedFromPv({
          pvCurrency: head.currency,
          pvExchangeRate: head.exchange_rate,
          piCurrency: piRow.currency,
          piExchangeRate: piRow.exchange_rate,
        })) {
          const piLabel = piRow.invoice_number ?? a.pi_id;
          fxRateRetained.push(`${piLabel}: rate ${roundRate6(piRow.exchange_rate)} kept`);
          /* On the INVOICE's own history, because that is where a reader who saw
             "rate adopted from PV-xxxx" will go looking when the voucher is
             cancelled. Silence there reads as "the rate went back". */
          await recordEntityAudit(sb, {
            entityType: 'PURCHASE_INVOICE',
            entityId: a.pi_id,
            entityDocNo: piRow.invoice_number ?? null,
            action: 'UPDATE',
            actor: c.get('houzsUser'),
            companyId: head.company_id ?? null,
            note: `Payment voucher ${head.pv_number} cancelled — the exchange rate it established is RETAINED and inventory is not re-costed back`,
            /* NOT recorded as an exchangeRate from->to pair: nothing moved, and
               fieldChange collapses an equal pair to null anyway. The point of this
               row is that the value STAYED, so it is recorded as its own field. */
            fieldChanges: compactChanges([
              fieldChange('exchangeRateRetained', null, roundRate6(piRow.exchange_rate)),
              fieldChange('fxRateRetainedFromPv', null, head.pv_number),
            ]),
          });
        }
      } catch (e) {
        /* eslint-disable-next-line no-console */
        console.error('[pv-fx-rate] retention notice skipped — cancel continues:', head.pv_number, 'pi', a.pi_id, e);
      }
      }

      const reversed = await unsettlePvAllocation(sb, a);
      if (!reversed.ok) {
        /* eslint-disable-next-line no-console */
        console.error('[pv-settle] reversal failed — invoice still carries this payment:', head.pv_number, a.pi_id ?? a.ap_invoice_id, 'applied', applied, reversed.reason);
        settleErrors.push(`${a.pi_id ? 'Purchase invoice' : 'AP invoice'} ${a.pi_id ?? a.ap_invoice_id} still shows ${fmtSen(applied)} paid by this voucher: ${reversed.reason ?? 'unknown error'}. Press Cancel again to finish.`);
      } else if (reversed.reversedSen < reversed.recordedSen) {
        /* The floor bit: the allocation claimed more than the invoice was carrying. A standing disagreement worth a log. */
        /* eslint-disable-next-line no-console */
        console.error('[pv-settle] reversal exceeded what the invoice was carrying:',
          head.pv_number, a.pi_id ?? a.ap_invoice_id, 'recorded', reversed.recordedSen, 'reversed', reversed.reversedSen);
      }
    }
  }

  return {
    ...(fxRateRetained.length > 0 ? { fxRateRetained } : {}),
    ...(settleErrors.length > 0 ? { settleErrors } : {}),
  };
}


/* ── Supplier advances — 预付挂在 supplier (owner, 2026-08-30) ────────────────
   The ledger of vouchers that paid AHEAD of any invoice, and the knock-off
   that spends them. Applying an advance posts NOTHING: the money already
   debited AP when the voucher posted, the invoice already credited AP when it
   posted — this only settles the invoice's paid_sen and burns the advance. */

/* GET /advances/list?supplierId=… — the open advances (remaining > 0),
   newest first, plus the total still unspent. No supplierId = the company's
   whole list (the screen's per-supplier ask filters). */
export const supplierAdvancesHandler = async (c: any) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  let q = sb.from('acc_supplier_advances')
    .select('id, supplier_id, pv_id, pv_number, amount_sen, applied_sen, created_at')
    .order('created_at', { ascending: false });
  const supplierId = c.req.query('supplierId');
  if (supplierId) q = q.eq('supplier_id', supplierId);
  const { data, error } = await scopeToCompanyId(q, co.companyId);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const rows = ((data ?? []) as Array<{ id: number; supplier_id: string; pv_id: string; pv_number: string; amount_sen: number; applied_sen: number; created_at: string }>)
    .map((r) => ({ ...r, remaining_sen: Number(r.amount_sen) - Number(r.applied_sen) }))
    .filter((r) => r.remaining_sen > 0);
  return c.json({
    advances: rows,
    totalRemainingSen: rows.reduce((s, r) => s + r.remaining_sen, 0),
  });
};
paymentVouchers.get('/advances/list', supplierAdvancesHandler);
paymentVouchers.get('/reservations/list', pendingReservationsHandler);

/* POST /:id/apply-advance { allocations: [{ piId | apInvoiceId, amountSen }] }
   — knock the voucher's remaining advance off real invoices, of EITHER kind
   (an AP invoice since 2026-09-06: the other creditor's prepay had nothing
   to land on). Gated like posting (it settles invoices); refuses another
   company's, a held, a draft or a cancelled invoice by name; Σ may not
   exceed what remains; each settle is DB-clamped exactly like a payment's,
   and what is recorded is what was APPLIED, never what was asked. */
export const applyAdvanceHandler = async (c: any) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.post')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase'); const id = c.req.param('id');

  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  type Want = { piId: string; apInvoiceId: string; amountSen: number };
  const wants: Want[] = (Array.isArray(body.allocations) ? body.allocations : [])
    .map((a: any): Want => ({ piId: String(a.piId ?? ''), apInvoiceId: String(a.apInvoiceId ?? ''), amountSen: Math.round(Number(a.amountSen ?? 0)) }))
    .filter((a: Want) => (a.piId !== '') !== (a.apInvoiceId !== '') && Number.isFinite(a.amountSen) && a.amountSen > 0);
  if (wants.length === 0) return c.json({ error: 'nothing_to_apply', message: 'Choose at least one invoice and type an amount greater than zero.' }, 400);

  const { data: advRaw, error: advErr } = await scopeToCompanyId(
    sb.from('acc_supplier_advances').select('id, supplier_id, pv_number, amount_sen, applied_sen').eq('pv_id', id), co.companyId,
  ).maybeSingle();
  if (advErr) return c.json({ error: 'load_failed', reason: advErr.message }, 500);
  if (!advRaw) return c.json({ error: 'no_advance', message: 'This voucher has no advance payment to apply.' }, 404);
  const adv = advRaw as { id: number; supplier_id: string; pv_number: string; amount_sen: number; applied_sen: number };
  const remaining = Number(adv.amount_sen) - Number(adv.applied_sen);
  const askedSen = wants.reduce((s: number, w: { amountSen: number }) => s + w.amountSen, 0);
  if (askedSen > remaining) {
    return c.json({
      error: 'exceeds_advance',
      message: `That applies ${fmtSen(askedSen)} but only ${fmtSen(remaining)} of this advance is left. Lower the amount.`,
    }, 409);
  }

  const piIds = wants.flatMap((w) => (w.piId ? [w.piId] : []));
  const apIds = wants.flatMap((w) => (w.apInvoiceId ? [w.apInvoiceId] : []));
  const outside = [
    ...await allocationPisOutsideCompany(sb, c, piIds),
    ...await allocationApInvoicesOutsideCompany(sb, c, apIds),
  ];
  if (outside.length > 0) return c.json(ALLOCATION_NOT_THIS_COMPANY(outside), 404);
  const held = await allocationPisOnHold(sb, c, piIds);
  if (held.length > 0) return c.json(ALLOCATION_ON_HOLD(held), 409);
  const owned = await ownersBillRefusal(sb, co.companyId, apIds);
  if (owned) return c.json(owned.body, owned.status);
  /* Conts (finance phase 1.5; SOP 3.4): an advance paid ahead with no project takes the project of the bills it now
     settles, so its money counts on that project's limit. One that already names a project keeps it; bills of
     another project, or of two, are refused as a voucher's are. */
  {
    const { data: was } = await sb.from('payment_voucher_lines').select('project_id').eq('company_id', co.companyId).eq('pv_id', id).limit(1);
    const named = ((was ?? []) as Array<{ project_id: number | null }>)[0]?.project_id ?? null;
    const vp = await resolveVoucherProject(sb, co.companyId, named, { piIds, apInvoiceIds: apIds });
    if (!vp.ok) return c.json(vp.body, vp.status);
    if (vp.projectId != null && named == null) {
      const { error: pErr } = await sb.from('payment_voucher_lines').update({ project_id: vp.projectId }).eq('company_id', co.companyId).eq('pv_id', id);
      if (pErr) return c.json({ error: 'save_failed', reason: pErr.message }, 500);
    }
  }

  /* D12 (#1126): one database call does the whole knock-off - lock the advance, re-check what remains, settle each
     invoice (clamped), write the from-advance allocations already settled, burn the advance by what landed. Before,
     the invoices were settled first and the burn was a compare-and-set afterwards: two applies at once both settled
     their invoices, the second burn missed, and one advance paid two sets of invoices. Now the second waits on the
     lock and is refused when nothing is left. */
  const { data: rows, error: applyErr } = await sb.rpc('apply_supplier_advance', {
    p_pv_id: id,
    p_company_id: co.companyId,
    p_wants: wants.map((w) => ({ pi_id: w.piId || null, ap_invoice_id: w.apInvoiceId || null, amount_sen: w.amountSen })),
  });
  if (applyErr) {
    if (String((applyErr as { code?: string }).code ?? '') === 'P0415') {
      return c.json({ error: 'exceeds_advance', message: `${applyErr.message} Refresh and check the remaining figure.` }, 409);
    }
    return c.json({ error: 'apply_failed', message: `Nothing was applied: ${applyErr.message}` }, 500);
  }
  type ApplyRow = { pi_id: string | null; ap_invoice_id: string | null; asked: number; applied: number; remaining: number | null };
  const all = ((Array.isArray(rows) ? rows : []) as ApplyRow[]);
  const summary = all.find((r) => r.remaining != null);
  const results = all.filter((r) => r.remaining == null).map((r) => ({
    piId: r.pi_id, apInvoiceId: r.ap_invoice_id, askedSen: Number(r.asked), appliedSen: Number(r.applied),
  }));
  const appliedSen = Number(summary?.applied ?? results.reduce((s, r) => s + r.appliedSen, 0));
  for (const r of results) {
    if (r.apInvoiceId && r.appliedSen > 0) await settleRequestsOfBillBestEffort(sb, r.apInvoiceId);
  }

  if (appliedSen > 0) {
    await recordEntityAudit(sb, {
      entityType: 'PAYMENT_VOUCHER', entityId: id, entityDocNo: adv.pv_number,
      action: 'UPDATE', actor: c.get('houzsUser'), companyId: co.companyId,
      note: `Advance knocked off ${fmtSen(appliedSen)} against ${results.filter((r) => r.appliedSen > 0).length} invoice(s) — no money moved, both legs were already in AP`,
      fieldChanges: compactChanges([
        fieldChange('advanceAppliedSen', adv.applied_sen, Number(adv.applied_sen) + appliedSen),
      ]),
    });
  }

  return c.json({
    ok: true,
    appliedSen,
    remainingSen: summary?.remaining != null ? Number(summary.remaining) : remaining - appliedSen,
    results,
  });
};
paymentVouchers.post('/:id/apply-advance', applyAdvanceHandler);

/* Bill OCR and the PDF splitter live in pv-extract.ts (as in Houzs). */
export { extractBillsHandler, splitPdfHandler };
paymentVouchers.post('/extract', extractBillsHandler);
paymentVouchers.post('/split-pdf', splitPdfHandler);

/* ── reversePvAccounting — contra the active PV JE (mirror reversePiAccounting).
   Loads the original lines + swaps Dr/Cr so the reversal nets the original to
   zero, flags the original reversed=true. Idempotent. */
async function reversePvAccounting(
  sb: any,
  pvNumber: string,
): Promise<{ ok: boolean; status: string; jeNo?: string; jeId?: string; reason?: string }> {
  /* Through the ONE gate (acc/engine). A PV entry's legs are DYNAMIC (the
     voucher's own debit accounts + chosen credit account), so there is NO
     canonical fallback: an original with no lines now aborts loudly instead
     of posting a reversal header with zero lines — which is exactly the
     defect the previous copy documented against itself. */
  return reverseJournal(sb, {
    sourceType: 'PV',
    sourceDocNo: pvNumber,
    narration: (orig) => `Reversal of ${orig.je_no} — Payment voucher ${pvNumber} cancelled`,
    // Workers run in UTC: the raw date slice is YESTERDAY before 08:00 MYT —
    // the engine defaults the contra to todayMyt(), same as SI/PI.
  });
}
