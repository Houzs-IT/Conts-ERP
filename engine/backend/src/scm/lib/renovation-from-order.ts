/* An ordinary sales order turned into a renovation contract, in place (owner, 19 Dec 2026).

   Renovation jobs were entered as ordinary sales orders. Such an order has no customer account and no advance account of
   its own, so its payments could not be booked, or were booked to the customer of the order it was copied from, and no
   instalment could be invoiced. This makes it the contract it should have been. Its number, lines, purchase orders,
   payments and payment terms stay as they are; it gains what a contract has:
     - the project's own customer account and advance account: new ones, or AutoCount's where AutoCount had the job;
     - the contract record, with the order's lines by area, and the contract status;
     - where AutoCount booked the job before go-live, what it booked as the baseline, so the ledger posts only the
       difference (acc/reno-ledger), and what it collected.

   What AutoCount booked is not typed in. It is what AutoCount collected plus what its customer still owed at go-live
   (the opening invoices less the opening credits); what AutoCount already took to income is that less the balance left
   on its advance account. Only the two accounts and the amount collected are chosen.

   An order signed before go-live that AutoCount never booked takes a baseline of 0: the ledger would otherwise wait for
   AutoCount's figures for ever, and the whole contract posts on the go-live day.

   The ledger follows after the commit: the order's payments move to the contract's customer (acc/reno-order-payments)
   and the contract posts.

   Since 21 Dec 2026 a renovation order confirmed from New Sales Order takes the same step by itself
   (lib/renovation-new-order): new accounts, no AutoCount figures. This stays finance's button for the orders entered
   before that, and for a job AutoCount may already have booked. */

import { auditSo, refuse, type RenoDb } from './renovation-db';
import { insertSections, readInstalments } from './renovation-doc-lines';
import { contractBrand, fillProjectBrand, recomputeSoHeader, type ContractBrand } from './renovation-so';
import type { RenoActor } from './renovation-quotation';
import type { NormInstalment, NormLine, NormSection } from './renovation-validate';
import { contractOrderKind, ensureDebtorSql } from '../../conts/parties';
import { ADVANCE_PARENT, openAdvanceAccountSql, type AdvanceKind } from '../../acc/reno-advance-account';
import { goLiveOf } from '../../acc/go-live';
import { lineAmounts, MEASURE_SCALE, roundDiv } from '../shared/renovation-money';
import { cleanRoomName, cleanRoomSections } from '../shared/renovation-property';
import { fmtSen } from '../shared/format';

/** The order's History row that says it was turned: running the tool again on such an order only finishes the books. */
export const TURNED_ACTION = 'turned_into_contract';
/** What an order that is not a contract yet reads as: confirmed, or confirmed with all its goods already in stock. */
const CONFIRMED_STATUSES: ReadonlySet<string> = new Set(['CONFIRMED', 'READY_TO_SHIP']);
/** Lines that name no area, as the order's own print heads them. */
export const NO_AREA_HEADING = 'Other items';

export interface TurnInput {
  soDocNo: string;
  /** The customer account AutoCount keeps the job under; null opens the project's own. */
  customerCode: string | null;
  /** AutoCount's advance account (480 / 481) of the job; null opens the project's own. */
  advanceAccountCode: string | null;
  /** What AutoCount collected on the job; null takes the figure finance already gave on the order. */
  receivedSen: number | null;
}

export interface OrderLine {
  id: string; lineNo: number | null; itemCode: string; description: string; remark: string; uom: string | null; room: string;
  qty: number; unitPriceSen: number; totalSen: number; unitCostSen: number; lineCostSen: number;
  measureMilli: number | null; measureUom: string | null; measureRateSen: number | null;
  supplierId: string | null;
  /** Its product is in the catalog. */
  known: boolean;
}

export interface TurnPayment {
  id: string; paidOn: string; amountSen: number; method: string; receiptNo: string | null;
  /** Finance confirmed it (a formal receipt). */
  confirmed: boolean;
  /** Its journal that still counts, and the customer it names. */
  jeNo: string | null; partyCode: string | null; partyName: string | null;
  /** The customer finance has since merged that one into (acc/debtor-merge): its balance is there. */
  mergedInto: string | null;
  /** A bank statement line is matched to that journal: it follows the payment. */
  bankMatched: boolean;
  /** That journal's month is closed on its bank: nothing in it may move. */
  monthClosed: boolean;
}

export interface CustomerFact { code: string; name: string; control: string; active: boolean; usedBy: string | null; owedSen: number }
export interface AdvanceFact {
  code: string; name: string; parent: string; grandParent: string; active: boolean; hasChildren: boolean; usedBy: string | null;
  /** Its balance before go-live: what AutoCount had booked and not yet taken to income. */
  balanceSen: number;
  /** What moved on it since. */
  movedSinceSen: number;
}

/** Everything the checks and the preview read about the order. */
export interface TurnFacts {
  soDocNo: string; soKind: string; status: string; soDate: string; version: number;
  /** It became a contract through this tool. */
  turned: boolean;
  customerName: string; phone: string | null; email: string | null; building: string; unitNo: string; agent: string; branding: string;
  projectId: number | null; projectName: string; projectCustomerId: string | null;
  account: { code: string; name: string | null } | null;
  brand: ContractBrand | null; kind: AdvanceKind;
  /** The control account this kind's customers sit under (scm.acc_debtor_control_map). */
  control: string | null;
  goLiveDay: string | null;
  roomSections: string[]; lines: OrderLine[]; instalments: NormInstalment[];
  recordedReceivedSen: number | null;
  invoices: string[];
  payments: TurnPayment[];
  customer: CustomerFact | null; advance: AdvanceFact | null;
}

/** What AutoCount had on the job at go-live (see the header). */
export interface AutocountFigures { receivedSen: number; owedSen: number; bookedSen: number; advanceSen: number; incomeSen: number }

/** The contract's own posting: signed whole, only the difference from what AutoCount booked, or nothing at all. */
export interface ContractPosts { how: 'signed' | 'difference' | 'nothing'; amountSen: number; date: string }

export type PaymentStep = 'kept' | 'move' | 'book' | 'waiting';

export interface TurnPreview {
  soDocNo: string; version: number; soDate: string; turned: boolean;
  customerName: string; building: string; unitNo: string; projectName: string;
  kind: AdvanceKind; brand: string | null;
  /** Where its two accounts sit: the control its customer is under, and the parent of its advance account. */
  control: string | null; advanceParent: string;
  contractSen: number; areas: Array<{ heading: string; lines: number }>;
  instalments: Array<{ label: string; pctBp: number }>;
  /** The customer account on the order today. */
  account: { code: string; name: string | null } | null;
  /** The accounts the contract takes; a null code is opened with it. */
  customer: { code: string | null; name: string }; advance: { code: string | null; name: string };
  /** Accounts whose names carry the unit number and the building, and that no live order uses. */
  suggestions: { customers: Array<{ code: string; name: string }>; advances: Array<{ code: string; name: string }> };
  recordedReceivedSen: number | null;
  autocount: AutocountFigures | null;
  /** What the ledger posts for the contract; null once it is a contract (its own page shows that). */
  posts: ContractPosts | null;
  payments: Array<TurnPayment & { step: PaymentStep }>;
  problems: string[];
}

const num = (v: unknown): number => Number(v ?? 0) || 0;
const text = (v: unknown): string => String(v ?? '').trim();
const kindLabel = (k: AdvanceKind): string => ADVANCE_PARENT[k].label;
export const contractSenOf = (lines: readonly OrderLine[]): number => lines.reduce((s, l) => s + l.totalSen, 0);

/** Whether an account's name carries this unit number: "VISTA A-10-5" names A-10-5, not A-10-50 nor BA-10-5. */
export function namesUnit(name: string, unitNo: string): boolean {
  const unit = unitNo.trim().toUpperCase();
  if (!unit) return false;
  const hay = name.toUpperCase();
  const part = /[A-Z0-9-]/;
  for (let at = hay.indexOf(unit); at >= 0; at = hay.indexOf(unit, at + 1)) {
    if (!part.test(hay[at - 1] ?? ' ') && !part.test(hay[at + unit.length] ?? ' ')) return true;
  }
  return false;
}

const squash = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const words = (s: string): string[] => s.toUpperCase().split(/[^A-Z0-9]+/);

/** Whether an account's name can be this building's: unit numbers repeat from one building to the next. AutoCount
    shortens a building's name ("VISTA" for VISTA TWO), so one word of it is enough. */
export function namesBuilding(name: string, building: string): boolean {
  const whole = squash(building);
  if (!whole || squash(name).includes(whole)) return true;
  const named = new Set(words(name));
  return words(building).some((w) => w.length > 2 && w !== 'THE' && named.has(w));
}

/** One order line as the contract holds it: tied to the same sales order line, reading as the contracts made from a
    quotation do (the remark is the line's own text, else the product's name). The amount is the order's to the sen: a
    discounted line keeps its price and its amount is set. */
function contractLine(l: OrderLine, sortOrder: number): NormLine {
  const measured = l.measureMilli !== null && l.measureMilli > 0;
  const line: NormLine = {
    id: crypto.randomUUID(), parentId: null, kind: 'ITEM', sortOrder, room: '', itemCode: l.itemCode, description: l.remark || l.description,
    qty: l.qty, measureMilli: measured ? l.measureMilli : null, measureUom: measured ? (l.measureUom ?? l.uom ?? 'FT') : null, uom: l.uom,
    unitPriceSen: measured ? (l.measureRateSen ?? l.unitPriceSen) : l.unitPriceSen, listPriceSen: null, discountBp: 0, amountOverrideSen: null,
    isFoc: false, supplyByOwner: false, highlight: 'NONE', supplierId: l.supplierId,
    unitCostSen: Math.max(0, measured ? roundDiv(l.lineCostSen * MEASURE_SCALE, l.measureMilli!) : l.unitCostSen),
    stageCode: null, processingAfterDays: null, deliveryAfterDays: null, pageBreakBefore: false,
    voChange: null, omitTargetLineId: null, omitQty: null, soItemId: l.id,
  };
  return lineAmounts(line).netSen === l.totalSen ? line : { ...line, amountOverrideSen: l.totalSen };
}

/** The order's lines by area, in the order's own area order; an area with no line is left out, and lines that name no
    area come last. Two spellings of one area (letter case, spaces) are one. */
export function sectionsFromOrder(roomSections: readonly string[], lines: readonly OrderLine[]): NormSection[] {
  const headings = cleanRoomSections([...roomSections, ...lines.map((l) => l.room)]);
  const byArea = new Map<string, OrderLine[]>();
  for (const l of lines) {
    const key = cleanRoomName(l.room).toLowerCase();
    byArea.set(key, [...(byArea.get(key) ?? []), l]);
  }
  const areas = [...headings.map((heading) => ({ heading, lines: byArea.get(heading.toLowerCase()) ?? [] })),
    { heading: NO_AREA_HEADING, lines: byArea.get('') ?? [] }].filter((a) => a.lines.length > 0);
  return areas.map((a, i) => ({
    id: crypto.randomUUID(), heading: a.heading, bandColor: null, sortOrder: i + 1, lumpSumSen: null, pageBreakBefore: false,
    lines: a.lines.map((l, j) => contractLine(l, j + 1)),
  }));
}

/** AutoCount's figures for the accounts chosen; null when AutoCount had nothing on the job. */
export function autocountFigures(f: Pick<TurnFacts, 'recordedReceivedSen' | 'customer' | 'advance'>, input: Pick<TurnInput, 'receivedSen'>): AutocountFigures | null {
  const receivedSen = input.receivedSen ?? f.recordedReceivedSen ?? 0;
  const owedSen = f.customer?.owedSen ?? 0;
  const advanceSen = f.advance?.balanceSen ?? 0;
  if (receivedSen === 0 && owedSen === 0 && advanceSen === 0) return null;
  const bookedSen = receivedSen + owedSen;
  return { receivedSen, owedSen, bookedSen, advanceSen, incomeSen: bookedSen - advanceSen };
}

/** The contract record's figures from AutoCount's. */
export function contractSeed(ac: AutocountFigures | null, soDate: string, goLiveDay: string | null): {
  goliveContractSen: number | null; billedBeforeGoliveSen: number; autocountReceivedSen: number | null;
} {
  const booked = ac?.bookedSen ?? 0;
  const beforeGoLive = goLiveDay !== null && soDate < goLiveDay;
  return {
    goliveContractSen: booked > 0 ? booked : beforeGoLive ? 0 : null,
    billedBeforeGoliveSen: booked > 0 ? ac!.incomeSen : 0,
    autocountReceivedSen: ac && (ac.receivedSen > 0 || booked > 0) ? ac.receivedSen : null,
  };
}

/** What the ledger will post for the contract itself (acc/reno-ledger postContractChange). */
export function contractPosts(contractSen: number, seed: { goliveContractSen: number | null }, soDate: string, goLiveDay: string | null): ContractPosts {
  if (seed.goliveContractSen === null) return { how: 'signed', amountSen: contractSen, date: soDate };
  const amountSen = contractSen - seed.goliveContractSen;
  return { how: amountSen === 0 ? 'nothing' : 'difference', amountSen, date: goLiveDay !== null && soDate < goLiveDay ? goLiveDay : soDate };
}

/** What happens to a payment: booked to another customer (or to none) it moves; confirmed and not booked it is booked;
    not confirmed yet it waits for finance as before. One whose customer was merged into the contract's is there already. */
export function paymentStep(p: Pick<TurnPayment, 'jeNo' | 'partyCode' | 'mergedInto' | 'confirmed'>, customerCode: string | null): PaymentStep {
  if (p.jeNo !== null) return customerCode !== null && (p.partyCode === customerCode || p.mergedInto === customerCode) ? 'kept' : 'move';
  return p.confirmed ? 'book' : 'waiting';
}

/** What stops the order from becoming a contract. Pure: the facts come from readTurnFacts. */
export function turnProblems(f: TurnFacts, input: TurnInput): string[] {
  const doc = f.soDocNo;
  if (f.turned) return f.status === 'CANCELLED' ? [`${doc} is cancelled.`] : [];
  if (f.soKind === 'RENOVATION') return [`${doc} is already a renovation contract.`];
  if (!CONFIRMED_STATUSES.has(f.status)) return [`${doc} is ${f.status.toLowerCase()}: only a confirmed order can become a contract.`];
  const p: string[] = [];
  if (f.projectId === null) p.push(`Link ${doc} to its project first.`);
  else if (!f.brand) p.push('Choose the brand on the project first: it decides which accounts the contract takes.');
  if (f.lines.length === 0 || contractSenOf(f.lines) <= 0) p.push(`${doc} has no price yet.`);
  if (f.instalments.length === 0) p.push('Set the payment terms on the order first.');
  const unknown = [...new Set(f.lines.filter((l) => !l.known).map((l) => l.itemCode))];
  if (unknown.length) p.push(`Products not in the catalog: ${unknown.join(', ')}.`);
  if (f.invoices.length) p.push(`${doc} already has an invoice (${f.invoices.join(', ')}): a contract bills by instalment.`);
  if (f.payments.some((x) => x.method === 'converted')) p.push(`${doc} holds money moved from another order: leave this one to finance.`);
  for (const x of f.payments.filter((y) => paymentStep(y, text(input.customerCode) || null) === 'move')) {
    if (x.monthClosed) p.push(`The payment of ${fmtSen(x.amountSen)} on ${x.paidOn} is on another customer and its bank month is closed. Reopen that month first.`);
    if (x.mergedInto) p.push(`The payment of ${fmtSen(x.amountSen)} on ${x.paidOn} was booked on ${x.partyCode}, since merged into ${x.mergedInto}: leave this one to finance.`);
  }
  if (!f.control) p.push(`No customer control account is mapped for ${kindLabel(f.kind)} contracts. Finance maps it first.`);

  const code = text(input.customerCode);
  if (code) {
    const c = f.customer;
    if (!c) p.push(`${code} is not a customer of this company (Debtors).`);
    else {
      if (!c.active) p.push(`Customer ${code} is switched off.`);
      if (f.control && c.control !== f.control) p.push(`Customer ${code} is under ${c.control}, not ${f.control}, the account of ${kindLabel(f.kind)} customers.`);
      if (c.usedBy) p.push(`Customer ${code} is already on ${c.usedBy}: each project has its own.`);
    }
  }
  const advance = text(input.advanceAccountCode);
  if (advance) {
    const a = f.advance;
    const parent = ADVANCE_PARENT[f.kind].code;
    if (!a) p.push(`${advance} is not in the chart of accounts.`);
    else if (a.parent !== parent && a.grandParent !== parent) p.push(`${advance} is not a sub-account of ${parent}, the advances for ${kindLabel(f.kind)}.`);
    else {
      if (!a.active) p.push(`${advance} is deactivated in the chart.`);
      if (a.hasChildren) p.push(`${advance} has sub-accounts of its own: choose the project's own account.`);
      if (a.usedBy) p.push(`${advance} is already the advance account of ${a.usedBy}.`);
      if (a.movedSinceSen !== 0) p.push(`${advance} has moved by ${fmtSen(a.movedSinceSen)} since go-live: leave this one to finance.`);
    }
  }
  if (input.receivedSen !== null && (!Number.isInteger(input.receivedSen) || input.receivedSen < 0)) {
    p.push('What AutoCount collected must be a plain RM figure, zero or more.');
    return p;
  }
  const ac = autocountFigures(f, input);
  if (ac && ac.receivedSen > 0 && !code) p.push(`AutoCount collected ${fmtSen(ac.receivedSen)} on this job: choose the customer account it is under.`);
  else if (ac && ac.bookedSen < 0) p.push(`Customer ${code} had paid ${fmtSen(-ac.owedSen)} ahead at go-live: fill in what AutoCount collected on this job.`);
  else if (ac && ac.bookedSen > 0 && !advance) p.push(`AutoCount booked ${fmtSen(ac.bookedSen)} for this job: choose its advance account.`);
  else if (ac && f.advance && (ac.advanceSen < 0 || ac.incomeSen < 0)) {
    p.push(`${advance} held ${fmtSen(ac.advanceSen)} at go-live, which does not fit the ${fmtSen(ac.bookedSen)} AutoCount booked for this job. Check the customer, the account and the amount collected.`);
  }
  return p;
}

/** The preview finance sees. `suggestions` are read beside the facts. */
export function turnPreview(f: TurnFacts, input: TurnInput, suggestions: TurnPreview['suggestions']): TurnPreview {
  const contractSen = contractSenOf(f.lines);
  const unitLabel = [f.building, f.unitNo].filter(Boolean).join(' ');
  const code = text(input.customerCode) || null;
  const advance = text(input.advanceAccountCode) || null;
  const autocount = f.turned ? null : autocountFigures(f, input);
  const accountName = unitLabel ? `${f.customerName} (${unitLabel})` : f.customerName;
  /* Once turned, the contract's own account is the one its payments belong on. */
  const payTo = f.turned ? f.account?.code ?? null : code;
  return {
    soDocNo: f.soDocNo, version: f.version, soDate: f.soDate, turned: f.turned,
    customerName: f.customerName, building: f.building, unitNo: f.unitNo, projectName: f.projectName,
    kind: f.kind, brand: f.brand?.name ?? (f.branding || null), control: f.control, advanceParent: ADVANCE_PARENT[f.kind].code,
    contractSen, areas: sectionsFromOrder(f.roomSections, f.lines).map((s) => ({ heading: s.heading, lines: s.lines.length })),
    instalments: f.instalments.map((i) => ({ label: i.label, pctBp: i.pctBp })),
    account: f.account,
    customer: { code, name: f.customer?.name ?? accountName },
    advance: { code: advance, name: f.advance?.name ?? (f.projectName || unitLabel || f.customerName) },
    suggestions, recordedReceivedSen: f.recordedReceivedSen, autocount,
    posts: f.turned ? null : contractPosts(contractSen, contractSeed(autocount, f.soDate, f.goLiveDay), f.soDate, f.goLiveDay),
    payments: f.payments.map((p) => ({ ...p, step: paymentStep(p, payTo) })),
    problems: turnProblems(f, input),
  };
}

/* ── Reading ────────────────────────────────────────────────────────────── */

interface HeaderRow {
  so_kind: string | null; status: string; so_date: string; version: number; debtor_name: string | null; debtor_code: string | null; account_name: string | null;
  phone: string | null; email: string | null; building: string | null; unit_no: string | null; agent: string | null; branding: string | null;
  project_id: number | string | null; project_name: string | null; project_customer_id: string | null; room_sections: unknown; turned: boolean;
}
interface LineRow {
  id: string; line_no: number | null; item_code: string; description: string | null; remark: string | null; uom: string | null; room: string | null;
  qty: number; unit_price_sen: number; total_sen: number; unit_cost_sen: number; line_cost_sen: number;
  measure: string | null; measure_uom: string | null; measure_rate_sen: number | null; supplier_id: string | null; known: boolean;
}

interface PaymentRow {
  id: string; paid_on: string; amount_sen: number; method: string; or_number: string | null; confirmed: boolean | null;
  je_no: string | null; party_code: string | null; party_name: string | null; merged_into: string | null; bank_matched: boolean; month_closed: boolean;
}
interface CustomerRow { code: string; name: string; control_account: string; is_active: boolean; owed_sen: string | number; used_by: string | null }
interface AdvanceRow {
  code: string; name: string; parent: string | null; grand_parent: string | null; is_active: boolean; has_children: boolean; used_by: string | null;
  balance_sen: string | number; moved_sen: string | number;
}

async function readLines(db: RenoDb, companyId: number, docNo: string): Promise<OrderLine[]> {
  const rows = await db.q<LineRow>(
    `select i.id::text as id, i.line_no, i.item_code, i.description, i.remark, i.uom, i.room, i.qty, i.unit_price_sen, i.total_sen, i.unit_cost_sen, i.line_cost_sen,
            i.measure::text as measure, i.measure_uom, i.measure_rate_sen, b.supplier_id,
            exists (select 1 from scm.mfg_products p where p.company_id = i.company_id and p.code = i.item_code) as known
       from scm.mfg_sales_order_items i
       left join lateral (select smb.supplier_id::text as supplier_id from scm.supplier_material_bindings smb
                           where smb.company_id = i.company_id and smb.item_code = i.item_code
                           order by smb.is_main_supplier desc, smb.is_cost_anchor desc, smb.created_at limit 1) b on true
      where i.company_id = $1 and i.doc_no = $2 and not coalesce(i.cancelled, false)
      order by i.line_no nulls last, i.id`, [companyId, docNo]);
  return rows.map((r) => ({
    id: r.id, lineNo: r.line_no, itemCode: text(r.item_code), description: text(r.description), remark: text(r.remark), uom: r.uom, room: text(r.room),
    qty: num(r.qty), unitPriceSen: num(r.unit_price_sen), totalSen: num(r.total_sen), unitCostSen: num(r.unit_cost_sen), lineCostSen: num(r.line_cost_sen),
    measureMilli: r.measure === null ? null : Math.round(Number(r.measure) * MEASURE_SCALE), measureUom: r.measure_uom,
    measureRateSen: r.measure_rate_sen === null ? null : Number(r.measure_rate_sen), supplierId: r.supplier_id, known: r.known === true,
  }));
}

async function readPayments(db: RenoDb, companyId: number, docNo: string): Promise<TurnPayment[]> {
  const rows = await db.q<PaymentRow>(
    `select p.id::text as id, p.paid_at::date::text as paid_on, p.amount_sen, p.method, r.or_number, (r.status = 'FORMAL') as confirmed, j.je_no, l.party_code,
            coalesce(d.name, l.party_name) as party_name,
            (select split_part(m.source_doc_no, '>', 2) from scm.journal_entries m
              where m.company_id = $1 and m.source_type = 'DMERGE' and not coalesce(m.reversed, false) and split_part(m.source_doc_no, '>', 1) = l.party_code limit 1) as merged_into,
            exists (select 1 from scm.acc_bank_statement_matches m where m.company_id = $1 and m.je_no = j.je_no) as bank_matched,
            exists (select 1 from scm.journal_entry_lines b join scm.acc_bank_month_locks k on k.company_id = $1 and k.account_code = b.account_code
                     where b.journal_entry_id = j.id and b.debit_sen > 0 and k.released_at is null and k.period_month = date_trunc('month', j.entry_date)::date) as month_closed
       from scm.mfg_sales_order_payments p
       left join lateral (select x.or_number, x.status from scm.acc_official_receipts x
                           where x.company_id = $1 and x.payment_source = 'SOPAY' and x.payment_id = p.id::text limit 1) r on true
       left join lateral (select e.id, e.je_no, e.entry_date from scm.journal_entries e
                           where e.company_id = $1 and e.source_type = 'SOPAY' and e.source_doc_no = p.id::text and not coalesce(e.reversed, false) limit 1) j on true
       left join lateral (select jl.party_code, jl.party_name from scm.journal_entry_lines jl
                           where jl.journal_entry_id = j.id and jl.party_type = 'CUSTOMER' order by jl.line_no limit 1) l on true
       left join scm.debtors d on d.company_id = $1 and d.code = l.party_code
      where p.so_doc_no = $2 order by p.paid_at, p.created_at, p.id`, [companyId, docNo]);
  return rows.map((r) => ({
    id: r.id, paidOn: r.paid_on, amountSen: num(r.amount_sen), method: r.method, receiptNo: r.or_number, confirmed: r.confirmed === true,
    jeNo: r.je_no, partyCode: r.party_code, partyName: r.party_name, mergedInto: r.merged_into, bankMatched: r.bank_matched === true, monthClosed: r.month_closed === true,
  }));
}

/** A customer account, what it owed at go-live (its opening invoices less its opening credits) and the order using it. */
async function readCustomer(db: RenoDb, companyId: number, code: string, docNo: string): Promise<CustomerFact | null> {
  const [r]: Array<CustomerRow | undefined> = await db.q(
    `select d.code, d.name, d.control_account, d.is_active,
            coalesce((select sum(s.total_sen) from scm.sales_invoices s
                       where s.company_id = d.company_id and s.debtor_code = d.code and s.opening_balance and s.status::text not in ('DRAFT', 'CANCELLED', 'VOID')), 0)
              - coalesce((select sum(k.amount_sen) from scm.customer_credits k
                           where k.company_id = d.company_id and k.debtor_code = d.code and k.source_type = 'OPENING'), 0) as owed_sen,
            (select o.doc_no from scm.mfg_sales_orders o
              where o.company_id = d.company_id and o.debtor_code = d.code and o.doc_no <> $3 and o.status::text <> 'CANCELLED' order by o.doc_no limit 1) as used_by
       from scm.debtors d where d.company_id = $1 and d.code = $2`, [companyId, code, docNo]);
  return r ? { code: r.code, name: r.name, control: r.control_account, active: r.is_active !== false, usedBy: r.used_by, owedSen: num(r.owed_sen) } : null;
}

/** An advance account: where it sits, its balance before go-live, what moved on it since, and the contract using it. */
async function readAdvance(db: RenoDb, companyId: number, code: string, docNo: string, goLiveDay: string | null): Promise<AdvanceFact | null> {
  const [r]: Array<AdvanceRow | undefined> = await db.q(
    `select a.account_code as code, a.account_name as name, a.parent_code as parent, p.parent_code as grand_parent, a.is_active,
            exists (select 1 from scm.accounts k where k.company_id = a.company_id and k.parent_code = a.account_code) as has_children,
            (select c.so_doc_no from scm.reno_so_contracts c join scm.mfg_sales_orders o on o.doc_no = c.so_doc_no
              where c.company_id = a.company_id and c.advance_account_code = a.account_code and c.so_doc_no <> $3 and o.status::text <> 'CANCELLED' order by 1 limit 1) as used_by,
            g.balance_sen, g.moved_sen
       from scm.accounts a
       left join scm.accounts p on p.company_id = a.company_id and p.account_code = a.parent_code
       left join lateral (select coalesce(sum(l.credit_sen - l.debit_sen) filter (where l.entry_date < coalesce($4::date, 'infinity'::date)), 0) as balance_sen,
                                 coalesce(sum(l.credit_sen - l.debit_sen) filter (where l.entry_date >= coalesce($4::date, 'infinity'::date)), 0) as moved_sen
                            from scm.v_gl_entries l where l.company_id = a.company_id and l.account_code = a.account_code) g on true
      where a.company_id = $1 and a.account_code = $2`, [companyId, code, docNo, goLiveDay]);
  return r ? {
    code: r.code, name: r.name, parent: text(r.parent), grandParent: text(r.grand_parent), active: r.is_active !== false, hasChildren: r.has_children === true,
    usedBy: r.used_by, balanceSen: num(r.balance_sen), movedSinceSen: num(r.moved_sen),
  } : null;
}

/** The order and everything the checks need. `lock` takes the order FOR UPDATE, inside the transaction that turns it. */
export async function readTurnFacts(db: RenoDb, companyId: number, input: TurnInput, lock = false): Promise<TurnFacts> {
  const docNo = input.soDocNo;
  const [h]: Array<HeaderRow | undefined> = await db.q(
    `select o.so_kind, o.status::text as status, o.so_date::text as so_date, o.version, o.debtor_name, o.debtor_code, o.phone, o.email, o.building, o.unit_no,
            o.agent, o.branding, o.project_id, o.room_sections, p.name as project_name, p.customer_id::text as project_customer_id,
            (select d.name from scm.debtors d where d.company_id = o.company_id and d.code = o.debtor_code) as account_name,
            exists (select 1 from scm.mfg_so_audit_log a where a.company_id = o.company_id and a.so_doc_no = o.doc_no and a.action = $3) as turned
       from scm.mfg_sales_orders o left join public.projects p on p.id = o.project_id and p.company_id = o.company_id
      where o.company_id = $1 and o.doc_no = $2 ${lock ? 'for update of o' : ''}`, [companyId, docNo, TURNED_ACTION]);
  if (!h) throw refuse(404, 'so_not_found', `Sales order ${docNo} does not exist.`);
  const projectId = h.project_id === null ? null : Number(h.project_id);
  const brand = await contractBrand(db, null, projectId);
  const kind: AdvanceKind = (await contractOrderKind(db, projectId, brand?.id ?? null)) === 'INHOUSE_RENOVATION' ? 'INHOUSE_RENOVATION' : 'RENOVATION';
  const [map]: Array<{ control_account: string } | undefined> = await db.q('select control_account from scm.acc_debtor_control_map where company_id = $1 and order_kind = $2', [companyId, kind]);
  const [settings]: Array<{ ledger_start_date: string | null; documents_cutover_date: string | null } | undefined> = await db.q(
    'select ledger_start_date::text as ledger_start_date, documents_cutover_date::text as documents_cutover_date from scm.acc_company_settings where company_id = $1', [companyId]);
  const goLiveDay = goLiveOf(settings ?? null);
  const [received]: Array<{ received_sen: string | number } | undefined> = await db.q('select received_sen from scm.so_autocount_received where so_doc_no = $1', [docNo]);
  const invoices = await db.q<{ doc_no: string }>(
    `select invoice_number as doc_no from scm.sales_invoices where company_id = $1 and so_doc_no = $2 and status::text not in ('CANCELLED', 'VOID') order by 1`, [companyId, docNo]);
  const rooms: unknown = typeof h.room_sections === 'string' ? JSON.parse(h.room_sections) : h.room_sections;
  const code = text(input.customerCode);
  const advance = text(input.advanceAccountCode);
  const account = text(h.debtor_code);
  return {
    soDocNo: docNo, soKind: h.so_kind ?? 'STANDARD', status: h.status, soDate: h.so_date.slice(0, 10), version: Number(h.version),
    turned: h.turned === true && h.so_kind === 'RENOVATION',
    customerName: text(h.debtor_name) || 'Customer', phone: h.phone, email: h.email, building: text(h.building), unitNo: text(h.unit_no), agent: text(h.agent), branding: text(h.branding),
    projectId, projectName: text(h.project_name), projectCustomerId: h.project_customer_id,
    account: account ? { code: account, name: h.account_name } : null,
    brand, kind, control: map?.control_account ?? null, goLiveDay,
    roomSections: cleanRoomSections(rooms), lines: await readLines(db, companyId, docNo),
    instalments: (await readInstalments(db, { kind: 'so', id: docNo })).map(({ id: _id, ...i }) => i),
    recordedReceivedSen: received ? num(received.received_sen) : null,
    invoices: invoices.map((i) => i.doc_no), payments: await readPayments(db, companyId, docNo),
    customer: code ? await readCustomer(db, companyId, code, docNo) : null,
    advance: advance ? await readAdvance(db, companyId, advance, docNo, goLiveDay) : null,
  };
}

/** Accounts whose names carry the order's unit number and that no live order uses: AutoCount's own, when it had the job.
    One opened here since go-live for an order now cancelled is not AutoCount's: that job was never booked there. */
export async function suggestAccounts(
  db: RenoDb, companyId: number, f: Pick<TurnFacts, 'soDocNo' | 'building' | 'unitNo' | 'kind' | 'control' | 'goLiveDay'>,
): Promise<TurnPreview['suggestions']> {
  if (!f.unitNo) return { customers: [], advances: [] };
  const customers = f.control ? await db.q<{ code: string; name: string }>(
    `select d.code, d.name from scm.debtors d
      where d.company_id = $1 and d.control_account = $2 and d.is_active and position(upper($3) in upper(d.name)) > 0
        and not exists (select 1 from scm.mfg_sales_orders o where o.company_id = d.company_id and o.debtor_code = d.code and o.doc_no <> $4
                         and (o.status::text <> 'CANCELLED' or d.created_at >= $5::date))
      order by d.code`, [companyId, f.control, f.unitNo, f.soDocNo, f.goLiveDay]) : [];
  const advances = await db.q<{ code: string; name: string }>(
    `select a.account_code as code, a.account_name as name from scm.accounts a
      where a.company_id = $1 and a.account_code like $2 and a.is_active and position(upper($3) in upper(a.account_name)) > 0
        and not exists (select 1 from scm.accounts k where k.company_id = a.company_id and k.parent_code = a.account_code)
        and not exists (select 1 from scm.reno_so_contracts c join scm.mfg_sales_orders o on o.doc_no = c.so_doc_no
                         where c.company_id = a.company_id and c.advance_account_code = a.account_code and c.so_doc_no <> $4
                           and (o.status::text <> 'CANCELLED' or a.created_at >= $5::date))
      order by a.account_code`, [companyId, `${ADVANCE_PARENT[f.kind].code.slice(0, 3)}-%`, f.unitNo, f.soDocNo, f.goLiveDay]);
  const named = (rows: Array<{ code: string; name: string }>) => rows.filter((r) => namesUnit(r.name, f.unitNo) && namesBuilding(r.name, f.building)).map((r) => ({ code: r.code, name: r.name }));
  return { customers: named(customers), advances: named(advances) };
}

/* ── Turning it ─────────────────────────────────────────────────────────── */

export interface Turned { docNo: string; soDate: string; contractSen: number; customerCode: string; advanceAccountCode: string }

/** The whole change, inside the caller's transaction. The facts are read again with the order locked. `version` is the
    order finance checked; null takes it as it stands, for the save that has just confirmed it. */
export async function turnOrderIntoContract(db: RenoDb, actor: RenoActor, input: TurnInput, version: number | null): Promise<Turned> {
  const { companyId } = actor;
  const docNo = input.soDocNo;
  const f = await readTurnFacts(db, companyId, input, true);
  if (f.turned) throw refuse(409, 'already_turned', `${docNo} is already a renovation contract.`);
  if (version !== null && f.version !== version) throw refuse(409, 'stale_version', 'Someone else saved this order first. Check again to see their changes.', { version: f.version });
  const problems = turnProblems(f, input);
  if (problems.length) throw refuse(409, 'order_not_ready', `Nothing was changed: ${problems.join(' ')}`, { problems });

  const unitLabel = [f.building, f.unitNo].filter(Boolean).join(' ');
  /* The project's own customer, when it has one: the order's customer record is found by phone, and a placeholder number
     put several projects on one record. */
  const customerCode = text(input.customerCode) || await ensureDebtorSql(db, companyId, {
    name: f.customerName, phone: f.phone, email: f.email, customerId: f.projectCustomerId, orderKind: f.kind, perProject: true, unitLabel,
  });
  if (!customerCode) throw refuse(422, 'no_customer_control', `No customer control account is mapped for ${kindLabel(f.kind)} contracts. Finance maps it first.`);
  const advanceAccountCode = text(input.advanceAccountCode) || await openAdvanceAccountSql(db, companyId, {
    kind: f.kind, projectName: f.projectName || unitLabel || f.customerName,
  });
  const ac = autocountFigures(f, input);
  const seed = contractSeed(ac, f.soDate, f.goLiveDay);

  /* An ordinary order keeps its money under each goods group; a contract keeps it as one figure (recomputeSoHeader). */
  await db.q(
    `update scm.mfg_sales_orders set so_kind = 'RENOVATION', status = 'RENO_CONFIRMED', debtor_code = $3, branding = coalesce(nullif(btrim(branding), ''), $4),
        mattress_sofa_sen = 0, bedframe_sen = 0, accessories_sen = 0, service_sen = 0,
        mattress_sofa_cost_sen = 0, bedframe_cost_sen = 0, accessories_cost_sen = 0, service_cost_sen = 0
      where company_id = $1 and doc_no = $2`, [companyId, docNo, customerCode, f.brand?.name ?? null]);
  await db.q(`update scm.mfg_sales_order_items set item_group = 'RENOVATION', debtor_code = $3 where company_id = $1 and doc_no = $2`, [companyId, docNo, customerCode]);
  const contractSen = await recomputeSoHeader(db, docNo);
  await fillProjectBrand(db, f.projectId, f.brand?.name ?? null);
  await insertSections(db, { kind: 'so', id: docNo }, sectionsFromOrder(f.roomSections, f.lines), companyId);
  await db.q(
    `insert into scm.reno_so_contracts (so_doc_no, company_id, project_id, brand_id, print_format, attention, customer_name, building, unit_no, prepared_by, doc_date,
        original_contract_sen, created_by, advance_account_code, golive_contract_sen, billed_before_golive_sen, autocount_received_sen)
     values ($1, $2, $3, $4, 'AMOUNT', $5, $5, $6, $7, $8, $9::date, $10, $11, $12, $13, $14, $15)`,
    [docNo, companyId, f.projectId, f.brand?.id ?? null, f.customerName, f.building, f.unitNo, f.agent, f.soDate, contractSen, actor.name, advanceAccountCode,
      seed.goliveContractSen, seed.billedBeforeGoliveSen, seed.autocountReceivedSen]);
  /* The contract holds what AutoCount collected from now on; left on the order it would count twice. */
  await db.q('delete from scm.so_autocount_received where so_doc_no = $1', [docNo]);
  await db.q(
    `insert into scm.mfg_so_status_changes (doc_no, from_status, to_status, changed_by, notes, company_id) values ($1, $5, 'RENO_CONFIRMED', $2, $3, $4)`,
    [docNo, actor.staffId, 'Turned into a renovation contract', companyId, f.status]);
  await auditSo(db, {
    companyId, docNo, action: TURNED_ACTION, actorName: actor.name, status: 'RENO_CONFIRMED',
    note: `Turned into a renovation contract of ${fmtSen(contractSen)}${ac ? `; AutoCount had booked ${fmtSen(ac.bookedSen)} and collected ${fmtSen(ac.receivedSen)}` : ''}`,
    changes: [
      { field: 'customer_account', from: f.account?.code ?? null, to: customerCode },
      { field: 'advance_account', from: null, to: advanceAccountCode },
    ],
  });
  return { docNo, soDate: f.soDate, contractSen, customerCode, advanceAccountCode };
}
