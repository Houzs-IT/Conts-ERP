// ----------------------------------------------------------------------------
// Conts only: a renovation contract AutoCount booked before go-live and entered again in the ERP after it (chew,
// 3 Dec 2026: "先做一张").
//
// Six ASTRUM contracts signed in July and August were opened again as sales orders on 27 Nov - 1 Dec, from Jin Ni's
// quotations. Their order date is the day they were entered, so the ledger signed each as a new contract (RCON) while
// AutoCount's opening balances already carry it: the project's advance on its own 48x account (481-A023 ASTRUM R-54-16)
// and the customer under AutoCount's code (301-M138). Each was in the books twice. This hands one back to AutoCount's
// figures, and the order stays as it is (chew: "对我来说他们补录的是SO"):
//   1. its contract journals (RCON, RVO) are reversed, each contra on the original's own day, so each month reads right;
//   2. the contract takes AutoCount's advance account, the contract as it stands as its go-live baseline (acc/reno-ledger
//      then reads it as seeded at go-live: it never signs it again, and a later VO posts only its difference, RVO), and
//      what AutoCount invoiced on it before go-live (the invoices from now on carry on after it);
//   3. AutoCount's customer code is merged into the order's (acc/debtor-merge): its opening invoice and ledger move to
//      the order's customer, and the AutoCount code is switched off. The order keeps its customer code, name and date.
//
// Refused when an ERP invoice or credit note has already moved revenue on the contract: that one is finance's to work
// out. A dry run says what would happen and changes nothing. Every step can run again: a reversed journal is skipped,
// the contract fields are set to the same values, and a merged code has nothing left to move.
// ----------------------------------------------------------------------------

import { reverseJournal } from './engine';
import { CONTRACT_CHANGED, CONTRACT_SIGNED, contractPostedSen } from './reno-ledger';
import { ADVANCE_PARENT } from './reno-advance-account';
import { mergeDebtors, type DebtorMerge } from './debtor-merge';
import { todayMyt } from '../scm/lib/my-time';
import { fmtSen } from '../scm/shared/format';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in acc/ */
type Sb = any;

const ADVANCE_PARENTS = Object.values(ADVANCE_PARENT).map((p) => p.code);
/** The renovation customers' controls (301, 302 and 303), as acc/reno-opening checks them. */
const CUSTOMER_CONTROLS = ['301', '302', '303'];
/** Revenue moved by the ERP's own documents: an invoice, a credit note, a bill's credit (acc/reno-ledger allocations). */
const ERP_REVENUE = ['SI', 'CN', 'BILL_CN'];

export type AutocountContractInput = { soDocNo: string; autocountDebtorCode: string; advanceAccountCode: string; billedBeforeGoLiveSen: number };
/** One of the contract's own journals still counting in the books, with what it put on the advance account. */
export type ContractJournal = { jeId: string; jeNo: string; sourceType: string; sourceDocNo: string; entryDate: string; advanceSen: number };
export type AutocountContractPreview = {
  soDocNo: string;
  customer: { code: string; name: string | null };
  /** The contract as it stands (its live lines). */
  contractSen: number;
  current: { advanceAccountCode: string | null; goLiveContractSen: number | null; billedBeforeGoLiveSen: number };
  /** The journals reversed, each on its own day. */
  reverse: ContractJournal[];
  /** AutoCount's code into the order's; null when they are the same code. */
  merge: DebtorMerge | null;
  problems: string[];
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const msg = (e: unknown): string => (e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e));

/** The contract's own journals (RCON = the SO, RVO = the SO + "-n") that still count: not reversed. */
async function liveContractJournals(sb: Sb, companyId: number, soDocNo: string): Promise<Array<{ id: string; je_no: string; source_type: string; source_doc_no: string; entry_date: string }>> {
  const { data, error } = await sb.from('journal_entries').select('id, je_no, source_type, source_doc_no, entry_date, reversed')
    .eq('company_id', companyId).in('source_type', [CONTRACT_SIGNED, CONTRACT_CHANGED]).like('source_doc_no', `${soDocNo}%`);
  if (error) throw new Error(`The contract's journals could not be read: ${msg(error)}`);
  const rvo = new RegExp(`^${esc(soDocNo)}-(\\d+)$`);
  return ((data ?? []) as Array<{ id: string; je_no: string; source_type: string; source_doc_no: string; entry_date: string; reversed: boolean | null }>)
    .filter((j) => !j.reversed && (j.source_type === CONTRACT_SIGNED ? j.source_doc_no === soDocNo : rvo.test(j.source_doc_no)))
    .sort((a, b) => String(a.entry_date).localeCompare(String(b.entry_date)) || String(a.je_no).localeCompare(String(b.je_no)));
}

export async function previewAutocountContract(sb: Sb, companyId: number, input: AutocountContractInput): Promise<{ ok: true; preview: AutocountContractPreview } | { ok: false; error: string }> {
  const soDocNo = input.soDocNo.trim();
  const acCode = input.autocountDebtorCode.trim();
  const advance = input.advanceAccountCode.trim();
  try {
    const problems: string[] = [];
    const { data: so, error: soErr } = await sb.from('mfg_sales_orders').select('doc_no, so_kind, status, debtor_code, debtor_name')
      .eq('company_id', companyId).eq('doc_no', soDocNo).maybeSingle();
    if (soErr) throw new Error(msg(soErr));
    const { data: contract, error: cErr } = await sb.from('reno_so_contracts').select('so_doc_no, advance_account_code, golive_contract_sen, billed_before_golive_sen')
      .eq('so_doc_no', soDocNo).maybeSingle();
    if (cErr) throw new Error(msg(cErr));
    if (!so || so.so_kind !== 'RENOVATION' || !contract) {
      return { ok: true, preview: { soDocNo, customer: { code: '', name: null }, contractSen: 0, current: { advanceAccountCode: null, goLiveContractSen: null, billedBeforeGoLiveSen: 0 }, reverse: [], merge: null,
        problems: [`${soDocNo || 'The SO'} is not a renovation contract of this company.`] } };
    }
    if (['CANCELLED', 'RENO_CANCELLED'].includes(String(so.status))) problems.push(`${soDocNo} is cancelled.`);
    const contractSen = await contractPostedSen(sb, soDocNo, companyId);
    const current = {
      advanceAccountCode: String(contract.advance_account_code ?? '').trim() || null,
      goLiveContractSen: contract.golive_contract_sen == null ? null : Number(contract.golive_contract_sen),
      billedBeforeGoLiveSen: Number(contract.billed_before_golive_sen ?? 0),
    };

    const journals = await liveContractJournals(sb, companyId, soDocNo);
    const reverse: ContractJournal[] = [];
    if (journals.length) {
      const { data: lines, error: lErr } = await sb.from('journal_entry_lines').select('journal_entry_id, account_code, debit_sen, credit_sen')
        .in('journal_entry_id', journals.map((j) => j.id));
      if (lErr) throw new Error(`The contract's journal lines could not be read: ${msg(lErr)}`);
      for (const j of journals) {
        const advanceSen = ((lines ?? []) as Array<{ journal_entry_id: string; account_code: string; debit_sen: number | null; credit_sen: number | null }>)
          .filter((l) => String(l.journal_entry_id) === String(j.id) && l.account_code === current.advanceAccountCode)
          .reduce((s, l) => s + Number(l.credit_sen ?? 0) - Number(l.debit_sen ?? 0), 0);
        reverse.push({ jeId: String(j.id), jeNo: String(j.je_no), sourceType: j.source_type, sourceDocNo: j.source_doc_no, entryDate: String(j.entry_date).slice(0, 10), advanceSen });
      }
    }
    const handedBack = journals.length === 0 && current.goLiveContractSen != null && current.advanceAccountCode === advance;
    if (journals.length === 0 && !handedBack) {
      problems.push(`${soDocNo} was never signed in the ledger: a contract signed before go-live is seeded through Renovation contracts at go-live.`);
    }

    const { data: allocs, error: aErr } = await sb.from('reno_revenue_allocations').select('source_type, source_doc_no').eq('so_doc_no', soDocNo);
    if (aErr) throw new Error(`The contract's revenue could not be read: ${msg(aErr)}`);
    const erpDocs = [...new Set(((allocs ?? []) as Array<{ source_type: string; source_doc_no: string }>).filter((a) => ERP_REVENUE.includes(a.source_type)).map((a) => a.source_doc_no))];
    if (erpDocs.length) problems.push(`The ERP has already moved revenue on ${soDocNo} (${erpDocs.join(', ')}): undo those first, or leave this one to finance.`);

    if (!advance) problems.push("No advance account: give AutoCount's account for this project.");
    else {
      const { data: acc, error: accErr } = await sb.from('accounts').select('account_code, parent_code, is_active').eq('company_id', companyId).eq('account_code', advance).maybeSingle();
      if (accErr) throw new Error(msg(accErr));
      const parent = String(acc?.parent_code ?? '');
      let grand = '';
      if (parent && !ADVANCE_PARENTS.includes(parent)) {
        const { data: p, error: pErr } = await sb.from('accounts').select('parent_code').eq('company_id', companyId).eq('account_code', parent).maybeSingle();
        if (pErr) throw new Error(msg(pErr));
        grand = String(p?.parent_code ?? '');
      }
      const { data: kids, error: kErr } = await sb.from('accounts').select('account_code').eq('company_id', companyId).eq('parent_code', advance).limit(1);
      if (kErr) throw new Error(msg(kErr));
      if (!acc) problems.push(`${advance} is not in the chart of accounts.`);
      else if (!ADVANCE_PARENTS.includes(parent) && !ADVANCE_PARENTS.includes(grand)) problems.push(`${advance} is not a sub-account of ${ADVANCE_PARENTS.join(' or ')}.`);
      else if (acc.is_active === false) problems.push(`${advance} is deactivated in the chart.`);
      else if ((kids ?? []).length > 0) problems.push(`${advance} has sub-accounts of its own: give the project's own account.`);
      else if (advance === current.advanceAccountCode && journals.length > 0) problems.push(`${advance} is the account the ERP signed it on: give AutoCount's own account for this project.`);
    }

    const soDebtor = String(so.debtor_code ?? '').trim();
    let merge: DebtorMerge | null = null;
    if (!acCode) problems.push("No AutoCount customer code: give the code AutoCount keeps this customer under.");
    else {
      const { data: d, error: dErr } = await sb.from('debtors').select('code, control_account').eq('company_id', companyId).eq('code', acCode).maybeSingle();
      if (dErr) throw new Error(msg(dErr));
      if (!d) problems.push(`${acCode} is not a customer of this company (Debtors).`);
      else if (!CUSTOMER_CONTROLS.includes(String(d.control_account ?? '').slice(0, 3))) {
        problems.push(`Customer ${acCode} is under ${d.control_account || 'no control account'}, not 301, 302 or 303 (renovation customers).`);
      } else if (acCode !== soDebtor) {
        if (!soDebtor) problems.push(`${soDocNo} has no customer account.`);
        else {
          const m = await mergeDebtors(sb, companyId, acCode, soDebtor, todayMyt(), true);
          if (!m.ok) problems.push(m.error);
          else merge = m.merge;
        }
      }
    }

    if (!Number.isInteger(input.billedBeforeGoLiveSen) || input.billedBeforeGoLiveSen < 0) {
      problems.push('What AutoCount invoiced before go-live must be a plain RM figure, zero or more.');
    } else if (input.billedBeforeGoLiveSen > contractSen) {
      problems.push(`What AutoCount invoiced before go-live (${fmtSen(input.billedBeforeGoLiveSen)}) is more than the contract (${fmtSen(contractSen)}).`);
    }

    return { ok: true, preview: { soDocNo, customer: { code: soDebtor, name: so.debtor_name ?? null }, contractSen, current, reverse, merge, problems } };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

export type AutocountContractResult =
  | { ok: true; reversed: Array<{ jeNo: string; contraJeNo: string | null }>; merge: DebtorMerge | null }
  | { ok: false; status: 'problems'; preview: AutocountContractPreview }
  | { ok: false; status: 'failed'; error: string };

/** Reverses the contract's journals, seeds it with AutoCount's figures and merges AutoCount's customer code into the
    order's (see the header). Stops at the first step that fails, saying what was done before it; running it again
    carries on from there. */
export async function applyAutocountContract(sb: Sb, companyId: number, input: AutocountContractInput): Promise<AutocountContractResult> {
  const p = await previewAutocountContract(sb, companyId, input);
  if (!p.ok) return { ok: false, status: 'failed', error: p.error };
  if (p.preview.problems.length) return { ok: false, status: 'problems', preview: p.preview };
  const { soDocNo, contractSen, reverse, merge } = p.preview;

  const reversed: Array<{ jeNo: string; contraJeNo: string | null }> = [];
  for (const j of reverse) {
    const r = await reverseJournal(sb, {
      sourceType: j.sourceType, jeId: j.jeId, companyId, entryDate: j.entryDate,
      narration: (o) => `Reversal of ${o.je_no}: AutoCount booked ${soDocNo} before go-live`,
    });
    if (!r.ok) {
      const done = reversed.map((x) => x.jeNo).join(', ');
      return { ok: false, status: 'failed', error: `${j.jeNo} could not be reversed (${r.status}${'reason' in r && r.reason ? `: ${r.reason}` : ''}).${done ? ` Reversed before it: ${done}.` : ''} Run it again to carry on.` };
    }
    reversed.push({ jeNo: j.jeNo, contraJeNo: 'jeNo' in r && r.jeNo && r.jeNo !== j.jeNo ? r.jeNo : null });
  }

  const { error: upErr } = await sb.from('reno_so_contracts').update({
    advance_account_code: input.advanceAccountCode.trim(), golive_contract_sen: contractSen, billed_before_golive_sen: input.billedBeforeGoLiveSen,
  }).eq('so_doc_no', soDocNo);
  if (upErr) return { ok: false, status: 'failed', error: `The journals are reversed, but the contract could not take AutoCount's figures: ${msg(upErr)}. Run it again to carry on.` };

  let merged: DebtorMerge | null = null;
  if (merge) {
    const m = await mergeDebtors(sb, companyId, merge.from, merge.to, todayMyt(), false);
    if (!m.ok) return { ok: false, status: 'failed', error: `The contract is handed back to AutoCount's figures, but ${merge.from} could not be merged into ${merge.to}: ${m.error}. Run it again to carry on.` };
    merged = m.merge;
  }
  return { ok: true, reversed, merge: merged };
}
