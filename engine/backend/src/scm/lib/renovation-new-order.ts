/* A renovation order is a contract from the moment it is confirmed (owner, 21 Dec 2026).

   Only a quotation used to make one. A job opened straight from New Sales Order stayed an ordinary order: it had no
   customer account of its own, so its payments could not be booked and no instalment could be invoiced, until finance
   turned it by hand (lib/renovation-from-order). Now saving it as a live order, or confirming its draft, takes that same
   step at once.

   A contract belongs to a project and bills by its payment terms, so a live order needs both, and a price. A draft needs
   none of them.

   Two kinds of job stay ordinary orders for finance to turn, because AutoCount may hold part of them and signing them
   here would book them twice: one whose unit AutoCount already has an account for, and one dated before go-live. */

import type { RenoDb } from './renovation-db';
import type { RenoActor } from './renovation-quotation';
import { normaliseInstalments, type NormInstalment } from './renovation-validate';
import type { SaveProblem } from '../shared/so-save-problems';
import { contractBrand } from './renovation-so';
import { readInstalments } from './renovation-doc-lines';
import { isActiveCustomerTerm } from './renovation-terms';
import { readTurnFacts, suggestAccounts, turnOrderIntoContract, turnProblems, type TurnFacts, type TurnInput } from './renovation-from-order';
import { measuredSen } from './so-line-measure';
import { MEASURE_SCALE } from '../shared/renovation-money';
import { renoSoRequiredProblems } from '../shared/renovation-property';

const problem = (code: string, message: string, field: string): SaveProblem => ({ code, message, field });

/** What the lines of a request come to, as the form adds them up; null when none of them carries a price. */
export function linesPriceSen(items: unknown): number | null {
  const lines = (Array.isArray(items) ? items : []) as Array<Record<string, unknown> | null>;
  if (!lines.some((l) => typeof l?.unitPriceSen === 'number')) return null;
  return lines.reduce((sum, l) => {
    const unitSen = Number(l?.unitPriceSen ?? 0) || 0;
    const size = Number(l?.measure ?? 0) || 0;
    const gross = size > 0 ? measuredSen(Math.round(size * MEASURE_SCALE), unitSen) : (Number(l?.qty ?? 0) || 0) * unitSen;
    return sum + gross - (Number(l?.discountSen ?? 0) || 0);
  }, 0);
}

/** What a live order still needs to be a contract, beyond the order information every renovation order asks for. A null
    `terms` (how many instalments it has) or `priceSen` is not judged here. */
function contractProblems(f: { projectId: number | null; terms: number | null; priceSen: number | null }, words: { project: string; price: string }): SaveProblem[] {
  const out: SaveProblem[] = [];
  if (f.projectId === null) out.push(problem('project_required', `Project is required. ${words.project}`, 'Project'));
  if (f.terms === 0) out.push(problem('payment_terms_required', 'Payment terms are required.', 'Payment terms'));
  if (f.priceSen !== null && f.priceSen <= 0) out.push(problem('price_required', `The order has no price yet. ${words.price}`, 'Line items'));
  return out;
}

/** What stops a New Sales Order from being saved, as far as the request itself shows. A live order must be ready to
    become a contract; a draft only keeps its payment terms whole. Pure. */
export function newOrderProblems(o: { projectId: number | null; instalments: unknown; items: unknown }, live: boolean): SaveProblem[] {
  /* A page opened before this rule sends no payment terms at all, and may have no card to choose them on. */
  if (live && o.instalments === undefined) return [problem('page_outdated', 'This page is out of date. Reload it, then save the order again.', 'Payment terms')];
  const terms = normaliseInstalments(o.instalments);
  const invalid = terms.ok ? [] : terms.problems.map((message) => problem('payment_terms_invalid', message, 'Payment terms'));
  if (!live) return invalid;
  return [
    ...contractProblems({ projectId: o.projectId, terms: terms.ok ? terms.value.length : null, priceSen: linesPriceSen(o.items) }, {
      project: 'No project yet? Save this as a draft, open its project from the draft, then confirm it.',
      price: 'Put a price on the items, or save it as a draft.',
    }),
    ...invalid,
  ];
}

/** The project a contract is for: a renovation project of this company, with the brand that decides its accounts. */
export async function contractProjectProblems(db: RenoDb, companyId: number, projectId: number): Promise<SaveProblem[]> {
  const [p] = await db.q<{ name: string | null }>(`select name from public.projects where id = $1 and company_id = $2 and project_kind = 'renovation'`, [projectId, companyId]) as Array<{ name: string | null } | undefined>;
  if (!p) return [problem('project_not_found', 'That project does not exist in this company. Choose it again.', 'Project')];
  if (await contractBrand(db, null, projectId)) return [];
  return [problem('project_brand_required', `Choose the brand on the project first (${p.name ?? `project ${projectId}`}): it decides which accounts the contract takes.`, 'Project')];
}

/** A payment split of one's own is for whoever may set the payment terms; anyone else picks one of the templates. */
export async function customTermsProblems(db: RenoDb, companyId: number, instalments: NormInstalment[], mayCustomise: boolean): Promise<SaveProblem[]> {
  if (mayCustomise || instalments.length === 0 || await isActiveCustomerTerm(db, companyId, instalments)) return [];
  return [problem('custom_terms_forbidden', 'You cannot set a payment split of your own. Pick one of the payment terms.', 'Payment terms')];
}

interface DraftRow {
  project_id: number | null; debtor_name: string | null; phone: string | null; property_type: string | null; layout_label: string | null;
  bedrooms: number | null; bathrooms: number | null; built_up_sqft: number | null; land_area_sqft: number | null; land_size: string | null; unit_no: string | null; price_sen: string | number;
}
const NOT_AT_CONFIRM = new Set(['Address line 1']);

/** What a draft still needs to be confirmed. The address can follow later, as it can on the form. */
export async function draftContractProblems(db: RenoDb, companyId: number, docNo: string): Promise<SaveProblem[]> {
  const [o]: Array<DraftRow | undefined> = await db.q(
    /* The property as the order page shows it: what the order lacks comes from its project, the master record
       (renovation-so-info GET /so/:docNo). Reading the order alone refused a draft whose page showed every field
       filled in from the project (TC-SO-2612-016). */
    `select o.project_id::int as project_id, o.debtor_name, o.phone,
            coalesce(nullif(o.property_type, ''), p.property_type) as property_type, coalesce(nullif(o.layout_label, ''), p.layout_label) as layout_label,
            coalesce(o.bedrooms, p.bedrooms) as bedrooms, coalesce(o.bathrooms, p.bathrooms) as bathrooms,
            coalesce(o.built_up_sqft, p.built_up_sqft)::float8 as built_up_sqft, coalesce(o.land_area_sqft, p.land_area_sqft)::float8 as land_area_sqft,
            coalesce(nullif(o.land_size, ''), p.land_size) as land_size, coalesce(nullif(o.unit_no, ''), p.unit_no) as unit_no,
            (select coalesce(sum(i.total_sen), 0) from scm.mfg_sales_order_items i where i.company_id = o.company_id and i.doc_no = o.doc_no and not coalesce(i.cancelled, false)) as price_sen
       from scm.mfg_sales_orders o
       left join public.projects p on p.id = o.project_id and p.company_id = o.company_id and p.project_kind = 'renovation'
      where o.company_id = $1 and o.doc_no = $2`, [companyId, docNo]);
  if (!o) return [];
  const information = renoSoRequiredProblems({
    customerName: o.debtor_name ?? '', phone: o.phone ?? '', address1: '', unitNo: o.unit_no ?? '', isNew: false,
    property: {
      propertyType: o.property_type ?? '', layoutLabel: o.layout_label ?? '', bedrooms: o.bedrooms, bathrooms: o.bathrooms, builtUpSqft: o.built_up_sqft,
      landAreaSqft: o.land_area_sqft, landSize: o.land_size ?? '',
    },
  }).filter((p) => !NOT_AT_CONFIRM.has(p.field));
  const instalments = await readInstalments(db, { kind: 'so', id: docNo });
  return [
    ...information,
    ...contractProblems({ projectId: o.project_id, terms: instalments.length, priceSen: Number(o.price_sen) }, {
      project: 'Choose it, or open a new one, in the Project card.', price: 'Put a price on its items.',
    }),
    ...(o.project_id === null ? [] : await contractProjectProblems(db, companyId, o.project_id)),
  ];
}

/** Why a job is finance's to sign rather than the save's: AutoCount may hold part of it. Null when nothing says so. */
async function leftToFinance(db: RenoDb, companyId: number, f: TurnFacts): Promise<string | null> {
  if (f.goLiveDay !== null && f.soDate < f.goLiveDay) return 'It is dated before go-live, so AutoCount may have booked it already.';
  const { customers, advances } = await suggestAccounts(db, companyId, f);
  const accounts = [...customers, ...advances].map((a) => a.code);
  return accounts.length ? `AutoCount already has an account for this unit (${accounts.join(', ')}), so it may have booked the job already.` : null;
}

export type Signed = { signed: true; soDate: string } | { signed: false; reason: string };

/** Signs the order that has just been confirmed, inside the caller's transaction: new customer and advance accounts, no
    AutoCount figures. One it leaves alone stays the ordinary order it is, with the reason. */
export async function signNewOrder(db: RenoDb, actor: RenoActor, docNo: string): Promise<Signed> {
  const input: TurnInput = { soDocNo: docNo, customerCode: null, advanceAccountCode: null, receivedSen: null };
  const facts = await readTurnFacts(db, actor.companyId, input);
  const problems = turnProblems(facts, input);
  if (problems.length) return { signed: false, reason: problems.join(' ') };
  const reason = await leftToFinance(db, actor.companyId, facts);
  if (reason) return { signed: false, reason };
  const { soDate } = await turnOrderIntoContract(db, actor, input, null);
  return { signed: true, soDate };
}

/** Why signNewOrder would leave this order alone; null when it would sign it. Reads only. */
export async function whySignWaits(db: RenoDb, companyId: number, docNo: string): Promise<string | null> {
  const input: TurnInput = { soDocNo: docNo, customerCode: null, advanceAccountCode: null, receivedSen: null };
  const facts = await readTurnFacts(db, companyId, input);
  const problems = turnProblems(facts, input);
  if (problems.length) return problems.join(' ');
  return leftToFinance(db, companyId, facts);
}

/** An ordinary order on a renovation project that is not a contract yet: confirmed, and not cancelled. */
export type OrderToSign = { docNo: string; soDate: string; customerName: string; projectName: string; priceSen: number; waits: string | null };

/** Every such order, oldest first, with why it is not signed (finance, 22 Dec 2026: jobs keyed before New Sales Order
    signed them, or whose payment terms were not known yet). */
export async function ordersToSign(db: RenoDb, companyId: number): Promise<OrderToSign[]> {
  const rows = await db.q<{ doc_no: string; so_date: string; debtor_name: string | null; project_name: string | null; price_sen: string | number }>(
    `select o.doc_no, o.so_date::text as so_date, o.debtor_name, p.name as project_name,
            (select coalesce(sum(i.total_sen), 0) from scm.mfg_sales_order_items i where i.company_id = o.company_id and i.doc_no = o.doc_no and not coalesce(i.cancelled, false)) as price_sen
       from scm.mfg_sales_orders o left join public.projects p on p.id = o.project_id and p.company_id = o.company_id
      where o.company_id = $1 and o.project_id is not null and coalesce(o.so_kind, 'STANDARD') <> 'RENOVATION'
        and o.status::text in ('CONFIRMED', 'READY_TO_SHIP')
      order by o.so_date, o.doc_no`, [companyId]);
  const out: OrderToSign[] = [];
  for (const r of rows) {
    out.push({
      docNo: r.doc_no, soDate: r.so_date.slice(0, 10), customerName: (r.debtor_name ?? '').trim() || 'Customer', projectName: (r.project_name ?? '').trim(),
      priceSen: Number(r.price_sen), waits: await whySignWaits(db, companyId, r.doc_no),
    });
  }
  return out;
}
