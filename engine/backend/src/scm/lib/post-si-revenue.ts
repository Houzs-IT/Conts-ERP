// ----------------------------------------------------------------------------
// post-si-revenue — idempotent Sales Invoice → General Ledger posting.
//
// Confirming / creating a Sales Invoice records revenue: Dr AR / Cr Sales for
// the invoice total, booked through acc/engine (THE one posting gate — see
// backend/src/acc/rules.ts for the whole rules table). This file owns the SI
// specifics only: fetching the invoice, the migrated-source guard, and mapping
// the engine's answers onto this module's historical result contract.
//
// IDEMPOTENT: keyed on (source_type='SI', source_doc_no=invoice_number) — the
// engine's guard fails closed on a read blip and the database repeats the rule
// with the acc_je_one_active_source unique index. This is the single source of
// truth shared by:
//   • POST /accounting/post/si/:invoiceNumber  (manual / explicit re-post)
//   • POST /sales-invoices                     (auto-post on create/confirm)
// ----------------------------------------------------------------------------

import { todayMyt } from './my-time';
import { postJournal, reverseJournal } from '../../acc/engine';
import { resolveRoles, siLines, DEFAULT_ROLE_CODES, type Department } from '../../acc/rules';
import { resolveDebtorRoles } from '../../conts/parties';
import { CLEANING_GROUP, cleaningTeam, loadSubDepartments, salesDepartment } from '../../conts/sub-departments';
import { splitByItemGroup, type GroupAmount } from '../../acc/item-group-split';
import { customerPartyCode } from '../../acc/payments';
import { applyDepositInvoicesBestEffort } from '../../acc/deposit-invoices';
import { isBeforeLedgerStart, loadLedgerSettings } from '../../acc/ledger-settings';
import { postRenovationInvoice, reclearIfCancelled, releaseInvoiceAllocations } from '../../acc/reno-ledger';
import { cancelAfterReversal, prepareAfterPosting } from '../../acc/einvoice-outbox';

export type PostSiResult =
  | { ok: true; status: 'posted'; jeNo: string; jeId: string; totalSen: number }
  | { ok: true; status: 'already_posted'; jeNo: string; jeId: string }
  /* Deliberately not posted, and that is a SUCCESS — see the migrated guard in
     postSiRevenue. `ok: true` so no caller records a failure for a thing that
     was never meant to post. */
  | { ok: true; status: 'migrated_source' }
  /* An opening balance (Conts, migration 0136): its money is in the OPENING journal already. */
  | { ok: true; status: 'opening_document' }
  /* Dated before the ledger start (Conts): already in the opening balances. */
  | { ok: true; status: 'before_ledger_start'; ledgerStartDate: string }
  /* The lines could not be classified (docs/bugs/0829): a line with no
     product group, or a group with no sales account bound for this company.
     The invoice stays unposted, by name; bind the group (Accounting → Item
     Groups) or fix the line, and the next create/confirm/resync posts it. */
  | { ok: false; status: 'invoice_not_found' | 'zero_total' | 'no_lines' | 'line_ungrouped' | 'group_unbound' | 'je_insert_failed' | 'lines_insert_failed' | 'post_failed' | 'customer_no_account'; reason?: string };

/** The department and sub-department each group's income belongs to. Conts (owner, 19 Dec 2026): cleaning billed to an
    outside client is Rental's Cleaning team's. The entry named neither, so it read as the renovation side's and showed on
    that P&L. With no Cleaning team it reads as Rental (general); every other group names none, as before. */
async function inTheirTeam(sb: Parameters<typeof loadSubDepartments>[0], companyId: number | null, groups: GroupAmount[]): Promise<
  { ok: true; groups: Array<GroupAmount & { department: Department | null; subDepartmentId: string | null }> } | { ok: false; reason: string }
> {
  let cleaning: string | null = null;
  if (companyId != null && groups.some((g) => g.groupCode === CLEANING_GROUP)) {
    const teams = await loadSubDepartments(sb, companyId);
    if (!teams.ok) return { ok: false, reason: `sub-departments: ${teams.error}` };
    cleaning = cleaningTeam(teams.list)?.id ?? null;
  }
  return { ok: true, groups: groups.map((g) => ({ ...g, department: salesDepartment(g.groupCode), subDepartmentId: g.groupCode === CLEANING_GROUP ? cleaning : null })) };
}

/**
 * Post (or no-op if already posted) the GL entry for a Sales Invoice.
 * Returns a structured result; never throws on the expected failure paths.
 */
export async function postSiRevenue(sb: any, invoiceNumber: string): Promise<PostSiResult> {
  const { data: si, error } = await sb
    .from('sales_invoices')
    .select('id, invoice_number, invoice_date, debtor_code, debtor_name, total_sen, company_id, migrated_no_stock, opening_balance, so_doc_no')
    .eq('invoice_number', invoiceNumber)
    .single();
  if (error || !si) return { ok: false, status: 'invoice_not_found' };

  /* MIGRATED PAPERWORK BOOKS NO REVENUE (migration 0280). This invoice mirrors
     one AutoCount already raised, and AutoCount already booked the revenue and
     the receivable. Posting Dr AR / Cr Sales here would count the same sale in
     two books — and because the SI auto-posts on create/confirm, the leak would
     be immediate and silent. Guarding here rather than at the call sites means
     every path is covered by construction. */
  if ((si as { migrated_no_stock?: boolean | null }).migrated_no_stock === true) {
    return { ok: true, status: 'migrated_source' };
  }
  /* OPENING BALANCES POST NOTHING THEMSELVES (Conts, migration 0136). What a customer still owed on the day before
     the books start is in the OPENING journal's Dr AR already; the invoice is here so the debtor ageing shows it and a
     payment can settle it (that payment posts as usual). */
  if ((si as { opening_balance?: boolean | null }).opening_balance === true) {
    return { ok: true, status: 'opening_document' };
  }
  // Multi-company (mig 0061): the JE + lines belong to the SI's company.
  const companyId = (si as { company_id?: number | null }).company_id ?? null;

  /* Checked here, ahead of the lines, so a pre-start invoice whose group is
     unbound is a quiet skip and not a logged failure. postJournal checks again. */
  const ls = await loadLedgerSettings(sb, companyId);
  if (!ls.ok) return { ok: false, status: 'post_failed', reason: 'The ledger settings could not be read.' };
  if (isBeforeLedgerStart(si.invoice_date, ls.settings)) {
    return { ok: true, status: 'before_ledger_start', ledgerStartDate: ls.settings.ledgerStartDate as string };
  }

  const totalSen = Number(si.total_sen);
  if (totalSen <= 0) return { ok: false, status: 'zero_total' };

  /* A RENOVATION CONTRACT'S INVOICE moves the contract's advance to revenue by the waterfall (acc/reno-ledger,
     plan 2026-10-30-renovation-revenue-ledger.md Task 5) instead of the item-group split: Dr the project's advance
     sub-account / Cr the sub-category revenue accounts. The receivable was posted whole at signing. */
  const siSo = (si as { so_doc_no?: string | null }).so_doc_no ?? null;
  if (siSo && companyId != null) {
    const { data: order, error: oErr } = await sb.from('mfg_sales_orders').select('so_kind').eq('company_id', companyId).eq('doc_no', siSo).maybeSingle();
    if (oErr) return { ok: false, status: 'post_failed', reason: `order: ${oErr.message}` };
    if ((order as { so_kind?: string } | null)?.so_kind === 'RENOVATION') {
      const r = await postRenovationInvoice(sb, {
        companyId, soDocNo: siSo, invoiceNumber: si.invoice_number, invoiceDate: si.invoice_date, totalSen, debtorName: si.debtor_name ?? null,
      });
      /* Its e-invoice record waits in the outbox (acc/einvoice-outbox); never blocks the posting. */
      if (r.ok) await prepareAfterPosting(sb, companyId, 'INVOICE', (si as { id: string }).id);
      if (r.ok) return r.status === 'posted' ? { ok: true, status: 'posted', jeNo: r.jeNo, jeId: r.jeId, totalSen } : { ok: true, status: 'already_posted', jeNo: r.jeNo, jeId: r.jeId };
      if (r.status === 'group_unbound' || r.status === 'line_ungrouped') return { ok: false, status: r.status, reason: r.reason };
      if (r.status === 'no_customer_account') return { ok: false, status: 'customer_no_account', reason: r.reason };
      return { ok: false, status: 'post_failed', reason: `${r.status}: ${r.reason}` };
    }
  }

  /* WHICH SALES ACCOUNT each ringgit belongs to (docs/bugs/0829, the mirror
     of the purchase side): the invoice's lines carry their product group, the
     registry carries the group's sales account, and the entry credits one
     line per group. A line with no group, or a group with no binding,
     REFUSES by name — the invoice is not booked on a guess. */
  const { data: itemsRaw, error: itemsErr } = await sb
    .from('sales_invoice_items')
    .select('item_group, line_total_sen')
    .eq('sales_invoice_id', (si as { id: string }).id);
  if (itemsErr) return { ok: false, status: 'post_failed', reason: `SI lines: ${itemsErr.message}` };
  const split = await splitByItemGroup(sb, {
    companyId,
    docNo: si.invoice_number,
    items: (itemsRaw ?? []) as Array<{ item_group: string | null; line_total_sen: number | null }>,
    account: 'sales_account',
    myrSen: (sen) => sen,
    totalSen,
  });
  if (!split.ok) return { ok: false, status: split.status, reason: split.reason };
  const credits = await inTheirTeam(sb, companyId, split.groups);
  if (!credits.ok) return { ok: false, status: 'post_failed', reason: credits.reason };

  /* THE CUSTOMER'S CODE on the AR leg (docs/bugs/0830): the debtor code when
     the business keeps one (HOUZS), else the order's customer_id (2990 keeps
     no debtor codes) — the rule the payment, the deposit invoice and the
     credit note already follow, so the customer's sub-ledger nets across all
     four documents instead of the invoice sitting under no party. */
  let partyCode: string | null = customerPartyCode(si.debtor_code, null);
  const soDocNo = (si as { so_doc_no?: string | null }).so_doc_no ?? null;
  if (!partyCode && soDocNo) {
    const { data: so, error: soErr } = await sb.from('mfg_sales_orders')
      .select('customer_id, debtor_code').eq('doc_no', soDocNo).maybeSingle();
    if (soErr) return { ok: false, status: 'post_failed', reason: `order: ${soErr.message}` };
    const order = so as { customer_id?: string | null; debtor_code?: string | null } | null;
    partyCode = customerPartyCode(order?.debtor_code, order?.customer_id);
  }

  /* Conts: the customer's own control (scm.debtors). A customer with none stays unposted, by name, until finance sets
     it (chew, 29 Oct 2026); the next create/confirm/resync posts it. */
  const dr = await resolveDebtorRoles(sb, companyId, partyCode);
  if (!dr.ok) return { ok: false, status: dr.noAccount ? 'customer_no_account' : 'post_failed', reason: dr.error };
  const roles = dr.roles;
  const r = await postJournal(sb, {
    companyId,
    entryDate: si.invoice_date,
    sourceType: 'SI',
    sourceDocNo: si.invoice_number,
    narration: `Sales invoice ${si.invoice_number} — ${si.debtor_name}`,
    lines: siLines(roles, { invoice_number: si.invoice_number, debtor_code: partyCode, debtor_name: si.debtor_name }, credits.groups),
  });

  if (r.ok) {
    /* THE DEPOSIT INVOICES CLOSE HERE (docs/bugs/0831): the revenue posting
       is the one gate every issued invoice passes (create, from-DO, confirm,
       resync, the backfill), so the credit note per deposit invoice is
       raised from it — once, idempotent, never blocking the posting. */
    await applyDepositInvoicesBestEffort(sb, {
      companyId, siId: (si as { id: string }).id, siNumber: si.invoice_number, soDocNo, invoiceDate: si.invoice_date, actor: null,
    });
    if (r.status === 'already_posted') return { ok: true, status: 'already_posted', jeNo: r.jeNo, jeId: r.jeId };
    return { ok: true, status: 'posted', jeNo: r.jeNo, jeId: r.jeId, totalSen };
  }
  /* The engine's idempotency guard failed to ANSWER — the SI stays unposted and
     the next call (create/confirm/resync are all idempotent) posts it once.
     Logged the way the in-file guard used to log, because silence here is how a
     revenue posting quietly never happens. */
  if (r.status === 'idempotency_read_failed') {
    /* eslint-disable-next-line no-console */
    console.error('[si-revenue] idempotency read failed — SI NOT posted:', invoiceNumber, r.reason);
    return { ok: false, status: 'post_failed', reason: r.reason };
  }
  if (r.status === 'je_insert_failed' || r.status === 'lines_insert_failed' || r.status === 'post_failed') {
    return { ok: false, status: r.status, reason: r.reason };
  }
  // Shape/chart refusals (unbalanced, bad account, …) cannot happen for the
  // rule's lines unless the chart itself is wrong (an inactive sales account
  // bound to a group) — surface them loudly under the historical catch-all
  // status.
  return { ok: false, status: 'post_failed', reason: `${r.status}: ${r.reason ?? ''}` };
}

/* 'reversal_read_failed' is the honest third state this type was missing: a read
   that did not answer is neither "reversed" nor "nothing to reverse". */
export type ReverseSiResult =
  | { ok: true; status: 'reversed'; jeNo: string; jeId: string }
  | { ok: true; status: 'already_reversed' | 'nothing_to_reverse' | 'before_ledger_start' }
  | { ok: false; status: 'reversal_insert_failed' | 'reversal_lines_failed' | 'reversal_read_failed'; reason?: string };

/**
 * Reverse (void) the revenue JE for a Sales Invoice when it is CANCELLED.
 *
 * A faithful contra through the engine: same accounts + parties, debit/credit
 * swapped, original flagged `reversed` + `reversed_by_je`. The balance views
 * (migration 0052) only count `posted = TRUE AND reversed = FALSE`, so the
 * pair nets to zero. Idempotent: keyed on the original's `reversed` flag AND
 * on the existence of a contra tied to it by `reversed_by_je`.
 */
export async function reverseSiRevenue(sb: any, invoiceNumber: string): Promise<ReverseSiResult> {
  /* The invoice's own date decides whether it belongs to the opening balances.
     A read that does not answer reverses nothing; an invoice that is gone
     reverses as before. */
  const { data: si, error: siErr } = await sb.from('sales_invoices')
    .select('invoice_date, company_id').eq('invoice_number', invoiceNumber).maybeSingle();
  if (siErr) return { ok: false, status: 'reversal_read_failed', reason: `si: ${siErr.message}` };
  const inv = si as { invoice_date?: string | null; company_id?: number | null } | null;
  /* Checked here rather than through reverseJournal's sourceDate: that reads
     the start of input.companyId, and passing the company would also scope the
     lookup, missing older SI entries written without one. */
  if (inv?.invoice_date) {
    const ls = await loadLedgerSettings(sb, inv.company_id ?? null);
    if (!ls.ok) return { ok: false, status: 'reversal_read_failed', reason: 'The ledger settings could not be read.' };
    if (isBeforeLedgerStart(inv.invoice_date, ls.settings)) return { ok: true, status: 'before_ledger_start' };
  }
  const rev = await reverseJournal(sb, {
    sourceType: 'SI',
    sourceDocNo: invoiceNumber,
    narration: (orig) => `Reversal of ${orig.je_no} — Sales invoice ${invoiceNumber} cancelled`,
    entryDate: todayMyt(),
    fallbackLines: (totalSen) => [
      { accountCode: DEFAULT_ROLE_CODES.SALES, debitSen: totalSen, creditSen: 0, notes: `Reverse revenue ${invoiceNumber}` },
      { accountCode: DEFAULT_ROLE_CODES.AR, debitSen: 0, creditSen: totalSen, notes: `Reverse AR ${invoiceNumber}` },
    ],
  });
  /* A renovation invoice gives its tiers back with its journal, so the next invoice re-fills them, and a cancelled
     contract is cleared again (no rows for any other invoice). */
  if (rev.ok && rev.status !== 'before_ledger_start') {
    const rel = await releaseInvoiceAllocations(sb, invoiceNumber, inv?.company_id ?? null);
    if (!rel.ok) return { ok: false, status: 'reversal_read_failed', reason: `${invoiceNumber} reversed, but its renovation revenue allocation was not cleared: ${rel.reason}` };
    if (rel.soDocNo && inv?.company_id != null) await reclearIfCancelled(sb, inv.company_id, rel.soDocNo);
    if (rel.soDocNo && inv?.company_id != null) await cancelAfterReversal(sb, inv.company_id, 'INVOICE', invoiceNumber);
  }
  return rev;
}

export type ResyncSiResult =
  | { ok: true; status: 'unchanged' | 'not_posted' | 'resynced' | 'reversed_to_zero' | 'posted' | 'before_ledger_start' }
  | { ok: false; status: string; reason?: string };

/**
 * Re-align a Sales Invoice's revenue JE with its CURRENT total after a line was
 * edited / added / deleted post-issue. Wei Siang 2026-06-01 chose "auto void the
 * stale entry + re-post at the new amount" (auto credit-note + reissue) so the
 * GL never drifts from the invoice.
 *
 *   • No live JE yet + total > 0  → post a fresh one (covers a blank invoice
 *     getting its first line, and self-heals a never-posted issued invoice).
 *   • No live JE + total ≤ 0      → nothing to do.
 *   • Live JE, total unchanged    → no-op (no needless churn).
 *   • Live JE, total changed > 0  → void the stale JE, post a fresh one.
 *   • Live JE, new total ≤ 0      → void only (all lines gone → no revenue left).
 *
 * Idempotent: a second call finds the JE already matching → 'unchanged'.
 * Best-effort caller pattern — never blocks the line edit on a GL hiccup.
 */
export async function resyncSiRevenue(sb: any, invoiceNumber: string): Promise<ResyncSiResult> {
  // Current live SI JE (non-reversed) + its booked total.
  const { data: jeRows, error: jeErr } = await sb
    .from('journal_entries')
    .select('id, total_debit_sen, reversed')
    .eq('source_type', 'SI')
    .eq('source_doc_no', invoiceNumber);
  if (jeErr) return { ok: false, status: 'resync_read_failed', reason: `jeRows: ${jeErr.message}` };
  const active = ((jeRows ?? []) as Array<{ id: string; total_debit_sen: number; reversed: boolean | null }>)
    .find((r) => !r.reversed);

  /* The most destructive read in this file, and it reads as a lookup. A blip left
     `si` null, so newTotal folded to 0 and status folded to '' — which walks
     straight past the CANCELLED/DRAFT short-circuit, fails the unchanged-total
     test against any real total, reverses the live JE, and then returns
     { ok:true, 'reversed_to_zero' } because 0 <= 0. A healthy invoice loses its
     revenue on a line edit and the caller is told it succeeded. It does NOT
     re-post (the re-post sits after that early return), so nothing self-heals
     until someone edits a line again.
     `error === null && si === null` stays untouched: the invoice is genuinely
     gone and voiding its JE is the existing, intended behaviour. */
  const { data: si, error: siErr } = await sb
    .from('sales_invoices')
    .select('total_sen, status, invoice_date, company_id')
    .eq('invoice_number', invoiceNumber)
    .maybeSingle();
  if (siErr) return { ok: false, status: 'resync_read_failed', reason: `si: ${siErr.message}` };
  if (si) {
    const ls = await loadLedgerSettings(sb, (si as { company_id?: number | null }).company_id ?? null);
    if (!ls.ok) return { ok: false, status: 'resync_read_failed', reason: 'The ledger settings could not be read.' };
    if (isBeforeLedgerStart(String((si as { invoice_date?: string }).invoice_date ?? ''), ls.settings)) return { ok: true, status: 'before_ledger_start' };
  }
  const newTotal = Number((si as { total_sen?: number } | null)?.total_sen ?? 0);

  /* A CANCELLED or DRAFT invoice must never (re)post revenue. CANCELLED: its JE
     was already reversed on cancel. DRAFT: it has not committed any revenue yet
     (posting happens on confirm) — editing a draft's lines must NOT post GL.
     Both are short-circuited so a line mutation can't leak revenue. */
  {
    const s = ((si as { status?: string } | null)?.status ?? '').toUpperCase();
    if (s === 'CANCELLED' || s === 'DRAFT') {
      return { ok: true, status: 'not_posted' };
    }
  }

  if (!active) {
    // Never posted (or fully reversed). Post fresh only when there's value —
    // SI posts revenue on issue, so a positive total with no live JE should post.
    if (newTotal > 0) {
      const post = await postSiRevenue(sb, invoiceNumber);
      return post.ok ? { ok: true, status: 'posted' } : { ok: false, status: post.status, reason: (post as { reason?: string }).reason };
    }
    return { ok: true, status: 'not_posted' };
  }

  if (Number(active.total_debit_sen) === newTotal) return { ok: true, status: 'unchanged' };

  // Total changed → void the stale JE.
  const rev = await reverseSiRevenue(sb, invoiceNumber);
  if (!rev.ok) return { ok: false, status: rev.status, reason: (rev as { reason?: string }).reason };

  // Re-post at the new total. A new total of 0 (all lines removed) means there is
  // nothing left to record — the void alone leaves the GL flat.
  if (newTotal <= 0) return { ok: true, status: 'reversed_to_zero' };
  const post = await postSiRevenue(sb, invoiceNumber);
  return post.ok ? { ok: true, status: 'resynced' } : { ok: false, status: post.status, reason: (post as { reason?: string }).reason };
}
