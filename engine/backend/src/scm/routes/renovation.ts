// ----------------------------------------------------------------------------
// /api/scm/renovation — renovation sales documents (Conts, phase 2, 2026-10-09).
//
// Quotations (revisions, package templates, convert), the renovation sales
// order (contract), SO -> PO split, progress billing, variation orders, PO
// payment schedules, payment-term templates and brand letterheads.
//
// Reads need Sales Orders view (area guard in scm/index.ts). Writes need one of
// scm.renovation.quote | vo.apply | bill | terms | po_split. Every multi-row
// write is one PostgreSQL transaction (lib/renovation-db.ts); revenue and
// credit-note journals post after commit and never fail the bill.
// ----------------------------------------------------------------------------
import { callerCompanySide } from '../lib/sku-company-side';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { supabaseAuth } from '../middleware/auth';
import { scmAreaAllows } from '../middleware/area-guard';
import { canViewAllSales, canViewScmProductCost, hasHouzsPerm } from '../lib/houzs-perms';
import { keepLineCosts, previousLines, stripLineCosts } from '../lib/renovation-cost-guard';
import { resolveSalesScopeIds, soDocOutOfScope, soRowInScope, SO_SCOPE_COLS, type SoScopeRow } from '../lib/salesScope';
import { handlesTheProject, salesOrderHidden } from '../lib/sales-doc-scope';
import { quotationVisibleTo, visibleQuotationIds } from '../lib/renovation-quotation-scope';
import { UUID_RE } from '../lib/doc-ref';
import { activeCompanyId, companyDocPrefix } from '../lib/companyScope';
import type { Env, Variables } from '../env';
import { isConnFailure, type RetryingSql } from '../../db/retryingSql';
import { inRenoTx, qtyCapRefusalOf, renoDbOf, RenoError, sqlFor, type RenoDb } from '../lib/renovation-db';
import {
  createQuotation, createTemplate, deleteQuotation, getQuotation, getTemplate, listQuotations, listTemplates, newRevision, QUOTATION_LIST_MAX, restoreQuotation, saveRevision,
  saveTemplate, setQuotationStatus, type QuotationStatus, type RenoActor,
} from '../lib/renovation-quotation';
import { convertQuotationToSo, patchContract, readContract, setContractStatus, type RenoSoStatus } from '../lib/renovation-so';
import { readTurnFacts, suggestAccounts, turnOrderIntoContract, turnPreview, type TurnInput } from '../lib/renovation-from-order';
import { previewPoSplit, raisePos } from '../lib/renovation-po-split';
import { billingView, billInstalment, creditContract } from '../lib/renovation-billing';
import { autoBillOn, autoBillState, listPaidStages, setAutoBill, setBillHold } from '../lib/renovation-auto-bill';
import { billPaidStages } from '../lib/renovation-auto-bill-run';
import { settleNewBill } from '../lib/settle-new-bill';
import { recomputeSiPaidForOrder } from '../lib/si-order-deposit';
import { approveVo, createVoWithEdits, listPoFlags, quickVo, readVo, resolvePoFlag, saveVo, saveVoEdits, setVoStatus, type QuickLineEdit, type QuickLineAdd } from '../lib/renovation-vo';
import { voucherForPoPayment } from '../lib/renovation-po-voucher';
import { applyDefaultPoSchedule, readPoSchedule, recordPoPayment, releasePoInstalment, savePoSchedule, takeBackPoPayment } from '../lib/renovation-po-schedule';
import { applyTermsToContract, listBrandProfiles, listTermTemplates, saveBrandProfile, saveTermTemplate, setContractInstalments } from '../lib/renovation-terms';
import { normaliseHeader, normaliseInstalments, normalisePoSchedule, normaliseSections, PRINT_FORMATS, type NormSection } from '../lib/renovation-validate';
import { onRenovationSoLinesChanged } from '../lib/renovation-hooks';
import { postSiRevenue } from '../lib/post-si-revenue';
import { cancelGate, contractPostingState, postContractCancel, postContractChange } from '../../acc/reno-ledger';
import { bookPaymentsOnCustomer, type RebookResult } from '../../acc/reno-order-payments';
import { applyGoLiveCorrection, goLiveCorrectionPreview, goLiveCorrectionProblems, readGoLiveCorrectionState } from '../../acc/reno-golive-correction';
import { paidBeforeGoLiveOf } from '../../acc/reno-paid-before-golive';
import { CREDIT_NOTE_HEADER, postCreditNote } from '../../acc/credit-notes';
import { einvoiceWarning, type DocKind } from '../../acc/einvoice-outbox';
import { categoryGroupOf, type UomDef } from '../shared/renovation-catalog';
import { loadUomsSql } from './renovation-catalog-settings';
import { renovationLinePhotos } from './renovation-line-photos';
import { billPaidOnContract } from './renovation-auto-bill';
import { parseSignedPayments, setSignedPaymentTerms } from '../lib/renovation-signed-terms';

type C = Context<{ Bindings: Env; Variables: Variables }>;

export const pageEditRefusal = (c: C, page: string): Response | null =>
  scmAreaAllows(c.get('user'), page, 'edit') ? null : c.json({ error: `Forbidden: needs edit access to ${page}` }, 403);

export const renovation = new Hono<{ Bindings: Env; Variables: Variables }>();
renovation.use('*', supabaseAuth);
renovation.route('/quotations/photos', renovationLinePhotos);

const PERM = {
  quote: 'scm.renovation.quote',
  voApply: 'scm.renovation.vo.apply',
  bill: 'scm.renovation.bill',
  billOwn: 'scm.renovation.bill_own',
  terms: 'scm.renovation.terms',
  termsSigned: 'scm.renovation.terms_signed',
  poSplit: 'scm.renovation.po_split',
} as const;

export function actorOf(c: C): RenoActor {
  const hu = c.get('houzsUser');
  return {
    name: hu?.name ?? hu?.email ?? null,
    staffId: c.get('user').id,
    userId: hu?.id ?? null,
    companyId: activeCompanyId(c) ?? 1,
    docPrefix: companyDocPrefix(c),
  };
}

export const param = (c: C, name: string): string => {
  const v = c.req.param(name);
  if (!v) throw new RenoError(400, 'missing_param', `Missing ${name}.`);
  return v;
};

export const json = async (c: C): Promise<Record<string, any>> => {
  try { return (await c.req.json()) ?? {}; } catch { throw new RenoError(400, 'invalid_json', 'The request body is not valid JSON.'); }
};

export function need<T>(r: { ok: true; value: T } | { ok: false; problems: string[] }): T {
  if (!r.ok) throw new RenoError(422, 'invalid_document', r.problems.slice(0, 8).join(' '), { problems: r.problems });
  return r.value;
}

const intParam = (v: unknown, name: string): number => {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new RenoError(400, 'invalid_body', `${name} must be a whole number.`);
  return n;
};

/** What a handler works with: one database connection, to read on (`sqlRead`), for one transaction at a time (`tx`), or to
    hand on whole (`sql`) to what opens its own transactions. */
interface Ctx { sql: RetryingSql; sqlRead: RenoDb; tx: <T>(f: (db: RenoDb) => Promise<T>) => Promise<T> }

/** Runs a handler with a DB connection; turns RenoError into JSON. */
export function handle(perm: string | null, fn: (c: C, ctx: Ctx) => Promise<Response>) {
  return async (c: C) => {
    if (perm && !hasHouzsPerm(c, perm)) return c.json({ error: 'forbidden', message: `You need the "${perm}" permission for this.` }, 403);
    const sql = sqlFor(c.env);
    if (!sql) return c.json({ error: 'database_unavailable', message: 'The database connection is not configured.' }, 503);
    let began = false as boolean;
    try {
      return await fn(c, { sql, sqlRead: renoDbOf(sql), tx: (f) => inRenoTx(sql, (db) => { began = true; return f(db); }) });
    } catch (err) {
      if (err instanceof RenoError) return c.json({ error: err.code, message: err.message, ...(err.detail ?? {}) }, err.status);
      const capped = qtyCapRefusalOf(err);
      if (capped) return c.json(capped, 409);
      console.error('[renovation] request failed:', err);
      /* Still no connection after the tries in db/retryingSql, and no transaction has run. The screens ask a read again by
         themselves on a 503. */
      if (!began && isConnFailure(err)) {
        return c.json({ error: 'database_busy', message: `The database is busy right now${c.req.method === 'GET' ? '' : ', so nothing was saved'}. Please try again.` }, 503);
      }
      return c.json({ error: 'renovation_failed', message: 'Something went wrong; nothing was saved. Please try again.' }, 500);
    }
  };
}

/* A document answer for this caller: lines without their cost and supplier unless they may see product cost
   (lib/renovation-cost-guard.ts). */
const docOut = <T>(c: C, value: T): T => (canViewScmProductCost(c) ? value : stripLineCosts(value));
/* Sections as the caller saved them, with cost and supplier from the database unless they may see product cost. */
const docIn = async (c: C, db: RenoDb, sections: NormSection[] | undefined, before?: () => Promise<unknown>): Promise<NormSection[] | undefined> =>
  sections === undefined || canViewScmProductCost(c)
    ? sections
    : keepLineCosts(db, sections, actorOf(c).companyId, before ? previousLines(await before()) : []);

/* ── Sales scope (owner, 26 Dec 2026, decision 2 option A: a salesperson sees their own whole chain) ────────────── */

/** The caller's sales scope (lib/salesScope.ts): their own staff ids and their reports', or null for view-all. */
const salesScopeOf = (c: C): Promise<string[] | null> =>
  resolveSalesScopeIds(c.get('supabase'), c.env, c.get('houzsUser')?.id, canViewAllSales(c));

/** A quotation the caller may not see answers as one that does not exist, whatever is asked of it. */
async function refuseQuotationOutOfScope(c: C, idOrQuoteNo: string): Promise<void> {
  if (!(await quotationVisibleTo(c.get('supabase'), actorOf(c).companyId, await salesScopeOf(c), idOrQuoteNo))) {
    throw new RenoError(404, 'quotation_not_found', 'That quotation does not exist.');
  }
}

/** A variation order belongs to its sales order: one on an order the caller may not see answers as missing. */
async function refuseVoOutOfScope(c: C, idOrVoNo: string): Promise<void> {
  const scope = await salesScopeOf(c);
  if (scope === null) return;
  const sb = c.get('supabase');
  const vo = await sb.from('reno_variation_orders').select('so_doc_no')
    .eq(UUID_RE.test(idOrVoNo) ? 'id' : 'vo_no', idOrVoNo).eq('company_id', actorOf(c).companyId).maybeSingle();
  if (vo.error) throw new RenoError(503, 'database_busy', 'The variation order could not be read just now. Please try again.');
  const soDocNo = (vo.data as { so_doc_no: string } | null)?.so_doc_no;
  if (soDocNo === undefined) return; // the read itself answers that it does not exist
  const so = await sb.from('mfg_sales_orders').select(SO_SCOPE_COLS).eq('doc_no', soDocNo).maybeSingle();
  if (so.error) throw new RenoError(503, 'database_busy', 'The variation order could not be read just now. Please try again.');
  if (!so.data || !soRowInScope(so.data as SoScopeRow, scope)) {
    throw new RenoError(404, 'vo_not_found', 'That variation order does not exist.');
  }
}

/* ── Quotations ─────────────────────────────────────────────────────────── */

renovation.get('/quotations', handle(null, async (c, { sqlRead }) => {
  const projectId = c.req.query('projectId');
  const companyId = actorOf(c).companyId;
  const rows = await listQuotations(sqlRead, companyId, {
    projectId: projectId ? intParam(projectId, 'projectId') : null,
    status: c.req.query('status') || null,
    q: c.req.query('q') || null,
    ids: await visibleQuotationIds(c.get('supabase'), companyId, await salesScopeOf(c)),
  });
  return c.json({ quotations: rows, cutAt: rows.length >= QUOTATION_LIST_MAX ? QUOTATION_LIST_MAX : null });
}));

renovation.post('/quotations', handle(PERM.quote, async (c, { tx, sqlRead }) => {
  const b = await json(c);
  const header = need(normaliseHeader(b.header));
  const sections = await docIn(c, sqlRead, b.sections !== undefined ? need(normaliseSections(b.sections, 'doc', await loadUomsSql(sqlRead))) : undefined);
  const instalments = b.instalments !== undefined ? need(normaliseInstalments(b.instalments)) : undefined;
  const out = await tx((db) => createQuotation(db, actorOf(c), {
    projectId: b.projectId == null || b.projectId === '' ? null : intParam(b.projectId, 'projectId'), brandId: b.brandId ?? header.brandId ?? null, templateId: b.templateId ?? null, header, sections, instalments,
  }));
  return c.json(docOut(c, out), 201);
}));

renovation.get('/quotations/:id', handle(null, async (c, { sqlRead }) => {
  await refuseQuotationOutOfScope(c, param(c, 'id'));
  const rev = c.req.query('rev');
  return c.json(docOut(c, await getQuotation(sqlRead, param(c, 'id'), actorOf(c).companyId, rev ? intParam(rev, 'rev') : undefined)));
}));

renovation.put('/quotations/:id', handle(PERM.quote, async (c, { tx, sqlRead }) => {
  await refuseQuotationOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  const body = {
    version: intParam(b.version, 'version'),
    projectId: b.projectId === undefined ? undefined : b.projectId == null || b.projectId === '' ? null : intParam(b.projectId, 'projectId'),
    header: b.header !== undefined ? need(normaliseHeader(b.header)) : undefined,
    sections: await docIn(c, sqlRead, b.sections !== undefined ? need(normaliseSections(b.sections, 'doc', await loadUomsSql(sqlRead))) : undefined,
      () => getQuotation(sqlRead, param(c, 'id'), actorOf(c).companyId)),
    instalments: b.instalments !== undefined ? need(normaliseInstalments(b.instalments)) : undefined,
  };
  return c.json(docOut(c, await tx((db) => saveRevision(db, actorOf(c), param(c, 'id'), body))));
}));

renovation.post('/quotations/:id/revisions', handle(PERM.quote, async (c, { tx }) => {
  await refuseQuotationOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  return c.json(await tx((db) => newRevision(db, actorOf(c), param(c, 'id'), intParam(b.version, 'version'))), 201);
}));

renovation.post('/quotations/:id/status', handle(PERM.quote, async (c, { tx }) => {
  await refuseQuotationOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  const status = z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED']).safeParse(b.status);
  if (!status.success) throw new RenoError(400, 'invalid_status', 'Unknown quotation status.');
  const reason = z.string().trim().max(500).nullish().safeParse(b.reason);
  if (!reason.success) throw new RenoError(400, 'invalid_reason', 'Keep the reason to 500 characters or fewer.');
  return c.json(await tx((db) => setQuotationStatus(db, actorOf(c), param(c, 'id'), status.data as QuotationStatus, intParam(b.version, 'version'), reason.data || null)));
}));

/* Restore takes the same permission as the cancel it undoes; the status it goes back to is read from the cancel's own
   audit row, never sent by the screen (owner, 27 Dec 2026). */
renovation.post('/quotations/:id/restore', handle(PERM.quote, async (c, { tx }) => {
  await refuseQuotationOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  return c.json(await tx((db) => restoreQuotation(db, actorOf(c), param(c, 'id'), intParam(b.version, 'version'))));
}));

renovation.delete('/quotations/:id', handle(PERM.quote, async (c, { tx }) => {
  await refuseQuotationOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  return c.json(await tx((db) => deleteQuotation(db, actorOf(c), param(c, 'id'), intParam(b.version, 'version'))));
}));

renovation.post('/quotations/:id/convert', handle(PERM.quote, async (c, { tx, sqlRead }) => {
  await refuseQuotationOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  const actor = actorOf(c);
  const customer = z.object({
    customerName: z.string().max(200).optional(), customerPhone: z.string().max(50).optional(), unitNo: z.string().max(50).optional(),
    deliveryAddress: z.object({
      address1: z.string().max(200), address2: z.string().max(200), state: z.string().max(100), city: z.string().max(100), postcode: z.string().max(20), country: z.string().max(100),
    }).partial().optional(),
  }).safeParse(b);
  if (!customer.success) throw new RenoError(400, 'invalid_customer', 'Check the customer name, phone, unit and delivery address.');
  const out = await tx((db) => convertQuotationToSo(db, actor, param(c, 'id'), { version: intParam(b.version, 'version'), soDate: b.soDate ?? null, ...customer.data }));
  await onRenovationSoLinesChanged(out.docNo, sqlRead);
  const posting = await postContractAfterCommit(c, actor, out.docNo, out.soDate);
  return c.json({ ...out, posting }, 201);
}));

/* Finance: whether the ledger carries the contract as it stands, and posting it again when a post after commit was
   refused (acc/reno-ledger). REST only — no SQL transaction. */
const FINANCE_POST = 'scm.payment_voucher.post';

renovation.get('/sales-orders/:docNo/contract-posting', async (c) => {
  if (!hasHouzsPerm(c, FINANCE_POST)) return c.json({ error: 'forbidden', message: `You need the "${FINANCE_POST}" permission for this.` }, 403);
  const docNo = c.req.param('docNo');
  return c.json(await contractPostingState(c.get('supabase'), { companyId: actorOf(c).companyId, soDocNo: docNo }));
});

renovation.post('/sales-orders/:docNo/post-contract', async (c) => {
  if (!hasHouzsPerm(c, FINANCE_POST)) return c.json({ error: 'forbidden', message: `You need the "${FINANCE_POST}" permission for this.` }, 403);
  const actor = actorOf(c);
  try {
    const sb = c.get('supabase');
    const soDocNo = c.req.param('docNo');
    const r = await postContractChange(sb, { companyId: actor.companyId, soDocNo, date: null, actor: actor.name });
    if (!r.ok) return c.json(r, 409);
    /* A cancelled contract whose clearing was refused: clear it now (nothing to do answers 'not_cancelled' for a
       live one, which is not a failure here). */
    const cancel = await postContractCancel(sb, { companyId: actor.companyId, soDocNo, date: null, actor: actor.name });
    if (!cancel.ok && cancel.status !== 'not_cancelled') return c.json(cancel, 409);
    if (cancel.ok && cancel.status === 'posted') return c.json(cancel);
    return c.json(r);
  } catch (err) {
    console.error('[renovation] post contract failed:', err);
    return c.json({ ok: false, status: 'post_failed', reason: err instanceof Error ? err.message : String(err) }, 500);
  }
});

/** After commit: post the contract's change to its project accounts (acc/reno-ledger). A refusal leaves it unposted
    and is reported, never thrown — the next change posts the whole difference. */
async function postContractAfterCommit(c: C, actor: RenoActor, soDocNo: string, date: string): Promise<{ status: string; reason?: string }> {
  try {
    const r = await postContractChange(c.get('supabase'), { companyId: actor.companyId, soDocNo, date, actor: actor.name });
    return { status: r.status, reason: r.ok ? undefined : r.reason };
  } catch (err) {
    return { status: 'post_failed', reason: err instanceof Error ? err.message : String(err) };
  }
}

/** After an order became a contract: its payments move to the contract's customer and the contract posts. After the
    commit, so a refusal here never reads as "nothing was saved": each is reported on its own. */
export async function bookNewContract(c: C, actor: RenoActor, soDocNo: string, soDate: string): Promise<{ payments: RebookResult; posting: { status: string; reason?: string } }> {
  let payments: RebookResult;
  try {
    payments = await bookPaymentsOnCustomer(c.get('supabase'), { companyId: actor.companyId, soDocNo });
  } catch (err) {
    payments = { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
  return { payments, posting: await postContractAfterCommit(c, actor, soDocNo, soDate) };
}

renovation.post('/quotations/:id/save-as-template', handle(PERM.quote, async (c, { tx, sqlRead }) => {
  await refuseQuotationOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  const q = await getQuotation(sqlRead, param(c, 'id'), actorOf(c).companyId, b.revNo ? intParam(b.revNo, 'revNo') : undefined);
  return c.json(await tx((db) => createTemplate(db, actorOf(c), { name: String(b.name ?? ''), description: b.description, fromRevisionId: q.revision.id })), 201);
}));

/* ── Package templates ──────────────────────────────────────────────────── */

renovation.get('/templates', handle(null, async (c, { sqlRead }) =>
  c.json({ templates: await listTemplates(sqlRead, actorOf(c).companyId, c.req.query('all') === '1') })));

renovation.get('/templates/:id', handle(null, async (c, { sqlRead }) => c.json(docOut(c, await getTemplate(sqlRead, param(c, 'id'), actorOf(c).companyId)))));

const templateFields = (b: Record<string, any>, uoms: readonly UomDef[]) => ({
  name: b.name, brandId: b.brandId, description: b.description, printFormat: b.printFormat && (PRINT_FORMATS as readonly string[]).includes(b.printFormat) ? b.printFormat : undefined,
  termTemplateId: b.termTemplateId, docDiscountSen: b.docDiscountSen, docDiscountLabel: b.docDiscountLabel, promoLines: b.promoLines, active: b.active,
  sections: b.sections !== undefined ? need(normaliseSections(b.sections, 'doc', uoms)) : undefined,
  instalments: b.instalments !== undefined ? need(normaliseInstalments(b.instalments)) : undefined,
});

renovation.post('/templates', handle(PERM.quote, async (c, { tx, sqlRead }) => {
  const b = await json(c);
  const fields = templateFields(b, await loadUomsSql(sqlRead));
  fields.sections = await docIn(c, sqlRead, fields.sections);
  return c.json(docOut(c, await tx((db) => createTemplate(db, actorOf(c), fields))), 201);
}));

renovation.put('/templates/:id', handle(PERM.quote, async (c, { tx, sqlRead }) => {
  const b = await json(c);
  const fields = templateFields(b, await loadUomsSql(sqlRead));
  fields.sections = await docIn(c, sqlRead, fields.sections, () => getTemplate(sqlRead, param(c, 'id'), actorOf(c).companyId));
  await tx((db) => saveTemplate(db, actorOf(c), param(c, 'id'), fields));
  return c.json({ ok: true });
}));

/* ── Payment terms and letterheads ──────────────────────────────────────── */

renovation.get('/terms', handle(null, async (c, { sqlRead }) => {
  const kind = c.req.query('kind');
  return c.json({ templates: await listTermTemplates(sqlRead, actorOf(c).companyId, kind === 'PO' || kind === 'CUSTOMER' ? kind : null) });
}));

renovation.post('/terms', handle(PERM.terms, async (c, { tx }) => {
  const b = await json(c);
  return c.json(await tx((db) => saveTermTemplate(db, actorOf(c), null, b)), 201);
}));

renovation.put('/terms/:id', handle(PERM.terms, async (c, { tx }) => {
  const b = await json(c);
  return c.json(await tx((db) => saveTermTemplate(db, actorOf(c), param(c, 'id'), b)));
}));

renovation.get('/brands', handle(null, async (c, { sqlRead }) => c.json({ brands: await listBrandProfiles(sqlRead, actorOf(c).companyId) })));

renovation.put('/brands/:brandId', handle(PERM.terms, async (c, { tx }) => {
  const b = await json(c);
  await tx((db) => saveBrandProfile(db, actorOf(c), intParam(param(c, 'brandId'), 'brandId'), b));
  return c.json({ ok: true });
}));

/* ── Lookups for the editors ────────────────────────────────────────────── */

renovation.get('/lookups/products', handle(null, async (c, { sqlRead }) => {
  const q = (c.req.query('q') ?? '').trim();
  const seesCost = canViewScmProductCost(c);
  const rows = await sqlRead.q(
    `select p.code, p.name, p.category::text as category, to_jsonb(p) ->> 'sub_category' as sub_category, to_jsonb(p) ->> 'uom' as uom,
            p.cost_price_sen,
            -- A bedframe / sofa / mattress keeps its supplier COST in base_price_sen / price1_sen (the engine's shape,
            -- lib/cost-anchor-sync.ts), so only an explicit selling price may default the contract line's price.
            case when p.category::text in ('BEDFRAME', 'SOFA', 'MATTRESS') then coalesce(p.sell_price_sen, 0)
                 else coalesce(p.sell_price_sen, p.base_price_sen, p.price1_sen, 0) end as sell_price_sen,
            b.supplier_id, s.name as supplier_name, b.unit_price_sen as binding_cost_sen
       from scm.mfg_products p
       left join lateral (select supplier_id, unit_price_sen from scm.supplier_material_bindings smb
                           where smb.item_code = p.code and smb.company_id = p.company_id
                           order by smb.is_main_supplier desc, smb.is_cost_anchor desc, smb.created_at limit 1) b on true
       left join scm.suppliers s on s.id = b.supplier_id
      where p.company_id = $1 and p.status = 'ACTIVE' and p.code not like 'RENO-%'
        and ($2 = '' or p.code ilike '%' || $2 || '%' or p.name ilike '%' || $2 || '%')
        and ($3::text is null or p.company_side is null or p.company_side = $3::text)
      order by lower(p.code) = lower($2) desc, (p.code ilike 'RN-%') desc, p.code
      limit 50`,
    [actorOf(c).companyId, q, await callerCompanySide(c).catch(() => null)],
  );
  return c.json({
    products: rows.map((r) => ({
      code: r.code, name: r.name, category: r.category, group: categoryGroupOf(r.category), subCategory: r.sub_category, uom: r.uom,
      costSen: seesCost ? Number(r.binding_cost_sen ?? r.cost_price_sen ?? 0) : 0, sellPriceSen: Number(r.sell_price_sen ?? 0),
      supplierId: seesCost ? r.supplier_id : null, supplierName: seesCost ? r.supplier_name : null,
    })),
  });
}));

renovation.get('/lookups/projects', handle(null, async (c, { sqlRead }) => {
  const q = (c.req.query('q') ?? '').trim();
  const rows = await sqlRead.q(
    `select p.id, p.code, p.name, p.stage, p.status,
            (select o.doc_no from scm.mfg_sales_orders o where o.project_id = p.id and o.so_kind = 'RENOVATION' and o.status <> 'CANCELLED' limit 1) as contract_doc_no
       from public.projects p
      where p.archived_at is null and p.company_id = $2 and p.project_kind = 'renovation'
        and ($1 = '' or p.name ilike '%' || $1 || '%' or coalesce(p.code, '') ilike '%' || $1 || '%')
      order by p.id desc limit 50`,
    [q, actorOf(c).companyId],
  );
  return c.json({ projects: rows.map((r) => ({ id: Number(r.id), code: r.code, name: r.name, stage: r.stage, status: r.status, contractDocNo: r.contract_doc_no })) });
}));

/* ── Renovation sales order (contract) ──────────────────────────────────── */

renovation.get('/sales-orders/:docNo', handle(null, async (c, { sqlRead }) => {
  const docNo = param(c, 'docNo');
  const companyId = actorOf(c).companyId;
  /* Purchasing raises POs from a contract they did not sell. */
  if (!hasHouzsPerm(c, PERM.poSplit)) await refuseContractOutOfScope(c, docNo);
  const contract = await readContract(sqlRead, docNo, companyId);
  return c.json(docOut(c, { ...contract, billing: await billingView(sqlRead, docNo, companyId) }));
}));

renovation.patch('/sales-orders/:docNo', handle(PERM.quote, async (c, { tx }) => {
  const refused = pageEditRefusal(c, 'scm.sales.orders');
  if (refused) return refused;
  await refuseContractOutOfScope(c, param(c, 'docNo'));
  const b = await json(c);
  const header = b.header !== undefined ? need(normaliseHeader(b.header)) : undefined;
  return c.json(await tx((db) => patchContract(db, actorOf(c), param(c, 'docNo'), {
    version: intParam(b.version, 'version'), header, sections: Array.isArray(b.sections) ? b.sections : undefined,
    /* Cost and supplier are left as stored when the caller may not see product cost. */
    lines: Array.isArray(b.lines)
      ? (canViewScmProductCost(c) ? b.lines : b.lines.map(({ supplierId: _s, unitCostSen: _u, ...rest }: Record<string, unknown>) => rest))
      : undefined,
  })));
}));

renovation.post('/sales-orders/:docNo/status', handle(PERM.quote, async (c, { tx }) => {
  const refused = pageEditRefusal(c, 'scm.sales.orders');
  if (refused) return refused;
  await refuseContractOutOfScope(c, param(c, 'docNo'));
  const b = await json(c);
  const s = z.enum(['RENO_CONFIRMED', 'RENO_IN_PROGRESS', 'RENO_COMPLETED', 'CLOSED', 'CANCELLED']).safeParse(b.status);
  if (!s.success) throw new RenoError(400, 'invalid_status', 'Unknown contract status.');
  const actor = actorOf(c);
  const docNo = param(c, 'docNo');
  const note = typeof b.note === 'string' ? b.note : undefined;
  if (s.data === 'CANCELLED') return c.json(await cancelContract(c, tx, docNo, note));
  return c.json(await tx((db) => setContractStatus(db, actor, docNo, s.data as RenoSoStatus, note)));
}));

/* A billed contract needs finance; the contract and every issued document on it must be posted first, so the clearing
   after commit sees the whole advance (acc/reno-ledger cancelGate). */
async function cancelContract(c: C, tx: <T>(f: (db: RenoDb) => Promise<T>) => Promise<T>, docNo: string, note?: string) {
  const actor = actorOf(c);
  const gate = await cancelGate(c.get('supabase'), { companyId: actor.companyId, soDocNo: docNo, isFinance: hasHouzsPerm(c, FINANCE_POST) });
  if (!gate.ok) throw new RenoError(gate.status === 'forbidden' ? 403 : gate.status === 'load_failed' ? 503 : 409, gate.status, gate.reason);
  const out = await tx((db) => setContractStatus(db, actor, docNo, 'CANCELLED', note));
  /* After commit: clear the part never invoiced from the advance (acc/reno-ledger). A refusal is reported, never
     thrown; finance posts it again from the contract. */
  let posting: { status: string; reason?: string };
  try {
    const r = await postContractCancel(c.get('supabase'), { companyId: actor.companyId, soDocNo: docNo, date: null, actor: actor.name });
    posting = { status: r.status, reason: r.ok ? undefined : r.reason };
  } catch (err) {
    posting = { status: 'post_failed', reason: err instanceof Error ? err.message : String(err) };
  }
  /* What was paid in AutoCount no longer counts on the contract: it is the customer's credit again
     (acc/reno-paid-before-golive). Its invoices may not go on reading PAID by it. */
  await recomputeSiPaidForOrder(c.get('supabase'), docNo, actor.companyId);
  return { ...out, posting };
}

/** The end of a contract's cancel request: the SO status route's approvals have passed, so this is the cancel itself. */
export const cancelContractFromSoRoute = (c: C, docNo: string): Promise<Response> =>
  handle(null, async (ctx, { tx }) => {
    const b = (await ctx.req.json().catch(() => ({}))) as { reason?: unknown };
    return ctx.json(await cancelContract(ctx, tx, docNo, typeof b.reason === 'string' ? b.reason : undefined));
  })(c);

/* Finance: a credit note that lowers the contract (a special discount, less work, a refund). Needs the billing
   permission and finance's posting permission; the journal posts after commit. */
renovation.post('/sales-orders/:docNo/credit', handle(PERM.bill, async (c, { sql, tx }) => {
  if (!hasHouzsPerm(c, FINANCE_POST)) return c.json({ error: 'forbidden', message: `You need the "${FINANCE_POST}" permission for this.` }, 403);
  const b = await json(c);
  const actor = actorOf(c);
  const docNo = param(c, 'docNo');
  const result = await tx((db) => creditContract(db, actor, docNo, {
    amountSen: intParam(b.amountSen, 'amountSen'), reason: typeof b.reason === 'string' ? b.reason : '', noteDate: typeof b.noteDate === 'string' ? b.noteDate : null,
  }));
  const posting = await postNoteAfterCommit(c, actor, result.creditNoteId);
  await billPaidOnContract(c, sql, docNo);
  return c.json({ ...result, posting, einvoiceWarning: await warningAfterPosting(c, actor, 'CREDIT_NOTE', result.noteNumber) }, 201);
}));

/** While e-invoice is on: what the posted document's e-invoice still lacks (acc/einvoice-outbox). Null otherwise; never thrown. */
async function warningAfterPosting(c: C, actor: RenoActor, kind: DocKind, docNumber: string | undefined): Promise<string | null> {
  if (!docNumber) return null;
  try { return await einvoiceWarning(c.get('supabase'), actor.companyId, kind, docNumber); } catch { return null; }
}

/** After commit: post a renovation credit note (acc/credit-notes → acc/reno-ledger). Reported, never thrown. */
async function postNoteAfterCommit(c: C, actor: RenoActor, creditNoteId: string): Promise<{ status: string; reason?: string }> {
  try {
    const sb = c.get('supabase');
    const { data: note, error } = await sb.from('acc_credit_notes').select(CREDIT_NOTE_HEADER).eq('id', creditNoteId).single();
    if (error || !note) return { status: 'load_failed', reason: error?.message };
    const r = await postCreditNote(sb, { companyId: actor.companyId, note: note as never, actor: actor.name });
    return { status: r.status, reason: r.ok ? undefined : r.reason };
  } catch (err) {
    return { status: 'post_failed', reason: err instanceof Error ? err.message : String(err) };
  }
}

/* The PO split preview prices each PO at cost: only for whoever raises the POs (owner, 27 Nov 2026: sales see no costs). */
renovation.get('/sales-orders/:docNo/po-split', handle(PERM.poSplit, async (c, { sqlRead }) =>
  c.json(await previewPoSplit(sqlRead, param(c, 'docNo'), actorOf(c).companyId))));

renovation.post('/sales-orders/:docNo/po-split', handle(PERM.poSplit, async (c, { tx }) => {
  const b = await json(c);
  return c.json(await tx((db) => raisePos(db, actorOf(c), param(c, 'docNo'), {
    supplierIds: Array.isArray(b.supplierIds) ? b.supplierIds.map(String) : null, poDate: b.poDate ?? null, expectedAt: b.expectedAt ?? null,
  })), 201);
}));

renovation.get('/sales-orders/:docNo/billing', handle(null, async (c, { sqlRead }) => {
  const { companyId } = actorOf(c);
  await refuseContractOutOfScope(c, param(c, 'docNo'));
  const view = await billingView(sqlRead, param(c, 'docNo'), companyId);
  return c.json({ ...view, autoBill: await autoBillState(sqlRead, companyId, view) });
}));

/* "Hold invoices" on a contract: while it is on, the system does not invoice its paid instalments (lib/
   renovation-auto-bill). A person still can. Taken off, what is paid already is invoiced at once. */
renovation.put('/sales-orders/:docNo/bill-hold', handle(null, async (c, { sql, tx }) => {
  const docNo = param(c, 'docNo');
  const refused = await billRefusal(c, docNo);
  if (refused) return refused;
  const { hold } = await json(c);
  if (typeof hold !== 'boolean') throw new RenoError(400, 'invalid_body', 'Send hold: true or false.');
  await tx((db) => setBillHold(db, actorOf(c), docNo, hold));
  return c.json({ ok: true, hold, invoices: hold ? [] : await billPaidOnContract(c, sql, docNo, actorOf(c)) });
}));

/* A contract's payment terms set again from a template, while nothing is billed (lib/renovation-terms). */
renovation.post('/sales-orders/:docNo/instalments/terms', handle(PERM.terms, async (c, { sql, tx }) => {
  const b = await json(c);
  const actor = actorOf(c);
  const saved = await tx((db) => applyTermsToContract(db, actor.companyId, param(c, 'docNo'), String(b.templateId ?? '')));
  await billPaidOnContract(c, sql, saved.soDocNo);
  return c.json(saved);
}));

/** May the caller bill this contract's instalments? scm.renovation.bill bills any; scm.renovation.bill_own (every
    salesperson, chew 21 Nov 2026) only an order in the caller's sales scope: their own, their downline's, one shared
    with them or open to all (the rule every sales-order read follows, lib/salesScope). An order out of scope answers
    as one that does not exist. */
async function scopedRefusal(c: C, docNo: string, allPerm: string, ownPerm: string, verb: string): Promise<Response | null> {
  if (hasHouzsPerm(c, allPerm)) return null;
  if (!hasHouzsPerm(c, ownPerm)) return c.json({ error: 'forbidden', message: `You need the "${allPerm}" permission for this.` }, 403);
  const sb = c.get('supabase');
  const { data, error } = await sb.from('mfg_sales_orders').select('salesperson_id, access_staff_ids, open_to_all')
    .eq('doc_no', docNo).eq('company_id', actorOf(c).companyId).maybeSingle();
  if (error) return c.json({ error: 'load_failed', message: `The sales order could not be read; nothing was ${verb}. Please try again.` }, 500);
  const so = data as { salesperson_id?: string | null; access_staff_ids?: string[] | null; open_to_all?: boolean | null } | null;
  const out = !so || await soDocOutOfScope(sb, c.env, c.get('houzsUser')?.id, canViewAllSales(c), {
    salespersonId: so.salesperson_id, accessStaffIds: so.access_staff_ids, openToAll: so.open_to_all,
  });
  return out ? c.json({ error: 'so_not_found', message: `Sales order ${docNo} does not exist.` }, 404) : null;
}

/** One contract is read and changed only by whoever may see its sales order (owner, 29 Dec 2026). */
async function refuseContractOutOfScope(c: C, docNo: string): Promise<void> {
  if (await salesOrderHidden(c, docNo)) throw new RenoError(404, 'so_not_found', `Sales order ${docNo} does not exist.`);
}

const billRefusal = (c: C, docNo: string) => scopedRefusal(c, docNo, PERM.bill, PERM.billOwn, 'billed');

renovation.put('/sales-orders/:docNo/instalments', handle(null, async (c, { sql, tx }) => {
  const refused = await scopedRefusal(c, param(c, 'docNo'), PERM.terms, PERM.quote, 'changed')
    ?? (hasHouzsPerm(c, PERM.terms) ? null : pageEditRefusal(c, 'scm.sales.orders'));
  if (refused) return refused;
  const requestBody = await json(c);
  const rows = need(normaliseInstalments(requestBody.instalments));
  /* After a payment is recorded only finance may change the split (lib/renovation-terms setContractInstalments). */
  const afterPayment = requestBody.afterPayment === true;
  if (afterPayment && !(hasHouzsPerm(c, PERM.terms) && hasHouzsPerm(c, 'scm.payment_voucher.post'))) {
    return c.json({ error: 'forbidden', message: 'Changing the payment terms after a payment needs the "scm.renovation.terms" and "scm.payment_voucher.post" permissions.' }, 403);
  }
  const saved = await tx((db) => setContractInstalments(db, actorOf(c), param(c, 'docNo'), rows, hasHouzsPerm(c, PERM.terms), afterPayment));
  /* An ordinary order on a renovation project becomes its contract once its terms are in (finance, 22 Dec 2026): the
     terms of a job keyed before they were known are set here later. Imported here: renovation-new-order imports this file. */
  const { signOrderNow } = await import('./renovation-new-order');
  const contract = await signOrderNow(c, param(c, 'docNo'));
  /* Signing bills what is paid; a contract already signed is billed here, on its new split. */
  if (!contract) await billPaidOnContract(c, sql, saved.soDocNo);
  return c.json({ ...saved, ...(contract ? { contract } : {}) });
}));

renovation.put('/sales-orders/:docNo/payment-terms', handle(null, async (c, { sql, tx }) => {
  if (!hasHouzsPerm(c, PERM.termsSigned)) return c.json({ error: 'forbidden', message: 'Your access does not include changing payment terms on signed orders.' }, 403);
  const refused = pageEditRefusal(c, 'scm.sales.orders');
  if (refused) return refused;
  const docNo = param(c, 'docNo');
  await refuseContractOutOfScope(c, docNo);
  const payments = parseSignedPayments((await json(c)).payments);
  const saved = await tx((db) => setSignedPaymentTerms(db, actorOf(c), docNo, payments));
  await billPaidOnContract(c, sql, saved.soDocNo);
  return c.json(saved);
}));

/* Self-check (finance, 22 Dec 2026): the ordinary orders on a renovation project that are not contracts yet, with why
   each waits, and signing the ones nothing stops. The same step as saving them (routes/renovation-new-order). */
renovation.get('/orders-to-sign', handle(FINANCE_POST, async (c) => {
  const { listOrdersToSign } = await import('./renovation-new-order');
  const orders = await listOrdersToSign(c);
  return c.json({ orders: orders ?? [], signsContracts: orders !== null });
}));

renovation.post('/orders-to-sign/run', handle(FINANCE_POST, async (c) => {
  const { listOrdersToSign, signOrderNow } = await import('./renovation-new-order');
  const ready = (await listOrdersToSign(c) ?? []).filter((o) => o.waits === null);
  const results: Array<{ docNo: string; signed: boolean; reason: string | null }> = [];
  for (const o of ready) {
    const r = await signOrderNow(c, o.docNo);
    results.push({ docNo: o.docNo, signed: r?.signed === true, reason: r === null ? 'It could not be read just now, or it is no longer waiting.' : r.signed ? null : r.reason });
  }
  return c.json({ results });
}));

/* Self-check (owner, 29 Dec 2026): the instalments paid in full with no invoice, with why each has none; the company's
   switch for the system to issue them by itself; and issuing the ones nothing stops now. A run stops in time and says how
   many are left, and the page asks again. */
const PAID_STAGES_RUN_MS = 12_000;

renovation.get('/paid-stages', handle(FINANCE_POST, async (c, { sqlRead }) => {
  const { companyId } = actorOf(c);
  return c.json({ on: await autoBillOn(sqlRead, companyId), stages: await listPaidStages(sqlRead, companyId) });
}));

renovation.put('/paid-stages/auto', handle(FINANCE_POST, async (c, { tx }) => {
  const { on } = await json(c);
  if (typeof on !== 'boolean') throw new RenoError(400, 'invalid_body', 'Send on: true or false.');
  await tx((db) => setAutoBill(db, actorOf(c), on));
  return c.json({ ok: true, on });
}));

renovation.post('/paid-stages/run', handle(FINANCE_POST, async (c, { sql, sqlRead }) => {
  if (!hasHouzsPerm(c, PERM.bill)) return c.json({ error: 'forbidden', message: `You need the "${PERM.bill}" permission for this.` }, 403);
  const actor = actorOf(c);
  const ready = (await listPaidStages(sqlRead, actor.companyId)).filter((s) => s.why === 'ready');
  return c.json(await billPaidStages({ sql, sb: c.get('supabase') }, { actor, soDocNos: ready.map((s) => s.soDocNo), person: true, startWithinMs: PAID_STAGES_RUN_MS }));
}));

renovation.post('/sales-orders/:docNo/instalments/:id/bill', handle(null, async (c, { tx }) => {
  const refused = await billRefusal(c, param(c, 'docNo'));
  if (refused) return refused;
  const b = await json(c);
  const actor = actorOf(c);
  const result = await tx((db) => billInstalment(db, actor, param(c, 'docNo'), param(c, 'id'), {
    invoiceDate: b.invoiceDate ?? null, expectedAmountSen: intParam(b.expectedAmountSen, 'expectedAmountSen'), confirmCreditNote: b.confirmCreditNote === true,
    amountSen: b.amountSen === undefined || b.amountSen === null ? null : intParam(b.amountSen, 'amountSen'),
  }));
  // After commit: book the journal. A failure leaves the document unposted (the engine's own
  // confirm / resync paths post it later) and is reported, never thrown.
  let posting: { status: string; reason?: string } = { status: 'not_needed' };
  try {
    const sb = c.get('supabase');
    if (result.kind === 'INVOICE' && result.invoiceNumber) {
      const r = await postSiRevenue(sb, result.invoiceNumber);
      posting = { status: r.status, reason: 'reason' in r ? r.reason : undefined };
    } else if (result.kind === 'CREDIT_NOTE' && result.creditNoteId) {
      posting = await postNoteAfterCommit(c, actor, result.creditNoteId);
    }
  } catch (err) {
    posting = { status: 'post_failed', reason: err instanceof Error ? err.message : String(err) };
  }
  const creditApplied = result.kind === 'INVOICE' && result.salesInvoiceId ? await settleNewBill(c.get('supabase'), result.salesInvoiceId, c.get('user')?.id) : 0;
  const einvoice = result.kind === 'INVOICE' ? await warningAfterPosting(c, actor, 'INVOICE', result.invoiceNumber)
    : result.kind === 'CREDIT_NOTE' ? await warningAfterPosting(c, actor, 'CREDIT_NOTE', result.noteNumber) : null;
  return c.json({ ...result, posting, creditApplied, einvoiceWarning: einvoice }, 201);
}));

/* ── Variation orders ───────────────────────────────────────────────────── */

renovation.post('/sales-orders/:docNo/variation-orders', handle(PERM.quote, async (c, { tx }) => {
  const refused = pageEditRefusal(c, 'scm.sales.amendments');
  if (refused) return refused;
  await refuseContractOutOfScope(c, param(c, 'docNo'));
  const s = voFirstSaveSchema.safeParse(await json(c));
  if (!s.success) throw new RenoError(400, 'invalid_edits', 'Send the lines to change.');
  return c.json(await tx((db) => createVoWithEdits(db, actorOf(c), param(c, 'docNo'), s.data)), 201);
}));

renovation.get('/variation-orders/:id', handle(null, async (c, { sqlRead }) => {
  await refuseVoOutOfScope(c, param(c, 'id'));
  return c.json(docOut(c, await readVo(sqlRead, param(c, 'id'), actorOf(c).companyId)));
}));

renovation.put('/variation-orders/:id', handle(PERM.quote, async (c, { tx, sqlRead }) => {
  await refuseVoOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  const uoms = await loadUomsSql(sqlRead);
  const sections = await docIn(c, sqlRead, b.sections !== undefined ? need(normaliseSections(b.sections, 'vo', uoms)) : undefined,
    () => readVo(sqlRead, param(c, 'id'), actorOf(c).companyId));
  return c.json(docOut(c, await tx((db) => saveVo(db, actorOf(c), param(c, 'id'), {
    version: intParam(b.version, 'version'), title: typeof b.title === 'string' ? b.title : undefined, docDate: b.docDate ?? undefined,
    sections,
  }))));
}));

const lineEditSchema = z.object({
  soItemId: z.guid(), qty: z.number().int().min(1).optional(), measure: z.number().positive().max(1_000_000).nullable().optional(),
  itemCode: z.string().max(80).optional(), unitPriceSen: z.number().int().min(0).optional(),
  remove: z.boolean().optional(), variants: z.record(z.string(), z.unknown()).optional(), remark: z.string().max(500).optional(),
  label: z.string().max(300).optional(),
});
const lineAddSchema = z.object({
  room: z.string().max(120), itemCode: z.string().min(1).max(80), qty: z.number().int().min(1), measure: z.number().positive().max(1_000_000).nullable().optional(),
  unitPriceSen: z.number().int().min(0),
  variants: z.record(z.string(), z.unknown()).optional(), remark: z.string().max(500).optional(), fromPackageId: z.guid().nullable().optional(),
  label: z.string().max(300).optional(),
});

const voEditsSchema = z.object({ lines: z.array(lineEditSchema).max(200), adds: z.array(lineAddSchema).max(200) });
const voFirstSaveSchema = z.object({
  title: z.string().max(200).optional(), docDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), edits: voEditsSchema.optional(),
});

renovation.put('/variation-orders/:id/edits', handle(PERM.quote, async (c, { tx }) => {
  await refuseVoOutOfScope(c, param(c, 'id'));
  const s = z.object({
    version: z.number().int(), title: z.string().max(200).optional(), docDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    edits: voEditsSchema,
  }).safeParse(await json(c));
  if (!s.success) throw new RenoError(400, 'invalid_edits', 'Send the lines to change.');
  const { version, title, docDate, edits } = s.data;
  return c.json(await tx((db) => saveVoEdits(db, actorOf(c), param(c, 'id'), { version, title, docDate, edits })));
}));

renovation.post('/variation-orders/:id/status', handle(PERM.quote, async (c, { tx }) => {
  await refuseVoOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  const s = z.enum(['DRAFT', 'SENT', 'CANCELLED']).safeParse(b.status);
  if (!s.success) throw new RenoError(400, 'invalid_status', 'Use the approve action to approve a variation order.');
  return c.json(await tx((db) => setVoStatus(db, actorOf(c), param(c, 'id'), s.data, intParam(b.version, 'version'))));
}));

renovation.post('/variation-orders/:id/approve', handle(PERM.voApply, async (c, { sql, tx, sqlRead }) => {
  await refuseVoOutOfScope(c, param(c, 'id'));
  const b = await json(c);
  const actor = actorOf(c);
  const out = await tx((db) => approveVo(db, actor, param(c, 'id'), {
    version: intParam(b.version, 'version'), signedName: typeof b.signedName === 'string' ? b.signedName : null, signedAt: b.signedAt ?? null,
  }));
  await onRenovationSoLinesChanged(out.soDocNo, sqlRead);
  const posting = await postContractAfterCommit(c, actor, out.soDocNo, out.docDate);
  await billPaidOnContract(c, sql, out.soDocNo);
  return c.json({ ...out, posting });
}));

/* Qty, SKU or price edited on a contract line (SO page, project PO tab): one VO raised and approved for you. */
renovation.post('/sales-orders/:docNo/line-edits', handle(PERM.voApply, async (c, ctx) => {
  /* From the project page, purchasing and whoever handles a step of the project change lines they did not sell. */
  if (!hasHouzsPerm(c, PERM.poSplit) && !(await handlesTheProject(c, param(c, 'docNo')))) await refuseContractOutOfScope(c, param(c, 'docNo'));
  const b = await json(c);
  const s = z.object({
    title: z.string().max(200).optional(),
    edits: z.array(lineEditSchema).max(200).default([]),
    adds: z.array(lineAddSchema).max(200).default([]),
    discountSen: z.number().int().min(0).max(2_000_000_000).optional(),
    discountRemark: z.string().max(500).optional(),
  }).safeParse(b);
  if (!s.success) throw new RenoError(400, 'invalid_edits', 'Send the lines to change.');
  return c.json(await runQuickVo(c, ctx, param(c, 'docNo'), s.data.edits, s.data.adds, s.data.title ?? 'Changed on the order', s.data.discountSen, s.data.discountRemark));
}));

/* A contract AutoCount booked before go-live whose amount was seeded wrong (acc/reno-golive-correction; finance, 8 Dec
   2026: KL 48). { contractSen, receivedSen, dryRun? } → dryRun: { ok, preview }; else the package price, the seeded
   amount and paid are corrected in one transaction, with a History entry; the ledger has nothing to post (the posting
   check is returned to show it). Finance's alone (the ledger's post permission) on top of applying VOs. */
renovation.post('/sales-orders/:docNo/golive-correction', handle(PERM.voApply, async (c, { sql, tx, sqlRead }) => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.post')) {
    return c.json({ error: 'forbidden', message: "Only finance (the ledger's post permission) can correct a contract to AutoCount's figures." }, 403);
  }
  const s = z.object({ contractSen: z.number().int(), receivedSen: z.number().int(), dryRun: z.boolean().optional() }).safeParse(await json(c));
  if (!s.success) throw new RenoError(400, 'invalid_body', 'Send contractSen and receivedSen, in sen.');
  const actor = actorOf(c);
  const input = { soDocNo: param(c, 'docNo'), contractSen: s.data.contractSen, receivedSen: s.data.receivedSen };
  const paidNow = (await paidBeforeGoLiveOf(c.get('supabase'), actor.companyId, [input.soDocNo])).get(input.soDocNo) ?? null;
  const preview = goLiveCorrectionPreview(await readGoLiveCorrectionState(sqlRead, actor.companyId, input.soDocNo), input, paidNow);
  if (s.data.dryRun) return c.json({ ok: true, preview });
  if (preview.problems.length) return c.json({ error: 'goLive_correction_refused', message: `Nothing was changed: ${preview.problems.join(' ')}`, preview }, 409);
  try {
    await tx(async (db) => {
      const state = await readGoLiveCorrectionState(db, actor.companyId, input.soDocNo, true);
      const problems = goLiveCorrectionProblems(state, input);
      if (problems.length) throw new RenoError(409, 'goLive_correction_refused', `Nothing was changed: ${problems.join(' ')}`);
      await applyGoLiveCorrection(db, actor.companyId, state, input, actor.name);
    });
  } catch (err) {
    if (err instanceof RenoError) throw err;
    /* Finance's own tool: say what the database refused, so it can be fixed (the transaction rolled back). */
    console.error('[renovation] go-live correction failed:', err);
    return c.json({ error: 'goLive_correction_failed', message: `Nothing was changed: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }
  await onRenovationSoLinesChanged(input.soDocNo, sqlRead);
  const sb = c.get('supabase');
  const paidAfter = (await paidBeforeGoLiveOf(sb, actor.companyId, [input.soDocNo])).get(input.soDocNo) ?? null;
  /* The contract now equals its seeded amount: 'in_step', nothing to post. */
  const posting = await contractPostingState(sb, { companyId: actor.companyId, soDocNo: input.soDocNo });
  await billPaidOnContract(c, sql, input.soDocNo);
  return c.json({ ok: true, contractSen: input.contractSen, paidSen: paidAfter, posting });
}));

/* An ordinary sales order turned into the renovation contract it should have been (lib/renovation-from-order; owner,
   19 Dec 2026). { customerCode?, advanceAccountCode?, receivedSen?, version, dryRun? } → dryRun: { ok, preview }; else
   the order becomes a contract in one transaction, then its payments move to the contract's customer and the contract
   posts. Each of those can be refused on its own and is reported; sending it again on an order turned here finishes
   only what is left. Finance's alone (the ledger's post permission). */
const TURN_BODY = z.object({
  customerCode: z.string().nullish(), advanceAccountCode: z.string().nullish(), receivedSen: z.number().int().nullish(),
  version: z.number().int().optional(), dryRun: z.boolean().optional(),
});

renovation.post('/sales-orders/:docNo/turn-into-contract', handle(FINANCE_POST, async (c, { sql, tx, sqlRead }) => {
  const s = TURN_BODY.safeParse(await json(c));
  if (!s.success) throw new RenoError(400, 'invalid_body', 'Send customerCode, advanceAccountCode, receivedSen (in sen) and the version of the order.');
  const actor = actorOf(c);
  const input: TurnInput = {
    soDocNo: param(c, 'docNo'), customerCode: s.data.customerCode?.trim() || null, advanceAccountCode: s.data.advanceAccountCode?.trim() || null,
    receivedSen: s.data.receivedSen ?? null,
  };
  const facts = await readTurnFacts(sqlRead, actor.companyId, input);
  const preview = turnPreview(facts, input, await suggestAccounts(sqlRead, actor.companyId, facts));
  if (s.data.dryRun) return c.json({ ok: true, preview });
  if (preview.problems.length) return c.json({ error: 'order_not_ready', message: `Nothing was changed: ${preview.problems.join(' ')}`, preview }, 409);
  if (!preview.turned) {
    if (s.data.version === undefined) throw new RenoError(400, 'invalid_body', 'Send the version of the order that was checked.');
    const version = s.data.version;
    await tx((db) => turnOrderIntoContract(db, actor, input, version));
    await onRenovationSoLinesChanged(input.soDocNo, sqlRead);
  }
  const booked = await bookNewContract(c, actor, input.soDocNo, preview.soDate);
  await billPaidOnContract(c, sql, input.soDocNo);
  return c.json({ ok: true, soDocNo: input.soDocNo, ...booked });
}));

async function runQuickVo(
  c: C, ctx: Ctx, docNo: string, edits: QuickLineEdit[], adds: QuickLineAdd[], title: string,
  discountSen?: number, discountRemark?: string,
) {
  const actor = actorOf(c);
  const out = await ctx.tx((db) => quickVo(db, actor, docNo, edits, adds, title, discountSen, discountRemark));
  await onRenovationSoLinesChanged(out.soDocNo, ctx.sqlRead);
  const posting = await postContractAfterCommit(c, actor, out.soDocNo, out.docDate);
  await billPaidOnContract(c, ctx.sql, out.soDocNo);
  return { voNo: out.voNo, netSen: out.netSen, revisedContractSen: out.revisedContractSen, flags: out.flags, posting };
}

renovation.get('/sales-orders/:docNo/po-flags', handle(null, async (c, { sqlRead }) => c.json({ flags: await listPoFlags(sqlRead, param(c, 'docNo')) })));

/* One flag as it is now, this company only (AI connector gap brief, 16 Dec 2026: shown before "resolve" and checked again
   at approval). The same open read as the order's flag list above. */
renovation.get('/po-flags/:id', handle(null, async (c, { sqlRead }) => {
  const flag = (await sqlRead.q(
    `select id, action, new_qty, status, note, created_at::text as created_at, resolved_at::text as resolved_at, resolved_by
       from scm.reno_po_line_flags where id = $1 and company_id = $2`,
    [param(c, 'id'), actorOf(c).companyId],
  )).at(0);
  return flag ? c.json({ flag }) : c.json({ error: 'flag_not_found', message: 'That flag does not exist.' }, 404);
}));

renovation.post('/po-flags/:id/resolve', handle(PERM.poSplit, async (c, { tx }) => {
  await tx((db) => resolvePoFlag(db, actorOf(c), param(c, 'id')));
  return c.json({ ok: true });
}));

/* ── PO payment schedule ────────────────────────────────────────────────── */

renovation.get('/purchase-orders/:poId/schedule', handle(null, async (c, { sqlRead }) =>
  c.json(await readPoSchedule(sqlRead, param(c, 'poId'), actorOf(c).companyId))));

renovation.put('/purchase-orders/:poId/schedule', handle(PERM.poSplit, async (c, { tx }) => {
  const b = await json(c);
  const rows = need(normalisePoSchedule(b.instalments));
  await tx((db) => savePoSchedule(db, actorOf(c), param(c, 'poId'), rows));
  return c.json({ ok: true });
}));

renovation.post('/purchase-orders/:poId/schedule/default', handle(PERM.poSplit, async (c, { tx }) => {
  await tx((db) => applyDefaultPoSchedule(db, actorOf(c), param(c, 'poId')));
  return c.json({ ok: true }, 201);
}));

/* One instalment as the PO's schedule shows it now, with its PO (AI connector gap brief, 16 Dec 2026: shown before
   "release" or "record a payment" and checked again at approval). The same read, permission and company as the
   schedule above; an instalment of another company is not found. */
renovation.get('/po-instalments/:id', handle(null, async (c, { sqlRead }) => {
  const companyId = actorOf(c).companyId;
  const inst = (await sqlRead.q<{ purchase_order_id: string }>(
    `select purchase_order_id from scm.reno_po_instalments where id = $1 and company_id = $2`, [param(c, 'id'), companyId])).at(0);
  if (!inst) return c.json({ error: 'instalment_not_found', message: 'That instalment does not exist.' }, 404);
  const view = await readPoSchedule(sqlRead, inst.purchase_order_id, companyId);
  const instalment = view.instalments.find((i) => i.id === param(c, 'id'));
  return instalment ? c.json({ po: view.po, instalment }) : c.json({ error: 'instalment_not_found', message: 'That instalment does not exist.' }, 404);
}));

renovation.post('/po-instalments/:id/release', handle(PERM.bill, async (c, { tx }) => {
  const b = await json(c);
  await tx((db) => releasePoInstalment(db, actorOf(c), param(c, 'id'), String(b.note ?? '')));
  return c.json({ ok: true });
}));

renovation.post('/po-instalments/:id/payments', handle(PERM.bill, async (c, { tx }) => {
  const b = await json(c);
  const paid = await tx((db) => recordPoPayment(db, actorOf(c), param(c, 'id'), {
    amountSen: intParam(b.amountSen, 'amountSen'), paidOn: b.paidOn ?? null, paymentVoucherId: b.paymentVoucherId ?? null, note: typeof b.note === 'string' ? b.note : '',
  }));
  const voucher = paid.voucher ? await voucherForPoPayment(c, paid.id, paid.voucher) : null;
  if (voucher && !voucher.tied) {
    const why = voucher.problem ?? 'The voucher could not be made.';
    await tx((db) => takeBackPoPayment(db, actorOf(c), paid.id, why));
    return c.json({ error: 'voucher_not_made', message: `Not paid: ${why} Nothing was recorded; press Record again once it is fixed.` }, 409);
  }
  return c.json({ id: paid.id, voucher }, 201);
}));
