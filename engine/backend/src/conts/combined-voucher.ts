// Conts only (not part of Houzs's code): one payment voucher for several payment requests and staff claims (chew, 16 Nov
// 2026: tick several and "combine 几个 payment request 去一张 voucher"; a person's claims handed in separately are paid
// back at once; "普通 voucher 应该可以还给很多人").
//   POST /accounting/vouchers/from-claims  { requestIds?, receiptIds?, bankAccountCode, accounts?: { [lineId]: code } }
// An ordinary voucher (Make voucher, the first of the two ways; the other is an AP invoice paid on the Payment voucher
// page): each line debits the account finance chose for it, the bank is credited. Payees on the list or typed in, one or
// many ("Various"). Each line names the request or claim it pays (migration 0330), so each settles by its own lines when
// the voucher posts (claims-voucher-hooks.ts). A request paid through an AP invoice, already being paid, or closed, and a
// claim not checked or already paid back, are refused by name: the same money is never put on two vouchers.
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { todayMyt } from '../scm/lib/my-time';
import { linesStillOwed } from './payment-requests';
import { claimPayee, claimsDeps, FULL_KEY, isFloatAccountCode, NOT_A_BANK, payBackBank, raiseTopUp, savedBanksOf } from './petty-cash-routes';
import { topUpFloatOf } from './petty-cash-topup';
import { linesOf, staffNames, type ReceiptLineRow } from './petty-cash-store';
import { liveBillOf } from './request-ap-invoice';
import { requestPayments } from './request-vouchers';
import { copyPapers, toVoucher } from './copy-papers';
import { fitRecoveries, recoveriesOf } from './owner-recovery';
import { paidFrom } from './unit-money';
import { cameFrom, syncFromVoucherBestEffort } from './voucher-sync';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;
const now = () => new Date().toISOString();
const OPEN = new Set(['SUBMITTED', 'PART_PAID']);
const bodyOf = async (c: Ctx): Promise<Record<string, unknown> | null> => { try { return await c.req.json(); } catch { return null; } };
const ids = (raw: unknown): string[] => (Array.isArray(raw) ? [...new Set(raw.map(String).filter(Boolean))] : []);

type ReqRow = { id: string; request_no: string; payee_name: string; status: string; note: string | null; type: string; source_key: string | null };
type ReqLine = { id: string; request_id: string; department: string; unit_id: string | null; project_id: number | null; account_code: string | null; amount_sen: number; description: string | null; sort: number; sub_department_id?: string | null };
type Out = { debit: string; amount: number; description: string; department: string; project_id: number | null; unit_id: string | null; sub_department_id: string | null; payment_request_id: string | null; staff_receipt_id: string | null };

async function dropDraft(sb: Db, pvId: string): Promise<void> {
  await sb.from('payment_vouchers').update({ status: 'CANCELLED', updated_at: now() }).eq('id', pvId).eq('status', 'DRAFT');
}

/** The voucher for `requestIds` and `receiptIds`, or the refusal. The request route (one request) and the combined route
 *  both come here. */
export async function makeCombinedVoucher(c: Ctx, input: { requestIds: string[]; receiptIds: string[]; bankAccountCode: string; accounts: Record<string, string>; fallbackAccount?: string }): Promise<Response> {
  if (!hasHouzsPerm(c, FULL_KEY)) return c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const bank = input.bankAccountCode.trim();
  if (!bank) return c.json({ error: 'validation', message: 'Choose the bank this is paid from.' }, 422);
  if (input.requestIds.length + input.receiptIds.length === 0) return c.json({ error: 'validation', message: 'Tick what to pay.' }, 422);
  if (input.requestIds.length + input.receiptIds.length > 100) return c.json({ error: 'validation', message: 'Up to 100 at a time.' }, 422);
  if (await isFloatAccountCode(sb, co.companyId, bank)) return c.json(NOT_A_BANK, 422);
  const problems: string[] = [];
  const out: Out[] = [];
  const payees = new Set<string>();
  const notes: string[] = [];

  /* Payment requests: what each still owes, line by line (a part-paid one pays only the rest). */
  const { data: qd } = input.requestIds.length
    ? await sb.from('payment_requests').select('id, request_no, payee_name, status, note, type, source_key').eq('company_id', co.companyId).in('id', input.requestIds)
    : { data: [] };
  const reqs = ((qd ?? []) as ReqRow[]).sort((a, b) => a.request_no.localeCompare(b.request_no));
  if (reqs.length !== input.requestIds.length) problems.push('A request was not found. Open the list again.');
  /* A petty cash top-up request (petty-cash-topup.ts) is paid as the float's top-up, on its own: its voucher brings the
     float back to its amount as it stands now and pays the request when it posts. */
  const topUps = reqs.filter(r => topUpFloatOf(r.source_key));
  if (topUps.length) {
    if (reqs.length + input.receiptIds.length > 1) return c.json({ error: 'cannot_pay', message: `${topUps.map(r => r.request_no).join(', ')} tops a petty cash float up: pay it on its own.` }, 409);
    const r = topUps[0]!;
    if (!OPEN.has(r.status)) return c.json({ error: 'cannot_pay', message: `${r.request_no} is not waiting for payment.` }, 409);
    const { data: fl } = await sb.from('petty_cash_floats').select('*').eq('company_id', co.companyId).eq('id', topUpFloatOf(r.source_key)).maybeSingle();
    if (!fl || !(fl as { active?: boolean }).active) return c.json({ error: 'cannot_pay', message: `${r.request_no}: its petty cash float is closed.` }, 409);
    return raiseTopUp(c, co.companyId, fl as Parameters<typeof raiseTopUp>[2], bank);
  }
  const pays = await requestPayments(sb, reqs.map(r => r.id));
  const { data: ld } = reqs.length ? await sb.from('payment_request_lines').select('*').in('request_id', reqs.map(r => r.id)) : { data: [] };
  for (const r of reqs) {
    if (!OPEN.has(r.status)) { problems.push(`${r.request_no} is not waiting for payment.`); continue; }
    const bill = await liveBillOf(sb, r.id);
    if (bill) { problems.push(`${r.request_no} is paid through AP invoice ${bill.invoiceNumber}, on the Payment voucher page.`); continue; }
    const vs = pays.vouchers.get(r.id) ?? [];
    const drafting = vs.find(v => v.status === 'DRAFT');
    if (drafting) { problems.push(`${r.request_no} is already on voucher ${drafting.pv_number}. Finish or cancel it first.`); continue; }
    const paid = (pays.lines.get(r.id) ?? []).filter(l => l.pv.status === 'POSTED').reduce((n, l) => n + Number(l.amount_sen), 0);
    const lines = ((ld ?? []) as ReqLine[]).filter(l => l.request_id === r.id).sort((a, b) => a.sort - b.sort);
    const owed = linesStillOwed(lines.map(l => ({ ...l, amount_sen: Number(l.amount_sen) })), paid);
    if (owed.length === 0) { problems.push(`${r.request_no} is already paid in full.`); continue; }
    payees.add(r.payee_name);
    notes.push(`${r.request_no} ${r.payee_name}${r.type === 'DEPOSIT' ? ' (deposit)' : ''}${r.note ? ` — ${r.note}` : ''}`);
    for (const l of owed) {
      const debit = (input.accounts[l.id] || l.account_code || input.fallbackAccount || '').trim();
      if (!debit) { problems.push(`${r.request_no}: choose the account for "${l.description ?? 'a line'}".`); continue; }
      out.push({ debit, amount: l.amount_sen, description: [r.payee_name, l.description ?? r.request_no].join(' · ').slice(0, 300), department: l.department,
        project_id: l.project_id, unit_id: l.unit_id, sub_department_id: l.sub_department_id ?? null, payment_request_id: r.id, staff_receipt_id: null });
    }
  }

  /* Staff claims paid back by finance: checked, not from a float, not paid back yet; to the bank on the claim, else saved. */
  const { data: rd } = input.receiptIds.length
    ? await sb.from('staff_receipts').select('id, receipt_no, submitter_user_id, float_id, status, payback_pv_id, payee_bank_name, payee_account_no, payee_account_name').eq('company_id', co.companyId).in('id', input.receiptIds)
    : { data: [] };
  const receipts = ((rd ?? []) as Array<{ id: string; receipt_no: string; submitter_user_id: string; float_id: string | null; status: string; payback_pv_id: string | null; payee_bank_name: string | null; payee_account_no: string | null; payee_account_name: string | null }>)
    .sort((a, b) => a.receipt_no.localeCompare(b.receipt_no));
  if (receipts.length !== input.receiptIds.length) problems.push('A claim was not found. Open the list again.');
  const names = receipts.length ? await staffNames(sb) : new Map<string, string>();
  const saved = receipts.length ? await savedBanksOf(sb, co.companyId, [...new Set(receipts.map(r => r.submitter_user_id))]) : new Map();
  const rlines = receipts.length ? await linesOf(sb, receipts.map(r => r.id)) : new Map<string, ReceiptLineRow[]>();
  for (const r of receipts) {
    if (r.float_id) { problems.push(`${r.receipt_no} is paid from petty cash.`); continue; }
    if (!PAYABLE_CLAIM.has(r.status) || r.payback_pv_id) { problems.push(`${r.receipt_no} is not waiting to be paid back, or is already being paid back.`); continue; }
    const who = names.get(r.submitter_user_id) || 'Staff';
    const details = payBackBank(r, saved.get(r.submitter_user_id) ?? null);
    if (!details) { problems.push(`${r.receipt_no}: bank details missing for ${who}.`); continue; }
    const payTo = claimPayee(who, details);
    payees.add(payTo);
    notes.push(`${r.receipt_no} ${who} — ${details.bankName} ${details.accountNo}${details.accountName ? ` (${details.accountName})` : ''}`);
    for (const l of rlines.get(r.id) ?? []) {
      const debit = (input.accounts[l.id] || l.account_code || input.fallbackAccount || '').trim();
      if (!debit) { problems.push(`${r.receipt_no}: choose the account for "${l.description ?? 'a line'}".`); continue; }
      out.push({ debit, amount: Number(l.amount_sen), description: [payTo, l.description ?? `Receipt ${r.receipt_no}`].join(' · ').slice(0, 300), department: l.department,
        project_id: l.project_id, unit_id: l.unit_id, sub_department_id: l.sub_department_id ?? null, payment_request_id: null, staff_receipt_id: r.id });
    }
  }
  if (problems.length) return c.json({ error: 'cannot_pay', message: problems.join(' '), problems }, 409);
  if (out.length === 0) return c.json({ error: 'nothing_owed', message: 'Nothing is left to pay on what was ticked.' }, 409);

  /* Money for a unit is taken from the account its contract gives (unit-money.ts); the voucher is made without its units. */
  const from = await paidFrom(sb, todayMyt(), out.map(l => ({ account: l.debit, words: l.description, unitId: l.unit_id })));

  const single = reqs.length + receipts.length === 1;
  const made = await claimsDeps.createVoucher(c, {
    payeeName: payees.size === 1 ? [...payees][0]! : `Various (${payees.size})`, creditAccountCode: bank, purpose: 'OTHER',
    lines: out.map((l, i) => ({ debitAccountCode: from[i]!, amountSen: l.amount, description: l.description, department: l.department })),
    notes: notes.join('\n').slice(0, 4000),
  });
  if (!made.ok) return c.json(made.body, made.status as 400);
  /* One request or claim alone is also named on the voucher, as before: a second draft for it is then refused by the
     database (0178's unique indexes). */
  if (single) {
    const link = await sb.from('payment_vouchers').update(reqs.length ? { payment_request_id: reqs[0]!.id } : { staff_receipt_id: receipts[0]!.id }).eq('id', made.id);
    if (link.error) {
      await dropDraft(sb, made.id);
      return c.json({ error: 'voucher_open', message: 'A voucher for this was just made.' }, 409);
    }
  }
  for (const [i, l] of out.entries()) {
    const up = await sb.from('payment_voucher_lines').update({
      project_id: l.project_id, unit_id: l.unit_id, sub_department_id: l.sub_department_id, payment_request_id: l.payment_request_id, staff_receipt_id: l.staff_receipt_id,
    }).eq('pv_id', made.id).eq('line_no', i + 1);
    if (up.error) { await dropDraft(sb, made.id); return c.json({ error: 'update_failed', reason: up.error.message }, 500); }
  }
  /* Each claim takes this voucher only if none has it: a second click loses here, and its draft goes. */
  for (const r of receipts) {
    const { data: won } = await sb.from('staff_receipts').update({ payback_pv_id: made.id, updated_at: now() }).eq('id', r.id).is('payback_pv_id', null).select('id').maybeSingle();
    if (!won) {
      await sb.from('staff_receipts').update({ payback_pv_id: null, updated_at: now() }).eq('payback_pv_id', made.id);
      await dropDraft(sb, made.id);
      return c.json({ error: 'already_vouchered', message: `${r.receipt_no} was just put on another voucher.` }, 409);
    }
  }
  /* Withdrawn, rejected or closed while the voucher was being made: the request wins and the draft goes. */
  if (reqs.length) {
    const { data: still } = await sb.from('payment_requests').select('id, status').in('id', reqs.map(r => r.id));
    if (((still ?? []) as Array<{ status: string }>).some(s => !OPEN.has(s.status))) {
      await sb.from('staff_receipts').update({ payback_pv_id: null, updated_at: now() }).eq('payback_pv_id', made.id);
      await dropDraft(sb, made.id);
      return c.json({ error: 'not_open', message: 'A request was closed while the voucher was being made.' }, 409);
    }
  }
  await checkClaimsOnVoucher(sb, made.id, receipts.map(r => r.id), whoOf(c));
  await syncFromVoucherBestEffort(sb, made.id);
  /* The papers handed in with them come onto the voucher (chew, 16 Nov 2026). */
  await copyPapers(c, sb, co.companyId, { requestIds: reqs.map(r => r.id), receiptIds: receipts.map(r => r.id) }, toVoucher(made.id));
  return c.json({ pvId: made.id, pvNumber: made.pvNumber }, 201);
}

/** POST /accounting/vouchers/from-claims — one voucher for the ticked requests and claims. */
export const combinedVoucherHandler = async (c: Ctx): Promise<Response> => {
  const b = (await bodyOf(c)) ?? {};
  const accounts = b.accounts && typeof b.accounts === 'object' ? Object.fromEntries(Object.entries(b.accounts as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])) : {};
  return makeCombinedVoucher(c, { requestIds: ids(b.requestIds), receiptIds: ids(b.receiptIds), bankAccountCode: String(b.bankAccountCode ?? ''), accounts });
};

/** What a voucher line pays: a payment request, a staff claim, or neither. */
export type ClaimLink = { paymentRequestId: string | null; staffReceiptId: string | null };
type PayingLine = { payment_request_id?: string | null; staff_receipt_id?: string | null };
const linkOf = (l: PayingLine | undefined): ClaimLink => ({ paymentRequestId: l?.payment_request_id ?? null, staffReceiptId: l?.staff_receipt_id ?? null });
const named = (l: ClaimLink): boolean => !!(l.paymentRequestId || l.staffReceiptId);

/** On a voucher for requests or claims every line pays one of them: a line naming none pays what the line above it pays
 *  (one above them all, the first named). Finance adds lines to split one over projects; left unnamed, they were paid
 *  while the claim came to its first line alone (chew, 17 Dec 2026: CLM-2612-056 from RM 443.30 to RM 120.00). */
function eachPays(links: ClaimLink[]): ClaimLink[] {
  let above = links.find(named);
  if (!above) return links;
  return links.map(l => { if (named(l)) above = l; return above!; });
}
/** What a page says each line pays (`claimLinks`, one per line), or null when it says something else. */
function linksSent(raw: unknown, lineCount: number): ClaimLink[] | null {
  if (!Array.isArray(raw) || raw.length !== lineCount) return null;
  return eachPays((raw as Array<Record<string, unknown> | null>).map(l => ({
    paymentRequestId: l?.paymentRequestId ? String(l.paymentRequestId) : null, staffReceiptId: l?.staffReceiptId ? String(l.staffReceiptId) : null,
  })));
}

/** What each line of an edited draft for several pays: as the page says, line by line, and only what the draft already
 *  pays. A caller that says nothing (an older page): what the line it came from paid. None on an ordinary voucher. */
export function linksAfterEdit(had: ReadonlyArray<PayingLine & { amount_sen: number; description?: string | null }>, lines: ReadonlyArray<{ amount_sen: number; description?: string | null }>, raw: unknown):
  { ok: true; links: ClaimLink[] } | { ok: false; body: Record<string, unknown> } {
  const paid = new Set(had.map(linkOf).filter(named).map(l => JSON.stringify(l)));
  if (paid.size === 0) return { ok: true, links: [] };
  if (raw == null) return { ok: true, links: eachPays(cameFrom(lines, had).map(linkOf)) };
  const links = linksSent(raw, lines.length);
  if (!links?.every(l => paid.has(JSON.stringify(l)))) {
    return { ok: false, body: { error: 'claim_links_invalid', message: 'A line pays a request or claim that is not on this voucher. Open the voucher again and edit it from there.' } };
  }
  return { ok: true, links };
}

/** The number of the request or claim each voucher line pays, by the line's id. */
export async function lineSources(sb: Db, lines: ReadonlyArray<PayingLine & { id: string }>): Promise<Record<string, string>> {
  const idsOf = (key: keyof PayingLine) => [...new Set(lines.map(l => l[key]).filter((x): x is string => !!x))];
  const read = async (table: string, no: string, of: string[]): Promise<Array<[string, string]>> => {
    if (!of.length) return [];
    const { data, error } = await sb.from(table).select(`id, ${no}`).in('id', of);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<Record<string, string>>).map(x => [String(x.id), String(x[no])]);
  };
  const numbers = new Map((await Promise.all([
    read('payment_requests', 'request_no', idsOf('payment_request_id')), read('staff_receipts', 'receipt_no', idsOf('staff_receipt_id')),
  ])).flat());
  return Object.fromEntries(lines.flatMap(l => { const n = numbers.get(String(l.payment_request_id ?? l.staff_receipt_id ?? '')); return n ? [[l.id, n]] : []; }));
}

/** The New voucher form opened from payment requests or claims (chew, 16 Nov 2026: the accounts are chosen on the
 *  voucher itself) names, per line, what it pays: `claimLinks`, one per line. Each must still be payable: a request open,
 *  not paid through an AP invoice, not on another draft; a claim checked, not from a float, not being paid back. */
export async function checkClaimLinks(sb: Db, companyId: number, raw: unknown, lineCount: number): Promise<{ ok: true; links: ClaimLink[] } | { ok: false; status: 409 | 400; body: Record<string, unknown> }> {
  if (raw == null) return { ok: true, links: [] };
  const links = linksSent(raw, lineCount);
  if (!links) return { ok: false, status: 400, body: { error: 'claim_links_invalid', message: 'Open the requests again and make the voucher from there.' } };
  const reqIds = [...new Set(links.map(l => l.paymentRequestId).filter((x): x is string => !!x))];
  const recIds = [...new Set(links.map(l => l.staffReceiptId).filter((x): x is string => !!x))];
  const problems: string[] = [];
  if (reqIds.length) {
    const { data } = await sb.from('payment_requests').select('id, request_no, status, source_key').eq('company_id', companyId).in('id', reqIds);
    const rows = (data ?? []) as Array<{ id: string; request_no: string; status: string; source_key: string | null }>;
    if (rows.length !== reqIds.length) problems.push('A request was not found.');
    const pays = await requestPayments(sb, reqIds);
    for (const r of rows) {
      if (!OPEN.has(r.status)) { problems.push(`${r.request_no} is not waiting for payment.`); continue; }
      /* An ordinary voucher would pay the request and leave the float empty (finance, 24 Dec 2026: PRQ-2612-553). */
      if (topUpFloatOf(r.source_key)) { problems.push(`${r.request_no} tops a petty cash float up: use its own Make voucher button on Payment requests, or Top up on Petty cash.`); continue; }
      const bill = await liveBillOf(sb, r.id);
      if (bill) { problems.push(`${r.request_no} is paid through AP invoice ${bill.invoiceNumber}.`); continue; }
      const drafting = (pays.vouchers.get(r.id) ?? []).find(v => v.status === 'DRAFT');
      if (drafting) problems.push(`${r.request_no} is already on voucher ${drafting.pv_number}.`);
    }
  }
  if (recIds.length) {
    const { data } = await sb.from('staff_receipts').select('id, receipt_no, float_id, status, payback_pv_id').eq('company_id', companyId).in('id', recIds);
    const rows = (data ?? []) as Array<{ id: string; receipt_no: string; float_id: string | null; status: string; payback_pv_id: string | null }>;
    if (rows.length !== recIds.length) problems.push('A claim was not found.');
    for (const r of rows) {
      if (r.float_id) problems.push(`${r.receipt_no} is paid from petty cash.`);
      else if (!PAYABLE_CLAIM.has(r.status) || r.payback_pv_id) problems.push(`${r.receipt_no} is not waiting to be paid back, or is already being paid back.`);
    }
  }
  if (problems.length) return { ok: false, status: 409, body: { error: 'cannot_pay', message: problems.join(' '), problems } };
  return { ok: true, links };
}

/** The voucher just made names what each line pays (line_no order), the one request or claim alone on the voucher too,
 *  and each claim takes it. A claim taken meanwhile: the message, and the caller drops the voucher. */
export async function linkClaimsToVoucher(sb: Db, pvId: string, links: ClaimLink[]): Promise<string | null> {
  if (!links.some(l => l.paymentRequestId || l.staffReceiptId)) return null;
  for (const [i, l] of links.entries()) {
    if (!l.paymentRequestId && !l.staffReceiptId) continue;
    const up = await sb.from('payment_voucher_lines').update({ payment_request_id: l.paymentRequestId, staff_receipt_id: l.staffReceiptId }).eq('pv_id', pvId).eq('line_no', i + 1);
    if (up.error) return up.error.message;
  }
  const reqIds = [...new Set(links.map(l => l.paymentRequestId).filter((x): x is string => !!x))];
  const recIds = [...new Set(links.map(l => l.staffReceiptId).filter((x): x is string => !!x))];
  if (reqIds.length + recIds.length === 1) {
    const link = await sb.from('payment_vouchers').update(reqIds.length ? { payment_request_id: reqIds[0] } : { staff_receipt_id: recIds[0] }).eq('id', pvId);
    if (link.error) return 'A voucher for this was just made.';
  }
  for (const id of recIds) {
    const { data: won } = await sb.from('staff_receipts').update({ payback_pv_id: pvId, updated_at: now() }).eq('id', id).is('payback_pv_id', null).select('id').maybeSingle();
    if (!won) {
      await sb.from('staff_receipts').update({ payback_pv_id: null, updated_at: now() }).eq('payback_pv_id', pvId);
      return 'A claim was just put on another voucher.';
    }
  }
  return null;
}

/** A claim is paid back from HANDED_IN or CHECKED (chew, 30 Nov 2026: the accounts are chosen on the voucher or AP
 *  invoice, so a claim needs no Check of its own first). */
export const PAYABLE_CLAIM: ReadonlySet<string> = new Set(['HANDED_IN', 'CHECKED']);

export const whoOf = (c: Ctx): string => String(c.get('houzsUser')?.name ?? c.get('houzsUser')?.email ?? 'unknown');

/** The handed-in claims on a voucher just made are checked by it: what the Check did before (chew, 30 Nov 2026). Their
 *  owner recoveries are first brought within the voucher's lines for them, then the claim turns CHECKED, which charges
 *  the owners (0363). The caller then carries the voucher's lines and accounts back (syncFromVoucherBestEffort). */
export async function checkClaimsOnVoucher(sb: Db, pvId: string, receiptIds: string[], by: string): Promise<void> {
  if (!receiptIds.length) return;
  const { data: lr } = await sb.from('payment_voucher_lines').select('staff_receipt_id, unit_id, amount_sen, description, line_no').eq('pv_id', pvId);
  const pvLines = ((lr ?? []) as Array<{ staff_receipt_id: string | null; unit_id: string | null; amount_sen: number; description?: string | null; line_no: number }>);
  const recs = await recoveriesOf(sb, receiptIds, 'receipt');
  const had = await linesOf(sb, receiptIds);
  for (const id of receiptIds) {
    const { data: rr } = await sb.from('staff_receipts').select('status, payback_pv_id').eq('id', id).maybeSingle();
    const r = rr as { status: string; payback_pv_id: string | null } | null;
    if (!r || r.status !== 'HANDED_IN' || r.payback_pv_id !== pvId) continue;
    const mine = pvLines.filter(l => l.staff_receipt_id === id).sort((a, b) => Number(a.line_no) - Number(b.line_no));
    const jobs = cameFrom(mine, had.get(id) ?? []);
    const fit = fitRecoveries(recs.get(id) ?? [], mine.map((l, i) => ({ unit_id: l.unit_id, maintenance_issue_id: jobs[i]?.maintenance_issue_id ?? null, amount_sen: Number(l.amount_sen) })));
    for (const unitId of fit.drop) await sb.from('staff_receipt_recoveries').delete().eq('receipt_id', id).eq('unit_id', unitId);
    for (const x of fit.lower) await sb.from('staff_receipt_recoveries').update({ amount_sen: x.amountSen }).eq('receipt_id', id).eq('unit_id', x.unitId);
    await sb.from('staff_receipts').update({ status: 'CHECKED', checked_at: now(), checked_by: by, updated_at: now() }).eq('id', id).eq('status', 'HANDED_IN');
  }
}
