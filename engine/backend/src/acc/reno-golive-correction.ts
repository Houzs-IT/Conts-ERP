// ----------------------------------------------------------------------------
// Conts only: a renovation contract AutoCount booked before go-live whose amount was seeded wrong (finance, 8 Dec 2026:
// the KL 48 amenities contracts were entered at 14,200 / 13,000 while AutoCount booked 11,000 / 10,000, and "paid before
// go-live" came out too high by the same difference).
//
// The amount the contract was seeded at (reno_so_contracts.golive_contract_sen) is set once (acc/reno-opening), and a
// VO after go-live posts its difference from it (acc/reno-ledger, RVO). So lowering the line alone would post a cut to
// the customer that AutoCount's opening balances never had, and paid before go-live (worked out from that seeded amount,
// acc/reno-paid-before-golive) would not move. This corrects the three together, in one transaction:
//   1. the seeded amount becomes AutoCount's contract, and what AutoCount collected becomes the paid figure (both
//      autocount_received_sen and billed_before_golive_sen, as the contracts finance seeded right already hold it);
//   2. the contract's one priced line takes AutoCount's contract, as a VO ("Corrected to AutoCount contract"), so the
//      order's history says why. The VO's difference from the new seeded amount is 0: it posts nothing.
//
// Refused once the ERP has posted on the contract (its RCON / RVO / RCAN journals, revenue allocated by an invoice or
// credit note), when a VO already changed it since go-live, or when it is not one priced line of qty 1: those are
// finance's to work out by hand. The customer still owes what it owed: only contract and paid move, by the same amount.
// ----------------------------------------------------------------------------

import type { RenoDb } from '../scm/lib/renovation-db';
import { CONTRACT_CANCELLED, CONTRACT_CHANGED, CONTRACT_SIGNED } from './reno-ledger';
import { fmtSen } from '../scm/shared/format';

export const GOLIVE_CORRECTION_TITLE = 'Corrected to AutoCount contract';

export interface GoLiveCorrectionInput { soDocNo: string; contractSen: number; receivedSen: number }

/** What the contract holds now, as the checks read it. */
export interface GoLiveCorrectionState {
  soDocNo: string;
  soKind: string | null;
  status: string | null;
  /** reno_so_contracts exists for the order. */
  hasContract: boolean;
  goLiveContractSen: number | null;
  billedBeforeGoLiveSen: number;
  autocountReceivedSen: number | null;
  /** Live lines (not cancelled, not RENO-CREDIT) with a price. */
  pricedLines: Array<{ id: string; itemCode: string | null; qty: number; unitPriceSen: number; totalSen: number }>;
  /** Every live line's total: the contract as it stands. */
  contractSen: number;
  /** The contract's own journals still counting (RCON / RVO / RCAN, not reversed). */
  liveJournals: number;
  /** Revenue allocated on it by the ERP's own documents (invoice, credit note, bill credit). */
  allocations: number;
}

export interface GoLiveCorrectionPreview {
  soDocNo: string;
  problems: string[];
  /** The line the VO changes; null when there is no single one. */
  line: { id: string; itemCode: string | null } | null;
  now: { contractSen: number; paidSen: number | null; goLiveContractSen: number | null; billedBeforeGoLiveSen: number };
  after: { contractSen: number; paidSen: number };
}

/** The problems that stop the correction (see the header). Pure: the facts come from readGoLiveCorrectionState. */
export function goLiveCorrectionProblems(s: GoLiveCorrectionState, input: GoLiveCorrectionInput): string[] {
  const p: string[] = [];
  const doc = s.soDocNo;
  if (!Number.isInteger(input.contractSen) || input.contractSen <= 0) p.push('The contract must be a whole number of sen, above 0.');
  if (!Number.isInteger(input.receivedSen) || input.receivedSen < 0) p.push('What AutoCount collected must be a whole number of sen, not negative.');
  else if (Number.isInteger(input.contractSen) && input.receivedSen > input.contractSen) p.push(`What AutoCount collected (${fmtSen(input.receivedSen)}) is more than the contract (${fmtSen(input.contractSen)}).`);
  if (s.soKind !== 'RENOVATION') { p.push(`${doc} is not a renovation contract.`); return p; }
  if (String(s.status ?? '').toUpperCase() === 'CANCELLED') p.push(`${doc} is cancelled.`);
  if (!s.hasContract || s.goLiveContractSen == null) { p.push(`${doc} was never seeded at go-live: seed it through Renovation contracts first.`); return p; }
  if (s.liveJournals > 0) p.push(`${doc} has already posted contract journals in the ERP: work it out by hand.`);
  if (s.allocations > 0) p.push(`An ERP invoice or credit note has already moved revenue on ${doc}: work it out by hand.`);
  if (s.contractSen !== s.goLiveContractSen) p.push(`${doc} stands at ${fmtSen(s.contractSen)}, not the ${fmtSen(s.goLiveContractSen)} it was seeded at: a VO already changed it.`);
  if (s.pricedLines.length !== 1) p.push(`${doc} has ${s.pricedLines.length} priced lines: only a contract with one priced line can be corrected here.`);
  else if (s.pricedLines[0].qty !== 1) p.push(`${doc}'s priced line has qty ${s.pricedLines[0].qty}: only qty 1 can be corrected here.`);
  if (Number.isInteger(input.contractSen) && input.contractSen === s.contractSen && input.receivedSen === s.autocountReceivedSen) p.push(`${doc} already holds these figures.`);
  return p;
}

const num = (v: unknown): number => Number(v ?? 0) || 0;

/** The facts the checks need, read through the renovation SQL connection. `lock` takes the contract row FOR UPDATE
    (inside the apply transaction). */
export async function readGoLiveCorrectionState(db: RenoDb, companyId: number, soDocNo: string, lock = false): Promise<GoLiveCorrectionState> {
  const [so]: Array<{ so_kind: string | null; status: string | null } | undefined> = await db.q(
    'select so_kind, status from scm.mfg_sales_orders where company_id = $1 and doc_no = $2', [companyId, soDocNo]);
  const [k]: Array<{ golive_contract_sen: string | number | null; billed_before_golive_sen: string | number | null; autocount_received_sen: string | number | null } | undefined> = await db.q(
    `select golive_contract_sen, billed_before_golive_sen, autocount_received_sen from scm.reno_so_contracts where so_doc_no = $1${lock ? ' for update' : ''}`, [soDocNo]);
  const lines = await db.q<{ id: string; item_code: string | null; qty: string | number | null; unit_price_sen: string | number | null; total_sen: string | number | null }>(
    `select id, item_code, qty, unit_price_sen, total_sen from scm.mfg_sales_order_items
      where company_id = $1 and doc_no = $2 and coalesce(cancelled, false) = false and coalesce(item_code, '') <> 'RENO-CREDIT'`, [companyId, soDocNo]);
  const rvo = `${soDocNo.replace(/[\\%_]/g, (m) => `\\${m}`)}-%`;
  const [je]: Array<{ n: string | number } | undefined> = await db.q(
    `select count(*) as n from scm.journal_entries
      where company_id = $1 and coalesce(reversed, false) = false
        and ((source_type in ($3, $4) and source_doc_no = $2) or (source_type = $5 and source_doc_no like $6))`,
    [companyId, soDocNo, CONTRACT_SIGNED, CONTRACT_CANCELLED, CONTRACT_CHANGED, rvo]);
  const [al]: Array<{ n: string | number } | undefined> = await db.q(
    `select count(*) as n from scm.reno_revenue_allocations where company_id = $1 and so_doc_no = $2 and source_type in ('SI', 'CN', 'BILL_CN')`, [companyId, soDocNo]);
  return {
    soDocNo,
    soKind: so?.so_kind ?? null,
    status: so?.status ?? null,
    hasContract: !!k,
    goLiveContractSen: k?.golive_contract_sen == null ? null : num(k.golive_contract_sen),
    billedBeforeGoLiveSen: num(k?.billed_before_golive_sen),
    autocountReceivedSen: k?.autocount_received_sen == null ? null : num(k.autocount_received_sen),
    pricedLines: lines.filter((l) => num(l.total_sen) !== 0).map((l) => ({
      id: String(l.id), itemCode: l.item_code, qty: num(l.qty), unitPriceSen: num(l.unit_price_sen), totalSen: num(l.total_sen),
    })),
    contractSen: lines.reduce((s, l) => s + num(l.total_sen), 0),
    liveJournals: num(je?.n),
    allocations: num(al?.n),
  };
}

/** The preview finance sees: what changes, and what stops it. `paidNowSen` is the paid figure the order shows today. */
export function goLiveCorrectionPreview(s: GoLiveCorrectionState, input: GoLiveCorrectionInput, paidNowSen: number | null): GoLiveCorrectionPreview {
  const line = s.pricedLines.length === 1 ? { id: s.pricedLines[0].id, itemCode: s.pricedLines[0].itemCode } : null;
  return {
    soDocNo: s.soDocNo,
    problems: goLiveCorrectionProblems(s, input),
    line,
    now: { contractSen: s.contractSen, paidSen: paidNowSen, goLiveContractSen: s.goLiveContractSen, billedBeforeGoLiveSen: s.billedBeforeGoLiveSen },
    after: { contractSen: input.contractSen, paidSen: input.receivedSen },
  };
}

/** Step 1 of the header, inside the apply transaction (the VO follows in the same one). */
export async function seedGoLiveCorrection(db: RenoDb, input: GoLiveCorrectionInput): Promise<void> {
  await db.q(
    `update scm.reno_so_contracts set golive_contract_sen = $2, billed_before_golive_sen = $3, autocount_received_sen = $3, updated_at = now()
      where so_doc_no = $1`,
    [input.soDocNo, input.contractSen, input.receivedSen]);
}
