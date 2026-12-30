/* The instalments of a renovation contract the system invoices by itself (owner, 29 Dec 2026).

   Once finance has confirmed the money, every instalment the customer has paid in full gets the invoice the Bill button
   makes (lib/renovation-billing billInstalment), one after the other, until one is not covered. Only confirmed money
   counts; the whole short by under RM 1 counts as paid, since customers round a transfer down to the ringgit
   (services/renovation/beta stepMoneyOf has the same rule for a stage).

   The invoice carries the day the customer finished paying, not the day finance confirmed it: the income belongs to that
   month. It is never earlier than what it bills: the order, go-live, the last approved variation order, the last credit
   note, or the invoice before it.

   Left to a person, and listed for one: an instalment whose invoice was cancelled (somebody had a reason to), one that
   comes to a credit note, a contract with no advance account, one with an invoice not in the books yet (its income is
   shared over the contract's lines in the order the invoices are posted, so none goes ahead of it), and a contract whose
   invoices are held (bill_hold). */

import { auditSo, refuse, renoDbOf, todayKl, type RenoDb, type UnsafeRunner } from './renovation-db';
import { readContractHead, RENO_LIVE_STATUSES } from './renovation-so';
import { billInstalment, billingView, billingViews, confirmedSql, type BillingView, type BillResult } from './renovation-billing';
import type { RenoActor } from './renovation-quotation';

/** Still paid in full when the money is short by no more than this. */
export const PAID_SHORT_BY_SEN = 99;

/** One instalment the system could invoice, or a person has to look at. */
export interface PaidStage {
  instalmentId: string; seq: number; label: string; pctBp: number;
  /** What its invoice comes to; 0 closes it with no document. */
  amountSen: number;
  /** What the contract must have received for it: all that is billed, and every instalment up to it. */
  needSen: number;
}

export interface StagePlan {
  /** Paid in full, in the order they are billed. */
  ready: PaidStage[];
  /** The instalment after those, when a person has to decide it. */
  needsPerson: { why: 'cancelled' | 'credit_note'; stage: PaidStage; cancelledDocNo: string | null } | null;
}

type StageView = Pick<BillingView, 'status' | 'billedSen' | 'receivedSen' | 'instalments'>;

/** What confirmed money covers of the instalments not billed yet, in order. */
export function paidStages(view: StageView): StagePlan {
  const none: StagePlan = { ready: [], needsPerson: null };
  if (!(RENO_LIVE_STATUSES as readonly string[]).includes(view.status)) return none;
  const ready: PaidStage[] = [];
  /* An instalment of nothing is closed only on the way to one that is paid, never by itself. */
  let onTheWay: PaidStage[] = [];
  let needSen = view.billedSen;
  for (const i of [...view.instalments].sort((a, b) => a.seq - b.seq)) {
    if (i.bill || i.billedBeforeGoLive) continue;
    needSen += i.amountSen;
    const stage: PaidStage = { instalmentId: i.id, seq: i.seq, label: i.label, pctBp: i.pctBp, amountSen: i.amountSen, needSen };
    if (i.amountSen < 0) return { ready, needsPerson: { why: 'credit_note', stage, cancelledDocNo: i.cancelledDocNo } };
    if (i.amountSen === 0) { onTheWay.push(stage); continue; }
    if (view.receivedSen < needSen - PAID_SHORT_BY_SEN) break;
    if (i.cancelledDocNo) return { ready, needsPerson: { why: 'cancelled', stage, cancelledDocNo: i.cancelledDocNo } };
    ready.push(...onTheWay, stage);
    onTheWay = [];
  }
  return { ready, needsPerson: null };
}

/** Confirmed money by the day it was paid; money taken back is a minus. */
export interface MoneyDay { day: string; amountSen: number }

/** The day the running total reached `needSen` and stayed there. null: it was there before any of these days (paid in
    AutoCount), or these days never reach it. */
export function dayPaidInFull(needSen: number, startSen: number, days: readonly MoneyDay[]): string | null {
  const target = needSen - PAID_SHORT_BY_SEN;
  const byDay = new Map<string, number>();
  for (const d of days) byDay.set(d.day, (byDay.get(d.day) ?? 0) + d.amountSen);
  let run = startSen;
  let since: string | null = null;
  let covered = run >= target;
  for (const [day, sen] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    run += sen;
    if (run < target) { covered = false; since = null; } else if (!covered) { covered = true; since = day; }
  }
  return covered ? since : null;
}

/** The invoice's date: the day it was paid in full, never before `notBefore` and never after today. */
export function stageInvoiceDate(paidOn: string | null, notBefore: string | null, today: string): string {
  const day = [paidOn, notBefore].filter((d): d is string => !!d).sort().at(-1) ?? today;
  return day > today ? today : day;
}

/** What an invoice date is worked out from, per contract. */
export interface StageDates { days: MoneyDay[]; notBefore: string | null }

export async function readStageDates(db: RenoDb, companyId: number, soDocNos: readonly string[]): Promise<Map<string, StageDates>> {
  const out = new Map<string, StageDates>(soDocNos.map((d) => [d, { days: [], notBefore: null }]));
  if (out.size === 0) return out;
  const docs = JSON.stringify([...out.keys()]);
  const [money, floors] = await Promise.all([
    /* A customer's credit an invoice took is not money arriving that day: it was paid before. */
    db.q<{ so_doc_no: string; day: string; sen: number | string }>(
      `select x.so_doc_no, x.day, sum(x.sen)::bigint as sen from (
         select p.so_doc_no, p.paid_at::text as day, p.amount_sen as sen
           from scm.mfg_sales_order_payments p
          where p.so_doc_no in (select jsonb_array_elements_text($1::text::jsonb)) and ${confirmedSql('p', 'SOPAY')}
         union all
         select b.so_doc_no, sp.paid_at::text, sp.amount_sen
           from scm.reno_instalment_bills b
           join scm.sales_invoices si on si.id = b.sales_invoice_id and si.status::text <> 'CANCELLED'
           join scm.sales_invoice_payments sp on sp.sales_invoice_id = si.id
          where b.so_doc_no in (select jsonb_array_elements_text($1::text::jsonb)) and sp.method::text <> 'credit' and ${confirmedSql('sp', 'SIPAY')}
       ) x group by x.so_doc_no, x.day`,
      [docs],
    ),
    /* Go-live as acc/go-live goLiveOf: the day after the documents' cut-over when it is later than the ledger start. */
    db.q<{ so_doc_no: string; not_before: string | null }>(
      `select o.doc_no as so_doc_no,
              greatest(o.so_date, s.ledger_start_date, s.documents_cutover_date + 1,
                (select max((v.approved_at at time zone 'Asia/Kuala_Lumpur')::date) from scm.reno_variation_orders v
                  where v.so_doc_no = o.doc_no and v.status = 'APPROVED' and v.net_sen <> 0),
                (select max(cn.note_date) from scm.reno_contract_credits cc join scm.acc_credit_notes cn on cn.id = cc.credit_note_id
                  where cc.so_doc_no = o.doc_no and cn.status <> 'CANCELLED'),
                (select max(b.invoice_date) from scm.reno_instalment_bills b
                   left join scm.sales_invoices si on si.id = b.sales_invoice_id
                   left join scm.acc_credit_notes n on n.id = b.credit_note_id
                  where b.so_doc_no = o.doc_no and coalesce(si.status::text, '') <> 'CANCELLED' and coalesce(n.status, '') <> 'CANCELLED')
              )::text as not_before
         from scm.mfg_sales_orders o
         left join scm.acc_company_settings s on s.company_id = o.company_id
        where o.doc_no in (select jsonb_array_elements_text($1::text::jsonb)) and o.company_id = $2`,
      [docs, companyId],
    ),
  ]);
  for (const m of money) out.get(m.so_doc_no)?.days.push({ day: m.day.slice(0, 10), amountSen: Number(m.sen) });
  for (const f of floors) {
    const d = out.get(f.so_doc_no);
    if (d) d.notBefore = f.not_before ? f.not_before.slice(0, 10) : null;
  }
  return out;
}

/** The date `stage` is invoiced on. The money the dated payments do not explain was paid before them, in AutoCount. */
export function dateOfStage(stage: Pick<PaidStage, 'needSen'>, receivedSen: number, dates: StageDates, today: string): string {
  const startSen = receivedSen - dates.days.reduce((s, d) => s + d.amountSen, 0);
  return stageInvoiceDate(dayPaidInFull(stage.needSen, startSen, dates.days), dates.notBefore, today);
}

/** Whether the system may invoice this contract: the company's switch, the contract's hold, the account it posts to, and
    the first of its invoices that is not in the books (its journal was refused, or is being posted this moment). */
export interface AutoBillGate { on: boolean; held: boolean; heldBy: string | null; heldAt: string | null; hasAdvanceAccount: boolean; notPosted: string | null }

/* An invoice dated before the books start has no journal by right (lib/post-si-revenue). */
const notPostedSql = (soDocNo: string): string =>
  `(select min(si.invoice_number) from scm.reno_instalment_bills b
      join scm.sales_invoices si on si.id = b.sales_invoice_id and si.status::text <> 'CANCELLED'
      left join scm.acc_company_settings a on a.company_id = si.company_id
     where b.so_doc_no = ${soDocNo} and (a.ledger_start_date is null or si.invoice_date >= a.ledger_start_date)
       and not exists (select 1 from scm.journal_entries j
                        where j.company_id = si.company_id and j.source_type = 'SI' and j.source_doc_no = si.invoice_number and j.posted and not j.reversed))`;

/* Read through to_jsonb: a database without migration 0572 answers off and not held, not an error. */
export async function readAutoBillGate(runner: RenoDb | UnsafeRunner, companyId: number, soDocNo: string): Promise<AutoBillGate> {
  const r = (await renoDbOf(runner).q<{ auto: string | null; hold: string | null; by_name: string | null; at: string | null; advance: string | null; not_posted: string | null }>(
    `select to_jsonb(s) ->> 'reno_auto_bill' as auto, to_jsonb(c) ->> 'bill_hold' as hold, to_jsonb(c) ->> 'bill_hold_by' as by_name,
            to_jsonb(c) ->> 'bill_hold_at' as at, nullif(trim(c.advance_account_code), '') as advance, ${notPostedSql('c.so_doc_no')} as not_posted
       from scm.reno_so_contracts c
       left join scm.acc_company_settings s on s.company_id = c.company_id
      where c.so_doc_no = $1 and c.company_id = $2`,
    [soDocNo, companyId],
  )).at(0);
  return {
    on: r?.auto === 'true', held: r?.hold === 'true', heldBy: r?.by_name ?? null, heldAt: r?.at ?? null, hasAdvanceAccount: Boolean(r?.advance),
    notPosted: r?.not_posted ?? null,
  };
}

/** Whether the company lets the system invoice paid instalments. */
export async function autoBillOn(runner: RenoDb | UnsafeRunner, companyId: number): Promise<boolean> {
  const rows = await renoDbOf(runner).q<{ auto: string | null }>(
    `select to_jsonb(s) ->> 'reno_auto_bill' as auto from scm.acc_company_settings s where s.company_id = $1`, [companyId]);
  return rows.some((r) => r.auto === 'true');
}

export async function setAutoBill(db: RenoDb, actor: RenoActor, on: boolean): Promise<void> {
  await db.q(
    `insert into scm.acc_company_settings (company_id, reno_auto_bill, updated_at, updated_by) values ($1, $2, now(), $3)
     on conflict (company_id) do update set reno_auto_bill = excluded.reno_auto_bill, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [actor.companyId, on, actor.name],
  );
}

export interface BilledStage { seq: number; label: string; invoiceDate: string; result: BillResult }

/** Bill the contract's next instalment if it is paid in full: one transaction, so what is read is what is billed (the
    order is locked first). null when nothing is left to bill, or a person has to decide. Refuses while an invoice of the
    contract is not in the books, so two requests at once cannot post theirs in the wrong order.
    `person`: somebody asked for it, so the company's switch is not asked. A held contract is never billed here. */
export async function billNextPaidStage(db: RenoDb, actor: RenoActor, soDocNo: string, opts: { person?: boolean; today?: string } = {}): Promise<BilledStage | null> {
  const head = await readContractHead(db, soDocNo, actor.companyId, true);
  if (!(RENO_LIVE_STATUSES as readonly string[]).includes(head.status)) return null;
  const gate = await readAutoBillGate(db, actor.companyId, soDocNo);
  if (gate.held || !gate.hasAdvanceAccount || (!gate.on && opts.person !== true)) return null;
  const view = await billingView(db, soDocNo, actor.companyId);
  const stage = paidStages(view).ready.at(0);
  if (!stage) return null;
  if (gate.notPosted) throw refuse(409, 'invoice_not_posted', `${gate.notPosted} is not in the books yet. Press Book beside it on Self-check first.`);
  const dates = (await readStageDates(db, actor.companyId, [soDocNo])).get(soDocNo) ?? { days: [], notBefore: null };
  const invoiceDate = dateOfStage(stage, view.receivedSen, dates, opts.today ?? todayKl());
  const result = await billInstalment(db, actor, soDocNo, stage.instalmentId, { invoiceDate, expectedAmountSen: stage.amountSen });
  return { seq: stage.seq, label: stage.label, invoiceDate, result };
}

/** Why a paid instalment has no invoice yet. */
export type PaidStageWhy = 'ready' | 'held' | 'no_account' | 'not_posted' | 'cancelled' | 'credit_note';

export interface PaidStageRow {
  soDocNo: string; projectName: string | null; seq: number; label: string; pctBp: number; amountSen: number;
  /** The date its invoice carries, whether the system issues it or a person does on Self-check. */
  invoiceDate: string;
  why: PaidStageWhy;
  /** The document `why` is about: the invoice that was cancelled, or the one not in the books. */
  docNo: string | null;
  heldBy: string | null; heldAt: string | null;
}

/** One contract's paid instalments with no invoice, from its billing view. */
export function rowsOfPlan(
  p: { soDocNo: string; projectName: string | null; gate: Omit<AutoBillGate, 'on'>; view: StageView; dates: StageDates; today: string },
): PaidStageRow[] {
  const plan = paidStages(p.view);
  const row = (s: PaidStage, why: PaidStageWhy, docNo: string | null = null): PaidStageRow => ({
    soDocNo: p.soDocNo, projectName: p.projectName, seq: s.seq, label: s.label, pctBp: s.pctBp, amountSen: s.amountSen,
    invoiceDate: dateOfStage(s, p.view.receivedSen, p.dates, p.today), why, docNo, heldBy: p.gate.heldBy, heldAt: p.gate.heldAt,
  });
  const why: PaidStageWhy = p.gate.held ? 'held' : !p.gate.hasAdvanceAccount ? 'no_account' : p.gate.notPosted ? 'not_posted' : 'ready';
  const rows = plan.ready.filter((s) => s.amountSen > 0).map((s) => row(s, why, why === 'not_posted' ? p.gate.notPosted : null));
  if (plan.needsPerson) rows.push(row(plan.needsPerson.stage, p.gate.held ? 'held' : plan.needsPerson.why, plan.needsPerson.cancelledDocNo));
  return rows;
}

/** Every paid instalment of the company with no invoice, held ones included, in contract order. */
export async function listPaidStages(runner: RenoDb | UnsafeRunner, companyId: number, today = todayKl()): Promise<PaidStageRow[]> {
  const db = renoDbOf(runner);
  /* Only a live contract with something left to bill can have one: the rest are not read. */
  const contracts = await db.q<{
    doc_no: string; project_name: string | null; hold: string | null; by_name: string | null; at: string | null; advance: string | null; not_posted: string | null;
  }>(
    `select o.doc_no, p.name as project_name, to_jsonb(c) ->> 'bill_hold' as hold, to_jsonb(c) ->> 'bill_hold_by' as by_name,
            to_jsonb(c) ->> 'bill_hold_at' as at, nullif(trim(c.advance_account_code), '') as advance, ${notPostedSql('o.doc_no')} as not_posted
       from scm.mfg_sales_orders o
       join scm.reno_so_contracts c on c.so_doc_no = o.doc_no
       left join public.projects p on p.id = o.project_id
      where o.company_id = $1 and o.so_kind = 'RENOVATION' and o.status::text in (select jsonb_array_elements_text($2::text::jsonb))
        and exists (select 1 from scm.reno_doc_instalments i
                      left join scm.reno_instalment_bills b on b.instalment_id = i.id
                      left join scm.sales_invoices si on si.id = b.sales_invoice_id
                      left join scm.acc_credit_notes n on n.id = b.credit_note_id
                     where i.so_doc_no = o.doc_no and (b.instalment_id is null or si.status::text = 'CANCELLED' or n.status = 'CANCELLED'))
      order by o.doc_no`,
    [companyId, JSON.stringify(RENO_LIVE_STATUSES)],
  );
  const views = await billingViews(db, contracts.map((c) => c.doc_no), companyId);
  const waiting = contracts.flatMap((c) => {
    const view = views.get(c.doc_no);
    if (!view) return [];
    const plan = paidStages(view);
    return plan.ready.length > 0 || plan.needsPerson ? [{ c, view }] : [];
  });
  const dates = await readStageDates(db, companyId, waiting.map((w) => w.c.doc_no));
  return waiting.flatMap(({ c, view }) => rowsOfPlan({
    soDocNo: c.doc_no, projectName: c.project_name, view, today, dates: dates.get(c.doc_no) ?? { days: [], notBefore: null },
    gate: { held: c.hold === 'true', heldBy: c.by_name, heldAt: c.at, hasAdvanceAccount: Boolean(c.advance), notPosted: c.not_posted },
  }));
}

/** What an order's page shows of it: whether the system invoices it, and what it would invoice now if it were not held. */
export interface AutoBillState { on: boolean; held: boolean; heldBy: string | null; heldAt: string | null; ready: Array<Pick<PaidStageRow, 'seq' | 'label' | 'amountSen' | 'invoiceDate'>> }

export async function autoBillState(runner: RenoDb | UnsafeRunner, companyId: number, view: BillingView, today = todayKl()): Promise<AutoBillState> {
  const db = renoDbOf(runner);
  const gate = await readAutoBillGate(db, companyId, view.soDocNo);
  const stages = gate.hasAdvanceAccount && !gate.notPosted ? paidStages(view).ready.filter((s) => s.amountSen > 0) : [];
  const dates = stages.length > 0 ? (await readStageDates(db, companyId, [view.soDocNo])).get(view.soDocNo) : undefined;
  return {
    on: gate.on, held: gate.held, heldBy: gate.heldBy, heldAt: gate.heldAt,
    ready: stages.map((s) => ({ seq: s.seq, label: s.label, amountSen: s.amountSen, invoiceDate: dateOfStage(s, view.receivedSen, dates ?? { days: [], notBefore: null }, today) })),
  };
}

/** Refuses a hold on a contract that is not this company's or not live. */
export async function setBillHold(db: RenoDb, actor: RenoActor, soDocNo: string, hold: boolean): Promise<void> {
  const head = await readContractHead(db, soDocNo, actor.companyId, true);
  if (!(RENO_LIVE_STATUSES as readonly string[]).includes(head.status)) throw refuse(409, 'contract_not_live', `A ${head.status} contract is not invoiced, so there is nothing to hold.`);
  const changed = await db.q(
    `update scm.reno_so_contracts set bill_hold = $3, bill_hold_by = $4, bill_hold_at = now()
      where so_doc_no = $1 and company_id = $2 and bill_hold is distinct from $3 returning so_doc_no`,
    [soDocNo, actor.companyId, hold, actor.name],
  );
  if (changed.length === 0) return;
  await auditSo(db, {
    companyId: actor.companyId, docNo: soDocNo, action: 'UPDATE', actorName: actor.name,
    note: hold ? 'Invoices held: the system does not invoice its paid instalments' : 'Invoices no longer held: the system invoices its paid instalments again',
  });
}
