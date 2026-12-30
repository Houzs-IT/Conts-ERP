/* Progress billing of a renovation contract.

   billingView(db, soDocNo) is THE read of what each customer instalment has
   billed and received; phase 3's billing prompts and payment condition call it
   (or read scm.reno_instalment_bills + the SO's sales invoices with the same
   rule) and never store their own copy of an amount. Every instalment also
   carries voShareSen, how much of its amount is approved variation-order money,
   so a screen can say why a later instalment grew after a VO (owner, 27 Dec 2026).

   billInstalment bills the lowest unbilled instalment:
     amount = cumulative % x revised contract sum - already billed
   positive -> a sales invoice from the SO (one RENO-PROGRESS line, item group
   RENOVATION) with revenue posted after commit; negative -> a credit note, only
   once the caller confirms it, posted after commit as a renovation credit (revenue
   given back by the waterfall into the advance, acc/reno-ledger); zero -> the
   instalment closes with no document. The caller sends the amount it showed; if a
   VO moved it meanwhile the bill is refused (409) with the new one.

   creditContract (finance, spec 7.1) raises a credit note that lowers the contract:
   a RENO-CREDIT row of minus its amount on the SO (later instalments are worked out
   on the lower total) and a scm.reno_contract_credits row; its journal posts after
   commit (Dr revenue / Cr the customer). It never credits more than is invoiced net.
   billedSen counts contract credits net.

   Received is money finance has CONFIRMED (chew, 21 Nov 2026; SOP 4.2): a payment counts once its official receipt
   is FORMAL (or it posted before confirmation existed, or it is not money arriving: moved between orders, imported,
   a credit applied; acc/receipts awaitsConfirmation). Money recorded but not confirmed yet is waitingSen: shown as
   waiting for finance, never as paid.

   Paid past an invoice (owner, 29 Dec 2026): what a customer pays on an invoice beyond its amount is their credit
   (customer-credits reconcileSiOverpay), and the next invoice takes it as a payment. It is one sum of money, so once
   the credit is spent it no longer counts on the invoice it was paid on: counted on both, RM 5,000 paid ahead read as
   RM 10,000 received and the system would have invoiced instalments nobody had paid.

   A customer's credit is received only as far as confirmed money stands behind it. Cancelling an invoice turns all it
   was paid into credit, what finance has not confirmed included, and the invoice billed in its place takes that: it
   stays waitingSen until finance confirms the payment.

   Paid before go-live (chew, 23 Nov 2026): a contract AutoCount carried was invoiced, and partly or wholly paid, in
   AutoCount. What it was paid there is what it was invoiced less what its customer still owed at go-live on the
   opening invoices (acc/reno-paid-before-golive). It counts in receivedSen and fills the instalments that invoicing
   covers, oldest first, as "paid before go-live". Money recorded on the order in the ERP counts on top of it, whatever
   its date: the ERP's books start on the ledger start, and a payment AutoCount also recorded has AutoCount's copy taken
   back (acc/autocount-journals reverseAutocountJournals) and its opening documents raised by it (chew, 23 Nov 2026:
   "我保留mk这笔然后当做autocount没有这笔"). Nothing posts: the opening balances carry it. */

import { auditSo, mintDocNo, refuse, todayKl, yymmOf, type RenoDb, type UnsafeRunner, renoDbOf } from './renovation-db';
import { readContractHead, recomputeSoHeader, RENO_LIVE_STATUSES } from './renovation-so';
import type { RenoActor } from './renovation-quotation';
import { BP_SCALE, instalmentBillRange, instalmentPreview, instalmentVoShares, hasAgreedAmounts, nextInstalmentAmount, type VoMoney } from '../shared/renovation-money';
import { fmtSen } from '../shared/format';
import { creditNotMoney } from './credit-once';
import { renderRenoDescription } from './reno-invoice-description';
import { DEFAULT_RENO_DESCRIPTION_CONTS, isContsBranding } from '../../acc/einvoice-settings';
import { MAX_DESCRIPTION } from '../../acc/einvoice-build';
import { allocatePaidBeforeGoLive } from '../../acc/reno-paid-before-golive';

export interface BillRow {
  instalmentId: string; seq: number; kind: 'INVOICE' | 'CREDIT_NOTE' | 'ZERO'; amountSen: number; invoiceDate: string;
  invoiceNumber: string | null; salesInvoiceId: string | null; noteNumber: string | null; creditNoteId: string | null;
  /** Confirmed money taken on the invoice itself. */
  paidSen: number;
  /** Money taken on the invoice itself that finance has not confirmed yet. */
  waitingSen: number;
  invoiceStatus: string | null; noteStatus: string | null;
}

export interface BillingInstalment {
  id: string; seq: number; label: string; pctBp: number; agreedSen: number | null; cumBp: number; description: string; stageCode: string | null;
  trigger: string; bill: BillRow | null; isNext: boolean;
  /** Covered by what AutoCount invoiced before go-live: shown as billed before go-live, never billed here. */
  billedBeforeGoLive: boolean;
  // Share of the AutoCount invoice: whole step when covered; on the instalment it ends inside (billedBeforeGoLive false) only the part reached, the rest still to bill.
  beforeGoLiveSen: number;
  /** What was paid on it in AutoCount before go-live, filled oldest first (at most beforeGoLiveSen); 0 otherwise. */
  paidBeforeGoLiveSen: number;
  /** Paid in full before go-live: shown as "Paid before go-live", never as to collect. */
  paidBeforeGoLive: boolean;
  /** Amount if billed now (next instalment) or projected from today's contract sum (later ones). */
  amountSen: number;
  /** The part of amountSen that is approved variation-order money, and the VOs it comes from
      (shared/renovation-money instalmentVoShares): why a later instalment grew. On a contract AutoCount billed, the VOs
      since go-live (vosSinceGoLive): which of the older ones its invoices already held is not known. */
  voShareSen: number;
  voNos: string[];
  /** Not billed now because its invoice (or credit note) was cancelled: that document's number. A person cancelled it, so
      the system never issues it again by itself (lib/renovation-auto-bill). */
  cancelledDocNo: string | null;
}

/** A credit note that lowered the contract (creditContract). */
export interface ContractCredit {
  creditNoteId: string | null; noteNumber: string | null; amountSen: number; noteDate: string | null; reason: string | null; noteStatus: string | null;
}

export interface BillingView {
  soDocNo: string; status: string; originalContractSen: number; revisedContractSen: number; voTotalSen: number;
  /** Net of contract credits, what AutoCount invoiced before go-live included. */
  billedSen: number; billedBeforeGoLiveSen: number; creditedSen: number; credits: ContractCredit[];
  /** Confirmed money: on the order and on its invoices, and what AutoCount was paid before go-live. Money paid past an
      invoice counts once, where its credit went. */
  receivedSen: number;
  /** What the contract was paid in AutoCount before go-live (invoiced before go-live less what its customer still
      owed at go-live; acc/reno-paid-before-golive). Inside receivedSen. */
  paidBeforeGoLiveSen: number;
  /** The confirmed order payments dated before go-live on a contract AutoCount invoiced, up to paidBeforeGoLiveSen:
      AutoCount's money, so they are that figure, not money on top of it. */
  orderPaidBeforeGoLiveSen: number;
  /** The confirmed order money that fills the instalments after what each invoice holds and what was paid before
      go-live: orderPaidSen less orderPaidBeforeGoLiveSen. */
  orderPoolSen: number;
  /** Confirmed money recorded on the order itself (the part of receivedSen no invoice holds). */
  orderPaidSen: number;
  /** Money recorded but not confirmed by finance yet: on the order and on its invoices. */
  waitingSen: number;
  /** The part of waitingSen recorded on the order itself. */
  orderWaitingSen: number;
  nextSeq: number | null; instalments: BillingInstalment[];
}

// acc/reno-paid-before-golive billedBeforeGoLiveOf as SQL: the figure given wins, 0 included; blank, the whole contract.
const INVOICED_BEFORE_GOLIVE_SQL = 'coalesce(c.billed_before_golive_sen, c.golive_contract_sen, 0)';

/* Is the payment row `p` (of `source`) money finance has confirmed? acc/receipts confirmedPaymentIds and
   awaitsConfirmation, as one SQL condition. */
export const confirmedSql = (p: string, source: 'SOPAY' | 'SIPAY'): string =>
  `(coalesce(${p}.method::text, '') in ('converted', 'imported', 'credit') or ${p}.amount_sen <= 0
     or exists (select 1 from scm.acc_official_receipts r where r.payment_source = '${source}' and r.payment_id = ${p}.id::text and r.status = 'FORMAL')
     or exists (select 1 from scm.journal_entries j where j.source_type = '${source}' and j.source_doc_no = ${p}.id::text and j.posted and not j.reversed))`;

/* The credit of the customer of the invoice `si`, read only where it matters: the invoice is paid past its amount, or was
   paid with credit. Read from the invoices and their payments; customer-credits writes its ledger after them, and a row lost
   in between must not make credit read unspent.
   taken_sen: what this invoice took.
   used_sen: what the customer's invoices took and what was paid back, less the confirmed money of this contract's own
   cancelled invoices, which is what such credit is first taken to be.
   waits_sen: money finance has not confirmed that became credit: on a cancelled invoice, or past another contract's.
   missing_sen: credit taken beyond all the customer was given, its payment having been deleted afterwards. */
const customerCreditSql = (si: string): string => `
  select inv.taken as taken_sen, greatest(0, inv.taken_live + led.paid_back - inv.own_back)::bigint as used_sen, inv.waits as waits_sen, greatest(0, inv.taken_ever - led.given)::bigint as missing_sen
    from (select coalesce(sum(p.credit) filter (where i.id = ${si}.id), 0)::bigint as taken,
                 coalesce(sum(p.credit) filter (where i.status::text <> 'CANCELLED'), 0) as taken_live,
                 coalesce(sum(p.credit), 0) as taken_ever,
                 coalesce(sum(p.money - p.waits) filter (where i.status::text = 'CANCELLED' and i.so_doc_no = ${si}.so_doc_no), 0) as own_back,
                 coalesce(sum(case when i.status::text = 'CANCELLED' then p.waits
                                   when i.so_doc_no is distinct from ${si}.so_doc_no then least(p.waits, greatest(0, i.paid_sen - i.total_sen)) end), 0)::bigint as waits
            from scm.sales_invoices i
           cross join lateral (select coalesce(sum(sp.amount_sen) filter (where sp.method::text = 'credit'), 0) as credit,
                                      coalesce(sum(sp.amount_sen) filter (where sp.method::text is distinct from 'credit'), 0) as money,
                                      coalesce(sum(sp.amount_sen) filter (where not ${confirmedSql('sp', 'SIPAY')}), 0) as waits
                                 from scm.sales_invoice_payments sp where sp.sales_invoice_id = i.id) p
           where i.company_id = ${si}.company_id and i.debtor_code = ${si}.debtor_code) inv
   cross join (select coalesce(sum(cc.amount_sen), 0) as given,
                      coalesce(-sum(cc.amount_sen) filter (where cc.source_type in ('CUSTOMER_REFUND', 'CUSTOMER_REFUND_REVERSAL')), 0) as paid_back
                 from scm.customer_credits cc where cc.company_id = ${si}.company_id and cc.debtor_code = ${si}.debtor_code and cc.source_type <> 'APPLIED_TO_SI') led
   where ${si}.paid_sen > ${si}.total_sen or exists (select 1 from scm.sales_invoice_payments own where own.sales_invoice_id = ${si}.id and own.method::text = 'credit')`;

export async function billingView(runner: RenoDb | UnsafeRunner, soDocNo: string, companyId?: number): Promise<BillingView> {
  const view = (await billingViews(runner, [soDocNo], companyId)).get(soDocNo);
  if (!view) throw refuse(404, 'so_not_found', `Sales order ${soDocNo} does not exist.`);
  return view;
}

/** billingView for many contracts, its reads sent together in one round trip (the project board reads every
    project's contract at once). SOs that do not exist are absent from the map. */
export async function billingViews(runner: RenoDb | UnsafeRunner, soDocNos: readonly string[], companyId?: number): Promise<Map<string, BillingView>> {
  const db = renoDbOf(runner);
  const out = new Map<string, BillingView>();
  const docs = [...new Set(soDocNos)];
  if (docs.length === 0) return out;
  const docsJson = JSON.stringify(docs);
  /* The reads are independent: sent together, one round trip instead of one each. */
  const [sos, instRows, bills, creditRows, orderPaid, preGoLive, voRows] = await Promise.all([
    db.q<{ doc_no: string; status: string; original_contract_sen: number | null; revised_sen: number; billed_before_golive_sen: number | string | null; golive_contract_sen?: number | string | null }>(
      `select o.doc_no, o.status::text as status, c.original_contract_sen, ${INVOICED_BEFORE_GOLIVE_SQL} as billed_before_golive_sen, c.golive_contract_sen,
              (select coalesce(sum(i.total_sen), 0)::int from scm.mfg_sales_order_items i where i.doc_no = o.doc_no and not i.cancelled) as revised_sen
         from scm.mfg_sales_orders o
         left join scm.reno_so_contracts c on c.so_doc_no = o.doc_no
        where o.doc_no in (select jsonb_array_elements_text($1::text::jsonb)) and ($2::bigint is null or o.company_id = $2)`,
      [docsJson, companyId ?? null],
    ),
    db.q<{ id: string; so_doc_no: string; seq: number; label: string; pct_bp: number; amount_sen?: number | string | null; description: string; stage_code: string | null; trigger: string }>(
      `select id, so_doc_no, seq, label, pct_bp, amount_sen, description, stage_code, trigger from scm.reno_doc_instalments
        where so_doc_no in (select jsonb_array_elements_text($1::text::jsonb)) order by so_doc_no, seq`,
      [docsJson],
    ),
    db.q<{
      so_doc_no: string; instalment_id: string; seq: number; kind: BillRow['kind']; amount_sen: number; billed_at: string | null; invoice_date: string; invoice_number: string | null;
      sales_invoice_id: string | null; note_number: string | null; credit_note_id: string | null; paid_sen: number | null; waiting_sen: number | string | null;
      si_status: string | null; cn_status: string | null; si_total_sen: number | null;
      credit_taken_sen: number | string | null; credit_used_sen: number | string | null; credit_waits_sen: number | string | null; credit_missing_sen: number | string | null;
    }>(
      /* paid_sen is every payment taken on the invoice; what finance has not confirmed comes off it into waiting_sen. */
      `select b.so_doc_no, b.instalment_id, b.seq, b.kind, b.amount_sen, b.created_at::text as billed_at, b.invoice_date::text as invoice_date, b.invoice_number, b.sales_invoice_id,
              b.note_number, b.credit_note_id, si.paid_sen, si.status::text as si_status, cn.status as cn_status,
              (select coalesce(sum(sp.amount_sen), 0) from scm.sales_invoice_payments sp
                where si.id is not null and sp.sales_invoice_id = si.id and not ${confirmedSql('sp', 'SIPAY')})::bigint as waiting_sen,
              si.total_sen as si_total_sen, cr.taken_sen as credit_taken_sen, cr.used_sen as credit_used_sen, cr.waits_sen as credit_waits_sen, cr.missing_sen as credit_missing_sen
         from scm.reno_instalment_bills b
         left join scm.sales_invoices si on si.id = b.sales_invoice_id
         left join scm.acc_credit_notes cn on cn.id = b.credit_note_id
         left join lateral (${customerCreditSql('si')}) cr on true
        where b.so_doc_no in (select jsonb_array_elements_text($1::text::jsonb)) order by b.so_doc_no, b.seq`,
      [docsJson],
    ),
    db.q<{ so_doc_no: string; credit_note_id: string | null; note_number: string | null; amount_sen: number; note_date: string | null; reason: string | null; cn_status: string | null }>(
      `select cc.so_doc_no, cc.credit_note_id, cc.note_number, cc.amount_sen, cn.note_date::text as note_date, cn.reason, cn.status as cn_status
         from scm.reno_contract_credits cc
         left join scm.acc_credit_notes cn on cn.id = cc.credit_note_id
        where cc.so_doc_no in (select jsonb_array_elements_text($1::text::jsonb)) and coalesce(cn.status, '') <> 'CANCELLED'
        order by cc.so_doc_no, cc.created_at`,
      [docsJson],
    ),
    db.q<{ so_doc_no: string; paid_sen: number | string; waiting_sen: number | string; before_golive_sen?: number | string | null }>(
      /* before_golive_sen: confirmed and dated before go-live (acc/go-live goLiveOf: the day after the documents'
         cut-over when later than the ledger start) on a contract AutoCount invoiced. */
      `select p.so_doc_no,
              coalesce(sum(p.amount_sen) filter (where c.confirmed), 0)::bigint as paid_sen,
              coalesce(sum(p.amount_sen) filter (where not c.confirmed), 0)::bigint as waiting_sen,
              coalesce(sum(p.amount_sen) filter (where c.confirmed and g.go_live is not null and p.paid_at < g.go_live
                and exists (select 1 from scm.reno_so_contracts k where k.so_doc_no = p.so_doc_no and greatest(coalesce(k.billed_before_golive_sen, 0), coalesce(k.golive_contract_sen, 0)) > 0)), 0)::bigint as before_golive_sen
         from scm.mfg_sales_order_payments p
         cross join lateral (select ${confirmedSql('p', 'SOPAY')} as confirmed) c
         left join lateral (select greatest(s.ledger_start_date, s.documents_cutover_date + 1) as go_live
                              from scm.acc_company_settings s where s.company_id = p.company_id) g on true
        where p.so_doc_no in (select jsonb_array_elements_text($1::text::jsonb)) group by p.so_doc_no`,
      [docsJson],
    ),
    db.q<PreGoLiveRow>(
      /* Paid before go-live (acc/reno-paid-before-golive): these orders' customers, every contract AutoCount invoiced of
         those customers (C), and what each customer still owed at go-live, opening invoices less opening credits (O). */
      `with mine as (
         select distinct o.company_id, o.debtor_code from scm.mfg_sales_orders o
          where o.doc_no in (select jsonb_array_elements_text($1::text::jsonb)) and ($2::bigint is null or o.company_id = $2)
            and nullif(trim(o.debtor_code), '') is not null)
       select 'C' as kind, o.company_id, o.debtor_code, o.doc_no, o.so_date::text as so_date, greatest(coalesce(k.billed_before_golive_sen, 0), coalesce(k.golive_contract_sen, 0))::bigint as sen,
              (select coalesce(sum(i.total_sen), 0) from scm.mfg_sales_order_items i where i.doc_no = o.doc_no and not i.cancelled)::bigint as contract_sen,
              k.autocount_received_sen::bigint as received_sen
         from scm.mfg_sales_orders o
         join mine m on m.company_id = o.company_id and m.debtor_code = o.debtor_code
         join scm.reno_so_contracts k on k.so_doc_no = o.doc_no
        where (greatest(coalesce(k.billed_before_golive_sen, 0), coalesce(k.golive_contract_sen, 0)) > 0 or k.autocount_received_sen is not null)
          and o.status::text <> 'CANCELLED'
       union all
       select 'O' as kind, m.company_id, m.debtor_code, null as doc_no, null as so_date,
              (coalesce((select sum(si.total_sen) from scm.sales_invoices si
                          where si.company_id = m.company_id and si.debtor_code = m.debtor_code and si.opening_balance
                            and upper(coalesce(si.status::text, '')) not in ('DRAFT', 'CANCELLED', 'VOID')), 0)
             - coalesce((select sum(cc.amount_sen) from scm.customer_credits cc
                          where cc.company_id = m.company_id and cc.debtor_code = m.debtor_code and cc.source_type = 'OPENING'), 0))::bigint as sen,
              null::bigint as contract_sen, null::bigint as received_sen
         from mine m`,
      [docsJson, companyId ?? null],
    ),
    db.q<{ so_doc_no: string; vo_no: string; net_sen: number | string; approved_at: string | null }>(
      /* The approved variation orders that moved the contract sum. net_sen is what each added to the SO total when it
         was approved (lib/renovation-vo applyVo), so it is the contract sum's own measure of the change, not a second
         one; a VO that came to nothing is left out, having nothing to explain. */
      `select so_doc_no, vo_no, net_sen, approved_at::text as approved_at from scm.reno_variation_orders
        where so_doc_no in (select jsonb_array_elements_text($1::text::jsonb)) and status = 'APPROVED' and net_sen <> 0
        order by so_doc_no, seq`,
      [docsJson],
    ),
  ]);
  if (sos.length === 0) return out;
  const orderPaidOf = new Map(orderPaid.map((r) => [r.so_doc_no, { paidSen: Number(r.paid_sen), waitingSen: Number(r.waiting_sen), beforeSen: Number(r.before_golive_sen ?? 0) }]));
  const paidBeforeOf = paidBeforeGoLiveOfRows(preGoLive);
  const inAutoCount = preGoLive.filter((r) => r.kind === 'C' && r.doc_no);
  const autocountCollected = new Set(inAutoCount.filter((r) => r.received_sen != null).map((r) => String(r.doc_no)));
  const autocountBooked = new Set(inAutoCount.filter((r) => Number(r.sen ?? 0) > 0).map((r) => String(r.doc_no)));
  for (const so of sos) {
    const instalments = instRows
      .filter((r) => r.so_doc_no === so.doc_no)
      .map((r) => ({ id: r.id, seq: Number(r.seq), label: r.label, pctBp: Number(r.pct_bp), amountSen: r.amount_sen == null ? null : Number(r.amount_sen), description: r.description, stageCode: r.stage_code, trigger: r.trigger }));
    const soBills = bills.filter((b) => b.so_doc_no === so.doc_no);
    const credits: ContractCredit[] = creditRows.filter((r) => r.so_doc_no === so.doc_no).map((r) => ({
      creditNoteId: r.credit_note_id, noteNumber: r.note_number, amountSen: Number(r.amount_sen), noteDate: r.note_date, reason: r.reason, noteStatus: r.cn_status,
    }));
    const creditedSen = credits.reduce((s, c) => s + c.amountSen, 0);
    const paid = orderPaidOf.get(so.doc_no);
    const vos = voRows.filter((v) => v.so_doc_no === so.doc_no).map((v) => ({ voNo: v.vo_no, netSen: Number(v.net_sen), approvedAt: v.approved_at ? Date.parse(v.approved_at) : null }));
    out.set(so.doc_no, assembleView(so.doc_no, so.status, so.original_contract_sen, Number(so.revised_sen ?? 0), instalments, soBills, creditedSen, credits,
      Number(so.billed_before_golive_sen ?? 0), paid?.paidSen ?? 0, paid?.waitingSen ?? 0, paidBeforeOf.get(so.doc_no) ?? 0, paid?.beforeSen ?? 0,
      autocountCollected.has(so.doc_no), autocountBooked.has(so.doc_no), vos, so.golive_contract_sen == null ? null : Number(so.golive_contract_sen)));
  }
  return out;
}

/** One row of billingViews' pre-go-live read: a contract AutoCount invoiced (C) or what a customer still owed at go-live (O). */
export interface PreGoLiveRow {
  kind: 'C' | 'O'; company_id: number | string; debtor_code: string; doc_no: string | null; so_date: string | null; sen: number | string | null;
  contract_sen?: number | string | null;
  /** What AutoCount collected on the contract before go-live, from its AR collection list (acc/reno-paid-before-golive). */
  received_sen?: number | string | null;
}

/** That read as paid before go-live per contract (acc/reno-paid-before-golive allocatePaidBeforeGoLive). A customer is
    its company and its code, so two companies' same code never mix. Exported for tests. */
export function paidBeforeGoLiveOfRows(rows: readonly PreGoLiveRow[]): Map<string, number> {
  const key = (r: PreGoLiveRow): string => `${String(r.company_id)}|${String(r.debtor_code).trim()}`;
  const owed = new Map(rows.filter((r) => r.kind === 'O').map((r) => [key(r), Number(r.sen ?? 0)]));
  return allocatePaidBeforeGoLive(rows.filter((r) => r.kind === 'C' && r.doc_no).map((r) => ({
    soDocNo: String(r.doc_no), debtorCode: key(r), soDate: r.so_date ? String(r.so_date).slice(0, 10) : null, billedBeforeGoLiveSen: Number(r.sen ?? 0),
    contractSen: r.contract_sen == null ? null : Number(r.contract_sen),
    autocountReceivedSen: r.received_sen == null ? null : Number(r.received_sen),
  })), owed);
}

/** The VOs approved since go-live on a contract AutoCount billed: the newest ones that together make up exactly what its
    sum has moved by since (`movedSen`), those before them being in the go-live sum already. None when no run of them does. */
export function vosSinceGoLive(vos: readonly VoMoney[], movedSen: number): readonly VoMoney[] {
  let sum = 0;
  for (let i = vos.length; i >= 0; i--) {
    if (sum === movedSen) return vos.slice(i);
    if (i > 0) sum += vos[i - 1]!.netSen;
  }
  return [];
}

/** Exported for tests. `creditedSen` (contract credit notes) comes off what is billed; `billedBeforeGoLiveSen` (what
    AutoCount invoiced before the ledger start) counts as billed, and the instalments it covers are skipped. */
export function assembleView(
  soDocNo: string,
  status: string,
  originalContractSen: number | null,
  revised: number,
  instalments: Array<{ id: string; seq: number; label: string; pctBp: number; amountSen?: number | null; description: string; stageCode: string | null; trigger: string }>,
  bills: Array<{
    instalment_id: string; seq: number; kind: BillRow['kind']; amount_sen: number; billed_at?: string | null; invoice_date: string; invoice_number: string | null;
    sales_invoice_id: string | null; note_number: string | null; credit_note_id: string | null; paid_sen: number | null; si_status: string | null; cn_status: string | null;
    /** The part of paid_sen finance has not confirmed yet. */
    waiting_sen?: number | string | null;
    si_total_sen?: number | null;
    /** On an invoice paid past its amount or with credit: customerCreditSql. */
    credit_taken_sen?: number | string | null; credit_used_sen?: number | string | null; credit_waits_sen?: number | string | null; credit_missing_sen?: number | string | null;
  }>,
  creditedSen = 0,
  credits: ContractCredit[] = [],
  billedBeforeGoLiveSen = 0,
  /** Confirmed money recorded on the order. */
  orderPaidSen = 0,
  /** Unconfirmed money recorded on the order. */
  orderWaitingSen = 0,
  /** What the contract was paid in AutoCount before go-live (acc/reno-paid-before-golive); held to the contract, and to 0 on one
      AutoCount never had. */
  paidBeforeGoLiveSen = 0,
  /** The confirmed order payments dated before go-live (inside orderPaidSen). */
  orderPaidBeforeGoLiveSen = 0,
  /** paidBeforeGoLiveSen is AutoCount's own AR collection (reno_so_contracts.autocount_received_sen): money received,
      counted whole even past the contract (chew, 25 Nov 2026: "我现在看的是收钱哦"; FORESTA 19-05 RM 103,768 on a
      RM 96,399 contract), as the SO list counts it. */
  autocountCollected = false,
  /** AutoCount booked this contract: what was paid there counts though AutoCount had taken none of it to income yet, so
      none of it counts as billed (chew, 21 Dec 2026). */
  autocountBooked = billedBeforeGoLiveSen > 0,
  /** The approved variation orders, oldest first. */
  vos: readonly VoMoney[] = [],
  /** The contract sum at go-live (reno_so_contracts.golive_contract_sen), on a contract AutoCount had. */
  goLiveContractSen: number | null = null,
): BillingView {
  /* A cancelled invoice or credit note billed nothing: its instalment is due again and its amount does not count. */
  const live = bills.filter((b) => b.si_status !== 'CANCELLED' && b.cn_status !== 'CANCELLED');
  /* Money paid past an invoice counts there until its credit is spent (see the header; the rule is credit-once creditNotMoney). */
  const paidPastSen = live.reduce((s, b) => s + (b.kind === 'INVOICE' && b.si_total_sen != null ? Math.max(0, Number(b.paid_sen ?? 0) - Number(b.si_total_sen)) : 0), 0);
  const ofCredit = (key: 'credit_used_sen' | 'credit_waits_sen' | 'credit_missing_sen') => Math.max(0, ...live.map((b) => Number(b[key] ?? 0)));
  const { spentSen, unbackedSen } = creditNotMoney({ paidPastSen, usedSen: ofCredit('credit_used_sen'), waitsSen: ofCredit('credit_waits_sen'), missingSen: ofCredit('credit_missing_sen') });
  /* What no confirmed money stands behind waits on the last invoices that took credit. */
  let unbacked = unbackedSen;
  const unbackedOf = new Map<string, number>();
  for (const b of [...live].sort((x, y) => Number(y.seq) - Number(x.seq))) {
    const sen = Math.min(unbacked, Number(b.credit_taken_sen ?? 0));
    unbackedOf.set(b.instalment_id, sen);
    unbacked -= sen;
  }
  const waitingOf = (b: { instalment_id: string; waiting_sen?: number | string | null }) => Math.max(0, Number(b.waiting_sen ?? 0)) + (unbackedOf.get(b.instalment_id) ?? 0);
  const paidOf = (b: { instalment_id: string; paid_sen: number | null; waiting_sen?: number | string | null }) => Math.max(0, Number(b.paid_sen ?? 0) - waitingOf(b));
  const billByInst = new Map(live.map((b) => [b.instalment_id, b]));
  const cancelledByInst = new Map(bills.filter((b) => !live.includes(b)).map((b) => [b.instalment_id, b.invoice_number ?? b.note_number]));
  const billedMap = new Map<number, number>();
  for (const i of instalments) {
    const b = billByInst.get(i.id);
    if (b) billedMap.set(i.seq, Number(b.amount_sen));
  }
  const schedule = instalments.map((i) => ({ seq: i.seq, pctBp: i.pctBp, amountSen: i.amountSen ?? null }));
  const hasAgreed = hasAgreedAmounts(schedule);
  const preview = instalmentPreview(schedule, revised, billedMap, creditedSen, billedBeforeGoLiveSen);
  const covered = new Set(preview.filter((p) => p.beforeGoLive).map((p) => p.seq));
  const nextSeq = [...instalments].sort((a, b) => a.seq - b.seq).find((i) => !billByInst.has(i.id) && !covered.has(i.seq))?.seq ?? null;
  /* A covered instalment's share of what AutoCount invoiced: its cumulative target (the one instalmentPreview tested
     against it) less the previous instalment's; what was paid before go-live fills those shares oldest first. */
  /* Never past the contract: what AutoCount invoiced, or the contract sum when money was paid ahead of its invoicing
     (acc/reno-paid-before-golive; chew, 25 Nov 2026). A contract AutoCount never had has none. */
  const paidBeforeRaw = Math.max(0, Math.trunc(Number(paidBeforeGoLiveSen) || 0));
  const paidBefore = autocountCollected ? paidBeforeRaw : Math.min(paidBeforeRaw, autocountBooked ? Math.max(billedBeforeGoLiveSen, revised) : 0);
  const shareOf = new Map<number, number>();
  const paidOfSeq = new Map<number, number>();
  if (billedBeforeGoLiveSen > 0) {
    const sched = [...schedule].sort((a, b) => a.seq - b.seq);
    let prevTarget = 0;
    let left = paidBefore;
    for (const r of sched) {
      const target = nextInstalmentAmount({ instalments: sched, seq: r.seq, revisedContractSen: hasAgreed ? revised + creditedSen : revised, billedSen: 0 }).targetSen;
      if (covered.has(r.seq)) {
        const share = Math.max(0, target - prevTarget);
        const take = Math.min(left, share);
        left -= take;
        shareOf.set(r.seq, share);
        paidOfSeq.set(r.seq, take);
      } else if (prevTarget < billedBeforeGoLiveSen && billedBeforeGoLiveSen < target) {
        const share = billedBeforeGoLiveSen - prevTarget;
        const take = Math.min(left, share);
        left -= take;
        shareOf.set(r.seq, share);
        paidOfSeq.set(r.seq, take);
      }
      prevTarget = target;
    }
  }
  /* An invoice whose time was not kept is read as holding no VO: the VO then shows on the next instalment. So does one
     approved after go-live, on the instalments AutoCount's invoices cover. */
  const billedAt = new Map([
    ...[...covered].map((seq) => [seq, 0] as const),
    ...live.map((b) => [Number(b.seq), b.billed_at ? Date.parse(b.billed_at) : 0] as const),
  ]);
  const agreedTotalSen = schedule.reduce((s, i) => s + (i.amountSen ?? 0), 0);
  const vosHere = hasAgreed ? vosSinceGoLive(vos, revised + creditedSen - agreedTotalSen)
    : billedBeforeGoLiveSen <= 0 ? vos : goLiveContractSen === null ? [] : vosSinceGoLive(vos, revised + creditedSen - goLiveContractSen);
  const voShareOf = new Map(instalmentVoShares(schedule, vosHere, billedAt).map((v) => [v.seq, v]));
  let cum = 0;
  const rows: BillingInstalment[] = instalments.map((i) => {
    cum += i.pctBp;
    const b = billByInst.get(i.id);
    const before = !b && covered.has(i.seq);
    const share = shareOf.get(i.seq) ?? 0;
    const paidHere = paidOfSeq.get(i.seq) ?? 0;
    return {
      id: i.id, seq: i.seq, label: i.label, pctBp: i.pctBp, agreedSen: i.amountSen ?? null, cumBp: cum, description: i.description, stageCode: i.stageCode, trigger: i.trigger,
      isNext: i.seq === nextSeq,
      billedBeforeGoLive: before,
      beforeGoLiveSen: share,
      paidBeforeGoLiveSen: paidHere,
      paidBeforeGoLive: before && share > 0 && paidHere >= share,
      amountSen: preview.find((p) => p.seq === i.seq)?.amountSen ?? 0,
      voShareSen: voShareOf.get(i.seq)?.voShareSen ?? 0,
      voNos: voShareOf.get(i.seq)?.voNos ?? [],
      cancelledDocNo: b ? null : cancelledByInst.get(i.id) ?? null,
      bill: b ? {
        instalmentId: i.id, seq: Number(b.seq), kind: b.kind, amountSen: Number(b.amount_sen), invoiceDate: b.invoice_date,
        invoiceNumber: b.invoice_number, salesInvoiceId: b.sales_invoice_id, noteNumber: b.note_number, creditNoteId: b.credit_note_id,
        paidSen: paidOf(b), waitingSen: Math.min(waitingOf(b), Number(b.paid_sen ?? 0)), invoiceStatus: b.si_status, noteStatus: b.cn_status,
      } : null,
    };
  });
  const billedSen = live.reduce((s, b) => s + Number(b.amount_sen), 0) - creditedSen + billedBeforeGoLiveSen;
  /* Paid on the invoices, and paid on the order itself: a deposit is taken on the SO. Confirmed money only. What
     AutoCount was paid before go-live counts too, less the order payments before go-live it already holds. */
  /* No longer taken out of what was paid before go-live (see the header); kept on the view, as 0. */
  void orderPaidBeforeGoLiveSen;
  const onOrderBefore = 0;
  const onInvoicesSen = live.reduce((s, b) => s + (b.kind === 'INVOICE' ? paidOf(b) : 0), 0);
  const receivedSen = orderPaidSen + (paidBefore - onOrderBefore) + Math.max(0, onInvoicesSen - spentSen);
  const waitingSen = orderWaitingSen + live.reduce((s, b) => s + (b.kind === 'INVOICE' ? Math.min(waitingOf(b), Number(b.paid_sen ?? 0)) : 0), 0);
  const original = originalContractSen === null ? revised : Number(originalContractSen);
  return {
    soDocNo, status, originalContractSen: original, revisedContractSen: revised, voTotalSen: revised - original,
    billedSen, billedBeforeGoLiveSen, creditedSen, credits, receivedSen, paidBeforeGoLiveSen: paidBefore, orderPaidBeforeGoLiveSen: onOrderBefore,
    orderPaidSen, orderPoolSen: Math.max(0, orderPaidSen - onOrderBefore), waitingSen, orderWaitingSen, nextSeq, instalments: rows,
  };
}

/** An instalment invoice's due date: the invoice date plus the days the order's term names ("30 Days", "Net 14",
    "C30"); a term naming none (C.O.D., cash, blank) is due on the invoice date, a progress claim being payable on
    issue. A normal sales invoice takes its due date as keyed and has no default term to follow. */
export function dueDateOf(invoiceDate: string, term: string | null): string {
  const m = /(\d{1,3})/.exec(String(term ?? ''));
  const days = m ? Number(m[1]) : 0;
  const d = new Date(`${invoiceDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return invoiceDate;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface BillResult {
  kind: 'INVOICE' | 'CREDIT_NOTE' | 'ZERO';
  amountSen: number;
  invoiceNumber?: string;
  salesInvoiceId?: string;
  noteNumber?: string;
  creditNoteId?: string;
}

/** Billed ahead of this instalment. A later bill is its own share of the contract, so an earlier instalment billed again
    after its invoice was cancelled comes to what the screen previews (instalmentPreview), not a credit. */
export const billedBeforeInstalment = (view: Pick<BillingView, 'billedSen' | 'instalments'>, seq: number): number =>
  view.billedSen - view.instalments.reduce((s, i) => s + (i.seq > seq && i.bill ? i.bill.amountSen : 0), 0);

export async function billInstalment(
  db: RenoDb,
  actor: RenoActor,
  soDocNo: string,
  instalmentId: string,
  body: { invoiceDate?: string | null; expectedAmountSen: number; confirmCreditNote?: boolean; amountSen?: number | null },
): Promise<BillResult> {
  const head = await readContractHead(db, soDocNo, actor.companyId, true);
  if (!(RENO_LIVE_STATUSES as readonly string[]).includes(head.status)) throw refuse(409, 'contract_not_live', `A ${head.status} contract cannot be billed.`);
  const view = await billingView(db, soDocNo, actor.companyId);
  const inst = view.instalments.find((i) => i.id === instalmentId);
  if (!inst) throw refuse(404, 'instalment_not_found', 'That instalment is not on this contract.');
  if (inst.bill) throw refuse(409, 'already_billed', `Instalment ${inst.seq} is already billed.`);
  if (!inst.isNext) throw refuse(409, 'not_next', `Bill instalment ${view.nextSeq} first: instalments are billed in order.`, { nextSeq: view.nextSeq });
  const billedBefore = billedBeforeInstalment(view, inst.seq);
  const schedule = view.instalments.map((i) => ({ seq: i.seq, pctBp: i.pctBp, amountSen: i.agreedSen }));
  const n = nextInstalmentAmount({
    instalments: schedule,
    seq: inst.seq,
    revisedContractSen: view.revisedContractSen,
    billedSen: billedBefore,
    creditedSen: view.creditedSen,
  });
  if (n.amountSen !== body.expectedAmountSen) {
    throw refuse(409, 'stale_amount', 'The amount changed since this screen was opened (a variation order moved the contract sum). Check the new amount and bill again.',
      { amountSen: n.amountSen });
  }
  /* The amount billed may be raised (chew, 24 Nov 2026): never below what keeps the running total at the schedule's,
     never past the contract. What it bills ahead, the next instalments bill less (nextInstalmentAmount). */
  if (body.amountSen !== undefined && body.amountSen !== null && n.amountSen >= 0) {
    const want = body.amountSen;
    const range = instalmentBillRange(n, view.revisedContractSen, billedBefore);
    if (!Number.isSafeInteger(want) || want < range.minSen) {
      throw refuse(409, 'below_schedule', `Instalment ${inst.seq} must bill at least ${fmtSen(range.minSen)}: with what is billed already that is ${n.cumBp / 100}% of the contract, as the schedule says.`,
        { minSen: range.minSen, maxSen: range.maxSen });
    }
    if (want > range.maxSen) {
      throw refuse(409, 'over_contract', `Instalment ${inst.seq} can bill at most ${fmtSen(range.maxSen)}, the rest of the contract.`, { minSen: range.minSen, maxSen: range.maxSen });
    }
    n.amountSen = want;
  }
  const invoiceDate = body.invoiceDate || todayKl();
  /* The one line the invoice (and its e-invoice) carries, from finance's template (acc/einvoice-settings.ts). */
  /* A The Conts-branded invoice has its own wording (finance, 14 Dec 2026); Dream Crafter's keeps the main one. */
  const tplRows = await db.q<{ reno_invoice_description: string | null; reno_invoice_description_conts: string | null }>(
    'select reno_invoice_description, reno_invoice_description_conts from scm.acc_company_settings where company_id = $1', [actor.companyId]);
  const tpl = tplRows.length > 0 ? tplRows[0] : null;
  const template = isContsBranding(head.branding)
    ? (tpl?.reno_invoice_description_conts ?? DEFAULT_RENO_DESCRIPTION_CONTS)
    : (tpl?.reno_invoice_description ?? null);
  /* A raised amount prints the share of the contract it is, e.g. 20% where the schedule said 15%. */
  const scheduled = nextInstalmentAmount({ instalments: schedule, seq: inst.seq, revisedContractSen: view.revisedContractSen, billedSen: billedBefore, creditedSen: view.creditedSen }).amountSen;
  const pctBp = n.amountSen !== scheduled && view.revisedContractSen > 0 ? Math.round((n.amountSen * BP_SCALE) / view.revisedContractSen) : inst.pctBp;
  const label = renderRenoDescription(template, { seq: inst.seq, pctBp, label: inst.label, soDocNo });
  const creditLabel = `Credit: ${label}`.length > MAX_DESCRIPTION ? `Credit: ${label}`.slice(0, MAX_DESCRIPTION - 1) + '…' : `Credit: ${label}`;
  let result: BillResult;
  if (n.amountSen > 0) {
    const invoiceNumber = await mintDocNo(db, 'sales_invoices', 'invoice_number', `${actor.docPrefix}SI-${yymmOf(invoiceDate)}`);
    const term = (await db.q<{ display_term: string | null }>('select display_term from scm.mfg_sales_orders where doc_no = $1', [soDocNo]))[0] as { display_term: string | null } | undefined;
    const [si] = await db.q<{ id: string }>(
      /* The customer header a sales invoice prints (Code, Tel, Email, address, Due; chew, 21 Nov 2026), as the DO -> SI path
         stamps it (lib/si-from-do.ts): phone, email and the address from the SO as it holds them (owner, 14 Oct 2026), the
         customer's debtor account where the SO names none, and the due date from the order's term (dueDateOf). On a
         database with migration 0116 its trigger also stamps the project, building and unit. The order's salesperson too,
         so they can open and print their own customer's invoice (the invoice reads are scoped to salesperson_id). */
      `insert into scm.sales_invoices (invoice_number, so_doc_no, debtor_code, debtor_name, invoice_date, subtotal_sen, total_sen, others_sen,
          local_total_sen, line_count, status, sent_at, confirmed_at, notes, branding, created_by, company_id, phone, email, address1, address2,
          city, postcode, state, customer_state, customer_country, salesperson_id, due_date)
       select $1, $2, coalesce($3, d.code), $4, $5::date, $6, $6, $6, $6, 1, 'SENT', now(), now(), $7, $8, $9, $10,
              coalesce(nullif(o.phone, ''), d.phone), coalesce(nullif(o.email, ''), d.email), o.address1, o.address2,
              o.city, o.postcode, o.customer_state, o.customer_state, o.customer_country, o.salesperson_id, $11::date
         from scm.mfg_sales_orders o
         left join lateral (select x.code, x.phone, x.email from scm.debtors x
                             where x.company_id = o.company_id and (x.code = $3 or ($3::text is null and x.customer_id::text = o.customer_id::text))
                             order by (x.code = $3) desc nulls last, x.is_active desc, x.created_at limit 1) d on true
        where o.doc_no = $2
       returning id`,
      [invoiceNumber, soDocNo, head.debtorCode, head.debtorName, invoiceDate, n.amountSen, label, head.branding, actor.staffId, actor.companyId,
        dueDateOf(invoiceDate, term?.display_term ?? null)],
    );
    await db.q(
      `insert into scm.sales_invoice_items (sales_invoice_id, item_code, item_group, description, qty, unit_price_sen, line_total_sen, uom, line_no, company_id)
       values ($1, 'RENO-PROGRESS', 'RENOVATION', $2, 1, $3, $3, 'LOT', 1, $4)`,
      [si.id, label, n.amountSen, actor.companyId],
    );
    result = { kind: 'INVOICE', amountSen: n.amountSen, invoiceNumber, salesInvoiceId: si.id };
  } else if (n.amountSen < 0) {
    if (!body.confirmCreditNote) {
      throw refuse(409, 'credit_note_needs_confirm', `This instalment comes to ${fmtSen(n.amountSen)}: the contract is over-billed. Confirm to raise a credit note.`,
        { amountSen: n.amountSen });
    }
    /* The note's line names the advance account for now; posting spreads it over revenue by the waterfall and
       rewrites the line to the accounts it went to (acc/reno-ledger postRenovationCredit). */
    const advance = await advanceAccountOf(db, soDocNo);
    const noteNumber = await mintDocNo(db, 'acc_credit_notes', 'note_number', `${actor.docPrefix}CN-${yymmOf(invoiceDate)}`);
    const [cn] = await db.q<{ id: string }>(
      `insert into scm.acc_credit_notes (company_id, note_number, kind, party_type, party_code, party_name, so_doc_no, source_doc_no, note_date,
          total_sen, reason, status, created_by)
       values ($1, $2, 'CN', 'CUSTOMER', $3, $4, $5, $5, $6::date, $7, $8, 'DRAFT', $9) returning id`,
      [actor.companyId, noteNumber, head.debtorCode, head.debtorName, soDocNo, invoiceDate, -n.amountSen, creditLabel, actor.name],
    );
    await db.q(
      `insert into scm.acc_credit_note_lines (company_id, note_id, line_no, description, account_code, amount_sen) values ($1, $2, 1, $3, $4, $5)`,
      [actor.companyId, cn.id, creditLabel, advance, -n.amountSen],
    );
    result = { kind: 'CREDIT_NOTE', amountSen: n.amountSen, noteNumber, creditNoteId: cn.id };
  } else {
    result = { kind: 'ZERO', amountSen: 0 };
  }
  /* One bill per instalment: a cancelled one is replaced. Its document keeps its own record. */
  await db.q(`delete from scm.reno_instalment_bills where instalment_id = $1`, [instalmentId]);
  await db.q(
    `insert into scm.reno_instalment_bills (company_id, so_doc_no, instalment_id, seq, kind, amount_sen, cum_bp, revised_contract_sen, billed_before_sen,
        invoice_date, sales_invoice_id, invoice_number, credit_note_id, note_number, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11, $12, $13, $14, $15)`,
    [actor.companyId, soDocNo, instalmentId, inst.seq, result.kind, result.amountSen, n.cumBp, view.revisedContractSen, billedBefore, invoiceDate,
      result.salesInvoiceId ?? null, result.invoiceNumber ?? null, result.creditNoteId ?? null, result.noteNumber ?? null, actor.name],
  );
  await auditSo(db, {
    companyId: actor.companyId, docNo: soDocNo, action: 'BILL_INSTALMENT', actorName: actor.name,
    note: `Instalment ${inst.seq}: ${result.kind === 'INVOICE' ? result.invoiceNumber : result.kind === 'CREDIT_NOTE' ? result.noteNumber : 'nothing to bill'} ${fmtSen(result.amountSen)}`,
  });
  return result;
}

async function advanceAccountOf(db: RenoDb, soDocNo: string): Promise<string> {
  const [c] = await db.q<{ advance_account_code: string | null }>(`select advance_account_code from scm.reno_so_contracts where so_doc_no = $1`, [soDocNo]);
  const code = String(c?.advance_account_code ?? '').trim();
  if (!code) throw refuse(409, 'no_advance_account', `Contract ${soDocNo} has no advance account yet. Finance sets it first, then try again.`);
  return code;
}

/** What the contract has invoiced, net: issued invoices + what AutoCount invoiced before go-live − contract credits −
    negative instalments (cancelled documents left out). */
export async function netBilledSql(db: RenoDb, soDocNo: string): Promise<number> {
  const [r] = await db.q<{ net_billed_sen: number | string | null }>(
    `select (
        coalesce((select sum(si.total_sen) from scm.sales_invoices si
                   where si.so_doc_no = $1 and si.status::text not in ('DRAFT', 'CANCELLED')), 0)
      + coalesce((select ${INVOICED_BEFORE_GOLIVE_SQL} from scm.reno_so_contracts c where c.so_doc_no = $1), 0)
      - coalesce((select sum(cc.amount_sen) from scm.reno_contract_credits cc
                    left join scm.acc_credit_notes cn on cn.id = cc.credit_note_id
                   where cc.so_doc_no = $1 and coalesce(cn.status, '') <> 'CANCELLED'), 0)
      - coalesce((select sum(-b.amount_sen) from scm.reno_instalment_bills b
                    left join scm.acc_credit_notes cn on cn.id = b.credit_note_id
                   where b.so_doc_no = $1 and b.kind = 'CREDIT_NOTE' and coalesce(cn.status, '') <> 'CANCELLED'), 0)
      )::bigint as net_billed_sen`,
    [soDocNo],
  );
  return Number(r?.net_billed_sen ?? 0);
}

export interface CreditResult { noteNumber: string; creditNoteId: string; amountSen: number }

/** A credit note that lowers the contract (see the header): a special discount, less work, a refund. */
export async function creditContract(
  db: RenoDb,
  actor: RenoActor,
  soDocNo: string,
  body: { amountSen: number; reason: string; noteDate?: string | null },
): Promise<CreditResult> {
  const amountSen = Number(body.amountSen);
  if (!Number.isSafeInteger(amountSen) || amountSen <= 0) throw refuse(400, 'invalid_amount', 'The credit must be an amount above zero.');
  const reason = String(body.reason ?? '').trim();
  if (!reason) throw refuse(400, 'reason_required', 'Say why the contract is credited (for example a special discount or a refund).');
  const head = await readContractHead(db, soDocNo, actor.companyId, true);
  if (!(RENO_LIVE_STATUSES as readonly string[]).includes(head.status)) throw refuse(409, 'contract_not_live', `A ${head.status} contract cannot be credited.`);
  const net = await netBilledSql(db, soDocNo);
  if (amountSen > net) {
    throw refuse(409, 'credit_exceeds_billed',
      `A credit note of ${fmtSen(amountSen)} is more than ${soDocNo} has invoiced so far (${fmtSen(net)}, net of earlier credits). Invoice first, or credit less.`,
      { netBilledSen: net });
  }
  if (!head.debtorCode) throw refuse(409, 'no_customer_account', `Contract ${soDocNo} names no customer account. Set it, then try again.`);
  const advance = await advanceAccountOf(db, soDocNo);
  const noteDate = body.noteDate || todayKl();
  const noteNumber = await mintDocNo(db, 'acc_credit_notes', 'note_number', `${actor.docPrefix}CN-${yymmOf(noteDate)}`);
  const [cn] = await db.q<{ id: string }>(
    `insert into scm.acc_credit_notes (company_id, note_number, kind, party_type, party_code, party_name, so_doc_no, source_doc_no, note_date,
        total_sen, reason, status, created_by)
     values ($1, $2, 'CN', 'CUSTOMER', $3, $4, $5, $5, $6::date, $7, $8, 'DRAFT', $9) returning id`,
    [actor.companyId, noteNumber, head.debtorCode, head.debtorName, soDocNo, noteDate, amountSen, reason, actor.name],
  );
  await db.q(
    `insert into scm.acc_credit_note_lines (company_id, note_id, line_no, description, account_code, amount_sen) values ($1, $2, 1, $3, $4, $5)`,
    [actor.companyId, cn.id, reason, advance, amountSen],
  );
  /* The contract comes down by the credit: one RENO-CREDIT row of minus its amount, sharing its id with the credit
     record so a cancelled note can find and cancel it. */
  const creditId = crypto.randomUUID();
  const [max] = await db.q<{ n: number | null }>(`select max(line_no) as n from scm.mfg_sales_order_items where doc_no = $1`, [soDocNo]);
  await db.q(
    `insert into scm.mfg_sales_order_items (id, doc_no, line_date, debtor_name, item_group, item_code, description, uom, location,
        qty, unit_price_sen, discount_sen, total_sen, total_inc_sen, balance_sen, unit_cost_sen, line_cost_sen, line_margin_sen, line_no, company_id)
     values ($1, $2, $3::date, $4, 'RENOVATION', 'RENO-CREDIT', $5, 'LOT', '', 1, $6, 0, $6, $6, $6, 0, 0, $6, $7, $8)`,
    [creditId, soDocNo, noteDate, head.debtorName, `Credit note ${noteNumber}: ${reason}`, -amountSen, Number(max?.n ?? 0) + 1, actor.companyId],
  );
  await db.q(
    `insert into scm.reno_contract_credits (id, company_id, so_doc_no, credit_note_id, note_number, amount_sen, created_by)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [creditId, actor.companyId, soDocNo, cn.id, noteNumber, amountSen, actor.name],
  );
  await recomputeSoHeader(db, soDocNo);
  await auditSo(db, { companyId: actor.companyId, docNo: soDocNo, action: 'CREDIT_CONTRACT', actorName: actor.name, note: `${noteNumber} ${fmtSen(amountSen)}: ${reason}` });
  return { noteNumber, creditNoteId: cn.id, amountSen };
}
