/* New Sales Order on a renovation install (Conts): what is checked before the order is written, what is saved with it
   after, and the signing of a live one as a contract. The rule itself is lib/renovation-new-order. The sales order routes
   call these functions; nothing is mounted here. */

import type { Context } from 'hono';
import type { RetryingSql } from '../../db/retryingSql';
import { markIdempotencyNoWrite } from '../../middleware/idempotency';
import type { Db } from '../../services/renovation/load';
import { renovationMode } from '../../services/renovation/customerProperty';
import type { RebookResult } from '../../acc/reno-order-payments';
import type { Env, Variables } from '../env';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { activeCompanyId, activeCompanySql } from '../lib/companyScope';
import { inRenoTx, renoDbOf, RenoError, sqlFor } from '../lib/renovation-db';
import { onRenovationSoLinesChanged } from '../lib/renovation-hooks';
import { setContractInstalments } from '../lib/renovation-terms';
import { normaliseInstalments, type NormInstalment } from '../lib/renovation-validate';
import { contractProjectProblems, customTermsProblems, draftContractProblems, newOrderProblems, ordersToSign, signNewOrder, type OrderToSign, type Signed } from '../lib/renovation-new-order';
import { draftEntryBestEffort } from '../../acc/receipt-draft-entry';
import { validationFailedBody, type SaveProblem } from '../shared/so-save-problems';
import { actorOf, bookNewContract } from './renovation';
import { billPaidOnContract } from './renovation-auto-bill';
import {
  applyRenovationSoInfo, readRenovationBlock, renovationSoAvailable, renovationSoProblems, stampCreatedProcessingDates, stampCreatedRooms,
  type RenovationSoInput,
} from './renovation-so-info';

type C = Context<{ Bindings: Env; Variables: Variables }>;
type Body = Record<string, unknown>;

const ADDRESS_FIELDS: ReadonlySet<string> = new Set(['Address line 1', 'Address line 2', 'State', 'City', 'Postcode']);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const dbOf = (c: C): Db => c.env.DB as unknown as Db;

/** Whether this install signs its orders as renovation contracts. */
const signsContracts = async (c: C): Promise<boolean> => Boolean((c.env as Partial<Env> | undefined)?.DB) && renovationMode(dbOf(c));

/** What a renovation form still misses, in the order it is filled in: the order information, then what makes it a
    contract. Pure: the validate dry run asks it while the operator types. */
export function renovationFormProblems(body: Body, block: RenovationSoInput, o: { live: boolean; isNew: boolean }): SaveProblem[] {
  const contract = o.isNew ? newOrderProblems({ projectId: block.projectId, instalments: (body.renovation as Body).instalments, items: body.items }, o.live) : [];
  if (!o.live) return contract;
  const information = renovationSoProblems(block, {
    customerName: text(body.debtorName) || text(body.customerName), phone: text(body.phone), address1: text(body.address1), address2: text(body.address2),
    state: text(body.customerState), city: text(body.city), postcode: text(body.postcode), isNew: o.isNew,
  }).filter((p) => !(body.fillAddressLater === true && ADDRESS_FIELDS.has(p.field)));
  return [...information, ...contract];
}

/** What came of signing: the contract with its payments and its posting, or why it is still an ordinary order. */
export type ContractOutcome = { signed: true; payments: RebookResult; posting: { status: string; reason?: string } } | { signed: false; reason: string };

/** Signs an order that is saved and confirmed, then books it. Never throws: whatever happens here, the order is saved. */
async function signOrder(c: C, sql: RetryingSql, docNo: string): Promise<ContractOutcome> {
  const actor = actorOf(c);
  let signed: Signed;
  try {
    signed = await inRenoTx(sql, (db) => signNewOrder(db, actor, docNo));
  } catch (err) {
    if (!(err instanceof RenoError)) console.error(`[renovation-new-order] signing ${docNo} failed:`, err);
    signed = { signed: false, reason: err instanceof RenoError ? err.message : 'The contract could not be made just now.' };
  }
  if (!signed.signed) return signed;
  await onRenovationSoLinesChanged(docNo, renoDbOf(sql));
  const booked = await bookNewContract(c, actor, docNo, signed.soDate);
  await draftWaitingReceipts(c, sql, docNo);
  await billPaidOnContract(c, sql, docNo);
  return { signed: true, ...booked };
}

/** The money in still waiting for the bank gets its draft entry under the contract's own customer now that it has one
    (finance, 22 Dec 2026: receipts of an order with no customer account could not be drafted). One already drafted is
    written again with that customer. Never throws. */
async function draftWaitingReceipts(c: C, sql: RetryingSql, docNo: string): Promise<void> {
  try {
    const companyId = actorOf(c).companyId;
    const ids = await renoDbOf(sql).q<{ id: string }>('select id::text as id from scm.mfg_sales_order_payments where company_id = $1 and so_doc_no = $2', [companyId, docNo]);
    for (const { id } of ids) await draftEntryBestEffort(c.get('supabase'), 'SOPAY', id, companyId, { again: true });
  } catch (err) {
    console.error(`[renovation-new-order] drafting the receipts of ${docNo} failed:`, err);
  }
}

/** Signs an ordinary confirmed order on a renovation project now: when its payment terms are saved later (finance, 22
    Dec 2026: the terms of a job are not always known when it is keyed), and from Self-check. Null when this install
    signs no contracts, the order is not such an order or it could not be read; else what came of it. Never throws. */
export async function signOrderNow(c: C, docNo: string): Promise<ContractOutcome | null> {
  try {
    const sql = await signsContracts(c) ? sqlFor(c.env) : null;
    if (!sql) return null;
    const [o]: Array<{ so_kind: string | null; status: string; project_id: number | null } | undefined> = await renoDbOf(sql).q(
      'select so_kind, status::text as status, project_id from scm.mfg_sales_orders where company_id = $1 and doc_no = $2', [actorOf(c).companyId, docNo]);
    if (!o || o.so_kind === 'RENOVATION' || o.project_id === null || !['CONFIRMED', 'READY_TO_SHIP'].includes(o.status)) return null;
    return await signOrder(c, sql, docNo);
  } catch (err) {
    console.error(`[renovation-new-order] reading ${docNo} to sign it failed:`, err);
    return null;
  }
}

/** Self-check's list of such orders (lib/renovation-new-order ordersToSign); null when this install signs no contracts. */
export async function listOrdersToSign(c: C): Promise<OrderToSign[] | null> {
  const sql = await signsContracts(c) ? sqlFor(c.env) : null;
  return sql ? ordersToSign(renoDbOf(sql), actorOf(c).companyId) : null;
}

/** The project, property, rooms and line dates the form sent, on the order just written. */
async function saveOrderInformation(c: C, docNo: string, block: RenovationSoInput, items: unknown): Promise<{ ok: true } | { ok: false; body: Body }> {
  const db = dbOf(c);
  const companyId = activeCompanyId(c) ?? 1;
  try {
    const applied = await applyRenovationSoInfo(db, docNo, { ...block, roomSections: null }, {
      companyId, companySql: activeCompanySql(c, 'p.company_id'), actorId: Number(c.get('houzsUser')?.id ?? 0), newOrder: true,
    });
    if (!applied.ok) return { ok: false, body: applied.body };
    /* Rooms: the room list and each line's room (body.items[i].room), matched to the inserted lines. */
    await stampCreatedRooms(db, docNo, block.roomSections, items);
    await stampCreatedProcessingDates(db, docNo, companyId, items);
    return { ok: true };
  } catch (err) {
    /* The order is committed; a failed stamp must not read as a failed save. */
    console.error(`[renovation-new-order] order information of ${docNo} did not save:`, err);
    return { ok: false, body: { error: 'stamp_failed' } };
  }
}

async function saveTerms(c: C, sql: RetryingSql, docNo: string, instalments: NormInstalment[]): Promise<boolean> {
  try {
    await inRenoTx(sql, (db) => setContractInstalments(db, actorOf(c), docNo, instalments));
    return true;
  } catch (err) {
    console.error(`[renovation-new-order] payment terms of ${docNo} did not save:`, err);
    return false;
  }
}

export interface NewOrder {
  /** What stops the save, answered before anything is written. */
  refusal: Response | null;
  /** What the order takes once it is written; the answer to add to the create's own. `termsSaved` is there when the
      form sent payment terms: without a true one the page saves them itself. */
  finish(docNo: string): Promise<{ renovationInfoSaved?: false; renovationInfoError?: Body; termsSaved?: boolean; contract?: ContractOutcome }>;
}

const ORDINARY: NewOrder = { refusal: null, finish: () => Promise.resolve({}) };
/** Refused before the first write, so the corrected Save goes through under the same key (middleware/idempotency). */
const refused = (c: C, status: 409 | 422 | 503, body: Body): NewOrder => {
  markIdempotencyNoWrite(c);
  return { ...ORDINARY, refusal: c.json(body, status) };
};

/** A live order without the form's renovation block comes from a screen that asks for no project and no payment terms
    (the phone, the sofa wizard, the product cart), so it can only be kept as a draft. */
const NEEDS_THE_FORM: SaveProblem = {
  code: 'renovation_form_required', field: 'Project',
  message: 'This screen does not ask for the project and payment terms a renovation order needs. Use New Sales Order on the computer, or save a draft and confirm it there.',
};

/** The start of a New Sales Order save. On any other install, and for a draft from another screen, it changes nothing. */
export async function startNewOrder(c: C, body: Body | null): Promise<NewOrder> {
  if (!body) return ORDINARY;
  const live = body.asDraft !== true;
  if (!body.renovation || typeof body.renovation !== 'object') {
    return live && await signsContracts(c) ? refused(c, 422, validationFailedBody([NEEDS_THE_FORM])) : ORDINARY;
  }
  const available = await renovationSoAvailable(dbOf(c));
  if (!available.ok) return refused(c, available.status, available.body);
  const sql = sqlFor(c.env);
  if (!sql) return refused(c, 503, { error: 'database_unavailable', message: 'The database connection is not configured.' });

  const block = readRenovationBlock(body.renovation);
  const terms = normaliseInstalments((body.renovation as Body).instalments);
  const instalments = terms.ok ? terms.value : [];
  const db = renoDbOf(sql);
  const { companyId } = actorOf(c);
  const problems = [
    ...renovationFormProblems(body, block, { live, isNew: true }),
    ...(live && block.projectId !== null ? await contractProjectProblems(db, companyId, block.projectId) : []),
    ...await customTermsProblems(db, companyId, instalments, hasHouzsPerm(c, 'scm.renovation.terms')),
  ];
  if (problems.length) return refused(c, 422, validationFailedBody(problems));

  return {
    refusal: null,
    finish: async (docNo) => {
      const information = await saveOrderInformation(c, docNo, block, body.items);
      const termsSaved = instalments.length > 0 && await saveTerms(c, sql, docNo, instalments);
      return {
        ...(information.ok ? {} : { renovationInfoSaved: false as const, renovationInfoError: information.body }),
        ...(instalments.length > 0 ? { termsSaved } : {}),
        ...(live ? { contract: information.ok && termsSaved ? await signOrder(c, sql, docNo) : { signed: false as const, reason: 'Part of the order did not save.' } } : {}),
      };
    },
  };
}

/** What stops a draft from being confirmed: the general rules, and on a renovation install what a contract needs. Such
    an order is sold for a project, so it has no venue. */
export async function confirmProblems(c: C, docNo: string, general: SaveProblem[]): Promise<SaveProblem[]> {
  if (!(await signsContracts(c))) return general;
  const sql = sqlFor(c.env);
  if (!sql) return [{ code: 'database_unavailable', message: 'The database connection is not configured, so the order stays a draft.' }];
  return [...general.filter((p) => p.code !== 'venue_required'), ...await draftContractProblems(renoDbOf(sql), actorOf(c).companyId, docNo)];
}

/** The answer to a draft's confirm, with the order signed: its status and version as they are now, and what came of it. */
export async function signConfirmed(c: C, docNo: string, answer: Response): Promise<Response> {
  const sql = await signsContracts(c) ? sqlFor(c.env) : null;
  if (!sql) return answer;
  const contract = await signOrder(c, sql, docNo);
  const [now]: Array<{ doc_no: string; status: string; version: number } | undefined> = await renoDbOf(sql).q(
    'select doc_no, status::text as status, version::int as version from scm.mfg_sales_orders where company_id = $1 and doc_no = $2', [actorOf(c).companyId, docNo]);
  /* A contract names its brand, so it is never asked which one it is for. */
  const { vpBrand: _asked, ...body } = await answer.json<Body>();
  return c.json({ ...body, ...(now ? { salesOrder: now, version: now.version } : {}), contract });
}
