// ----------------------------------------------------------------------------
// Receipts — every ringgit that came IN, on one page (owner 2026-09-03).
//
// Three kinds, ONE list:
//   · GENERAL — 就我只想开 receipt 罢了: payer typed free (no registry), money
//     account + lines that pick their own credit accounts, POSTS DIRECTLY
//     (不需要走四层，就录入就好), and the only undo is VOID (错就 delete 或
//     void — a posted document leaves the ledger by RCT_REVERSAL, never by
//     vanishing);
//   · DEBTOR — the Other Debtors receipts, listed here read-only (they are
//     raised and walked through their four layers on /scm/other-debtors);
//   · CUSTOMER — 顾客的钱 keeps flowing through the sales payments it always
//     used; these rows are read-only mirrors of mfg_sales_order_payments.
//
// Permission keys stay the PV family's: create raises, cancel voids.
// Handlers exported bare for the vitest harness (other-debtors precedent).
// ----------------------------------------------------------------------------

import { Hono } from 'hono';
import { runScmPgCommand } from '../lib/pg-supabase-transaction';
import { ledgerEditSide } from '../../acc/ledger-settings';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { supabaseAuth } from '../middleware/auth';
import { companyDocPrefix, requireActiveCompanyId, scopeToCompany } from '../lib/companyScope';
import { docMonthTag, mintMonthlyDocNo } from '../lib/doc-no';
import { dateOrNull } from '../lib/date-coerce';
import { paginateAll } from '../lib/paginate-all';
import { todayMyt } from '../lib/my-time';
import { postJournal, reverseJournal } from '../../acc/engine';
import { bookedTags, DEFAULT_DEPARTMENT, isDepartment, splitByDepartment, type Department, type OwnUse, type RuleLine } from '../../acc/rules';
import { readLineTags, unknownTags } from '../../conts/line-tags';
import { ownUseOf } from '../../conts/own-use';
import { plannedRents, saveRents } from '../../conts/receipt-rents';
import { staysAfter } from '../../conts/stay-months-routes';
import { checkProjectsFit, resolveLinesSub, type SubDepartment } from '../../conts/sub-departments';
import { keepReceived } from '../../conts/unit-money';

/** One receipt line as the form sends it; a refusal names the line. Conts: the department (spec 3.5), none is Supply chain. */
type ReceiptLine = { description: string | null; code: string; amountSen: number; department: Department; projectId: number | null; unitId: string | null; subDepartmentId?: string | null };

/** The lines with each named sub-department's department set (SOP 1.1; chew 4 Nov 2026), ready for parseReceiptLine;
    `saved`: each line's own sub-department by position, kept even after it was retired. */
async function withSubs(sb: any, companyId: number, rawLines: unknown[], saved: ReadonlyArray<string | null> = []):
  Promise<{ ok: true; raws: unknown[]; subs: Array<string | null>; list: SubDepartment[] } | { ok: false; status: 400 | 500; body: { error: string; message: string } }> {
  const r = await resolveLinesSub(sb, companyId, rawLines as Array<{ subDepartmentId?: unknown }>, saved);
  if (!r.ok) return { ok: false, status: r.status, body: { error: r.error, message: r.message } };
  return { ok: true, raws: rawLines.map((l, i) => (r.lines[i] ? { ...(l as object), department: r.lines[i]!.department } : l)), subs: r.lines.map((x) => x?.subDepartmentId ?? null), list: r.list };
}
function parseReceiptLine(raw: unknown, i: number): ReceiptLine | { error: string; message: string } {
  const l = (raw ?? {}) as { creditAccountCode?: unknown; amountSen?: unknown; description?: unknown; department?: unknown; projectId?: unknown; unitId?: unknown };
  const code = String(l?.creditAccountCode ?? '').trim();
  const amount = Number(l?.amountSen);
  if (!code) return { error: 'bad_line', message: 'One of the entries has no account. Choose an account.' };
  if (!Number.isInteger(amount) || amount <= 0) {
    return { error: 'bad_line', message: `Account ${code} has no amount. Enter an amount above 0.` };
  }
  if (l?.department != null && !isDepartment(l.department)) {
    return { error: 'bad_line', message: `Choose a department for account ${code}: Rental, Renovation or Shared.` };
  }
  const department = isDepartment(l?.department) ? l.department : DEFAULT_DEPARTMENT;
  /* Conts (chew 2 Nov 2026): the project or unit the money is for, e.g. a building deposit coming back. */
  const tags = readLineTags(l, department, i + 1);
  if ('error' in tags) return tags;
  return { description: l?.description ? String(l.description).trim() : null, code, amountSen: amount, department, ...tags };
}

/** Conts: the lines on the accounts their units' contracts give (conts/unit-money.ts), which each may be written to
    (headers refuse, 父户不记账; control accounts refuse, 由模块过账). `moved`: the ones not kept where they were typed. */
type KeptLine = ReceiptLine & { months: string[] };
type Moved = { line: number; typed: string; kept: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Hono context, untyped as every handler in this file
async function keepLines(c: any, companyId: number, day: string, typed: ReceiptLine[]): Promise<{ lines: KeptLine[]; moved: Moved[] } | { no: Response }> {
  const lines = await keepReceived(c.get('supabase'), companyId, day, typed);
  for (const code of [...new Set(lines.map((l) => l.code))]) {
    const leafErr = await requireLeafAccount(c, companyId, code);
    if (leafErr) return { no: leafErr };
  }
  return { lines, moved: lines.flatMap((l, i) => (l.code === typed[i]!.code ? [] : [{ line: i + 1, typed: typed[i]!.code, kept: l.code }])) };
}
const lineRows = (companyId: number, receiptId: string, lines: readonly ReceiptLine[]) => lines.map((l, i) => ({
  company_id: companyId, receipt_id: receiptId, line_no: i + 1,
  description: l.description, credit_account_code: l.code, amount_sen: l.amountSen, department: l.department,
  ...(l.projectId != null ? { project_id: l.projectId } : {}),
  ...(l.unitId ? { unit_id: l.unitId } : {}),
  ...(l.subDepartmentId ? { sub_department_id: l.subDepartmentId } : {}),
}));

/** Dr the bank, Cr each line. The bank is debited per department (one line when the receipt has one), so each
    department's books balance on their own. */
function receiptRuleLines(bank: string, payer: string, receiptNumber: string, lines: ReceiptLine[], own: OwnUse): RuleLine[] {
  const credits = lines.map((l) => ({
    accountCode: l.code, debitSen: 0, creditSen: l.amountSen,
    partyType: null, partyCode: null, partyName: null,
    notes: l.description ?? receiptNumber, projectId: l.projectId, ...bookedTags(l, own),
  }));
  return [
    ...splitByDepartment(credits.map((l) => ({ department: l.department, sen: l.creditSen }))).map((part) => ({
      accountCode: bank, debitSen: part.sen, creditSen: 0,
      partyType: null, partyCode: null, partyName: payer,
      notes: `Receipt ${receiptNumber} — ${payer}`, department: part.department,
    })),
    ...credits,
  ];
}
import { requireLeafAccount } from './accounting-chart';
import { loadCustomerMoney } from '../../conts/customer-money';
import { monthRange } from './accounting-receipts-check';

type Row = Record<string, any>;

/* Month window "YYYY-MM" → [first day, first day of next month). Absent (or
   "all") means EVERY month: the page opens on everything that ever came in and
   the month is a filter (owner 2026-09-08: 月份只是筛选 — it used to default to
   this month). A malformed value is refused, never read as "this month". */
const monthWindow = (raw: string | undefined): { from: string; to: string } | null | 'bad' => {
  const s = String(raw ?? '').trim();
  if (s === '' || s.toLowerCase() === 'all') return null;
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  if (!m) return 'bad';
  const y = Number(m[1]); const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return 'bad';
  const pad = (n: number) => String(n).padStart(2, '0');
  const from = `${y}-${pad(mo)}-01`;
  const to = mo === 12 ? `${y + 1}-01-01` : `${y}-${pad(mo + 1)}-01`;
  return { from, to };
};

/* ── GET /receipts[?month=YYYY-MM] — the unified money-in list ───────────── */
export const listReceiptsHandler = async (c: any): Promise<Response> => {
  const win = monthWindow(c.req.query('month'));
  if (win === 'bad') return c.json({ error: 'bad_month', message: 'Choose a month in the form 2026-09, or leave it empty to see every month.' }, 400);
  const sb = c.get('supabase');
  /* No month asked for = the three reads are whole, a thousand rows at a time: one read stops at a thousand unasked. */
  const windowed = (q: any, col: string) => (win ? q.gte(col, win.from).lt(col, win.to) : q);

  /* Conts: customer money comes from the official receipts, the list finance confirms from, so the two screens show
     the same payments with the same words (conts/customer-money.ts). It used to read sales-order payments only and
     missed every payment recorded on an invoice. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json({ error: 'no_company', message: 'No company is selected. Choose a company and try again.' }, 409);
  const [general, debtor, customer] = await Promise.all([
    paginateAll<Row>((from, to) => scopeToCompany(windowed(sb.from('acc_receipts')
      .select('id, receipt_number, payer_name, receipt_date, bank_account_code, total_sen, status, notes'), 'receipt_date'), c)
      .order('receipt_number').order('id').range(from, to)),
    paginateAll<Row>((from, to) => scopeToCompany(windowed(sb.from('acc_debtor_receipts')
      .select('id, receipt_number, receipt_date, bank_account_code, total_sen, status, debtor_id, debtor:acc_debtors(name)'), 'receipt_date'), c)
      .order('receipt_number').order('id').range(from, to)),
    loadCustomerMoney(sb, co.companyId, win ? monthRange(win.from.slice(0, 7)) : null, (q) => scopeToCompany(q, c)),
  ]);
  if (general.error) return c.json({ error: 'load_failed', reason: general.error.message }, 500);
  if (debtor.error) return c.json({ error: 'load_failed', reason: debtor.error.message }, 500);
  if (!customer.ok) return c.json({ error: 'load_failed', reason: customer.reason }, 500);

  const rows = [
    ...((general.data ?? []) as Row[]).map((r) => ({
      kind: 'GENERAL' as const, id: r.id, number: r.receipt_number, date: r.receipt_date,
      payer: r.payer_name, moneyAccount: r.bank_account_code, totalSen: Number(r.total_sen ?? 0),
      status: r.status, notes: r.notes ?? null,
    })),
    ...((debtor.data ?? []) as Row[]).map((r) => ({
      kind: 'DEBTOR' as const, id: r.id, number: r.receipt_number, date: r.receipt_date,
      payer: (r.debtor as Row | null)?.name ?? '(debtor)', moneyAccount: r.bank_account_code,
      totalSen: Number(r.total_sen ?? 0), status: r.status, debtorId: r.debtor_id,
    })),
    ...customer.rows,
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.number < b.number ? 1 : -1));

  return c.json({ month: win ? win.from.slice(0, 7) : null, receipts: rows });
};

/* ── POST /receipts — record + post, one motion (不需要走四层) ────────────── */
export const createReceiptHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.create')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json({ error: 'no_company', message: 'No company is selected. Choose a company and try again.' }, 409);
  const coId = co.companyId;

  const payer = String(body.payerName ?? '').trim();
  if (!payer) return c.json({ error: 'payer_required', message: 'Who paid? Type the name.' }, 400);
  const bank = String(body.bankAccountCode ?? '').trim();
  if (!bank) return c.json({ error: 'bank_required' }, 400);
  const sb = c.get('supabase');
  {
    const { data, error } = await sb.from('accounts')
      .select('acc_money, is_active').eq('company_id', coId).eq('account_code', bank).maybeSingle();
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    const a = data as { acc_money?: boolean; is_active?: boolean } | null;
    if (!a || a.is_active !== true || a.acc_money !== true) {
      return c.json({ error: 'not_a_money_account', message: `${bank} is not an active bank or cash account. Choose a bank or cash account for the receipt.` }, 400);
    }
  }

  const rawLines = Array.isArray(body.lines) ? body.lines : [];
  if (rawLines.length === 0 || rawLines.length > 50) {
    return c.json({ error: 'lines_required', message: 'A receipt takes 1 to 50 entries.' }, 400);
  }
  const ws = await withSubs(c.get('supabase'), coId, rawLines);
  if (!ws.ok) return c.json(ws.body, ws.status);
  const typed: ReceiptLine[] = [];
  for (const [i, l] of ws.raws.entries()) {
    const parsed = parseReceiptLine(l, i);
    if ('error' in parsed) return c.json(parsed, 400);
    typed.push({ ...parsed, subDepartmentId: ws.subs[i] ?? null });
  }
  /* Each named project fits its line's sub-department (SOP 1.1). */
  const fit = await checkProjectsFit(c.get('supabase'), coId, ws.list, typed);
  if (fit) return c.json({ error: 'project_mismatch', message: fit }, 400);
  const badTag = await unknownTags(sb, coId, typed);
  if (badTag) return c.json(badTag, badTag.error === 'load_failed' ? 500 : 400);
  const receiptDate = dateOrNull(body.receiptDate) ?? todayMyt();
  const kept = await keepLines(c, coId, receiptDate, typed);
  if ('no' in kept) return kept.no;
  const { lines, moved } = kept;
  const totalSen = lines.reduce((s, l) => s + l.amountSen, 0);

  /* Direct-post means ALL or NOTHING: the receipt, its journal and its rents' own months commit together. */
  return runScmPgCommand(c, async (tx) => {
    const receiptNumber = await mintMonthlyDocNo(tx, 'acc_receipts', 'receipt_number', `${companyDocPrefix(c)}OR-${docMonthTag(receiptDate)}`);
    const { data: receipt, error: insErr } = await tx.from('acc_receipts').insert({
      company_id: coId,
      receipt_number: receiptNumber,
      payer_name: payer,
      receipt_date: receiptDate,
      bank_account_code: bank,
      total_sen: totalSen,
      status: 'POSTED',
      notes: body.notes ? String(body.notes).trim() : null,
      created_by: String(c.get('user')?.id ?? ''),
    }).select('id, receipt_number').single();
    if (insErr || !receipt) return c.json({ error: 'save_failed', reason: insErr?.message ?? 'insert returned nothing' }, 500);
    const { id, receipt_number: no } = receipt as { id: string; receipt_number: string };

    const { error: lineErr } = await tx.from('acc_receipt_lines').insert(lineRows(coId, id, lines));
    if (lineErr) return c.json({ error: 'save_failed', reason: lineErr.message }, 500);

    const r = await postJournal(tx, {
      companyId: coId,
      entryDate: receiptDate,
      sourceType: 'RCT',
      sourceDocNo: no,
      narration: `Receipt ${no} — ${payer}`,
      lines: receiptRuleLines(bank, payer, no, lines, await ownUseOf(tx, coId, lines.map((l) => l.unitId))),
    });
    if (!r.ok) return c.json({ error: 'post_failed', reason: (r as { reason?: string }).reason ?? r.status }, 500);
    try { await saveRents(tx, coId, no, plannedRents(no, receiptDate, lines)); }
    catch (e) { return c.json({ error: 'post_failed', reason: (e as Error).message }, 500); }
    staysAfter(c, coId, lines.map((l) => l.code));
    return c.json({ ok: true, receipt: { id, receiptNumber: no, totalSen }, ...(moved.length ? { moved } : {}) }, 201);
  });
};

/* ── POST /receipts/:id/void — the one undo (错就 void) ─────────────────── */
export const voidReceiptHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.cancel')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const sb = c.get('supabase');
  const { data: receipt, error } = await scopeToCompany(
    sb.from('acc_receipts').select('id, receipt_number, status, company_id').eq('id', c.req.param('id')), c,
  ).maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!receipt) return c.json({ error: 'not_found' }, 404);
  if (receipt.status === 'CANCELLED') return c.json({ error: 'void_twice', message: 'This receipt is already void.' }, 409);

  return runScmPgCommand(c, async (tx) => {
    const rev = await reverseJournal(tx, {
      companyId: receipt.company_id,
      sourceType: 'RCT',
      sourceDocNo: receipt.receipt_number,
      narration: (orig) => `Void receipt ${receipt.receipt_number} — voids ${orig.je_no}`,
    });
    if (!rev.ok) return c.json({ error: 'reverse_failed', reason: (rev as { reason?: string }).reason ?? rev.status }, 500);
    try { await saveRents(tx, receipt.company_id, receipt.receipt_number, []); }
    catch (e) { return c.json({ error: 'reverse_failed', reason: (e as Error).message }, 500); }
    const { error: upErr } = await tx.from('acc_receipts')
      .update({ status: 'CANCELLED' }).eq('company_id', receipt.company_id).eq('id', receipt.id);
    if (upErr) return c.json({ error: 'save_failed', reason: upErr.message }, 500);
    staysAfter(c, receipt.company_id);
    return c.json({ ok: true });
  });
};

/* ── GET /receipts/:id — the general receipt with its lines (the edit form's seed) */
export const getReceiptHandler = async (c: any): Promise<Response> => {
  const sb = c.get('supabase');
  const { data: receipt, error } = await scopeToCompany(
    sb.from('acc_receipts').select('id, receipt_number, payer_name, receipt_date, bank_account_code, total_sen, status, notes').eq('id', c.req.param('id')), c,
  ).maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!receipt) return c.json({ error: 'not_found' }, 404);
  const { data: lines, error: lErr } = await scopeToCompany(
    sb.from('acc_receipt_lines').select('id, line_no, description, credit_account_code, amount_sen, department, project_id, unit_id, sub_department_id').eq('receipt_id', receipt.id), c,
  ).order('line_no');
  if (lErr) return c.json({ error: 'load_failed', reason: lErr.message }, 500);
  return c.json({ receipt, lines: lines ?? [] });
};

/* ── PATCH /receipts/:id — edit and RE-POST (owner 2026-09-07, four receipts
   keyed on the wrong day: 收钱的日期错了 → 做 b). A posted receipt may change
   its date, payer, landing account and lines; the ledger keeps the trail the
   way an edited AP invoice does — the engine's contra voids the old RCT entry
   (dated as the receipt WAS) and a fresh RCT books it as it now reads (dated
   as it now is). THE NUMBER STAYS (his rule: 改日期号码不重发) — a receipt
   dated back into August keeps its September series number; the entry_date
   is what the reports and the reconciliation read. A cancelled receipt is
   left alone: raise it again. */
export const updateReceiptHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write') && !hasHouzsPerm(c, 'scm.payment_voucher.create')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json({ error: 'no_company', message: 'No company is selected. Choose a company and try again.' }, 409);
  const coId = co.companyId;
  const sb = c.get('supabase');
  const { data: cur, error: curErr } = await scopeToCompany(
    sb.from('acc_receipts').select('id, receipt_number, payer_name, receipt_date, bank_account_code, total_sen, status, notes, company_id').eq('id', c.req.param('id')), c,
  ).maybeSingle();
  if (curErr) return c.json({ error: 'load_failed', reason: curErr.message }, 500);
  if (!cur) return c.json({ error: 'not_found' }, 404);
  const receipt = cur as { id: string; receipt_number: string; payer_name: string; receipt_date: string; bank_account_code: string; total_sen: number; status: string; notes: string | null; company_id: number };
  if (receipt.status === 'CANCELLED') {
    return c.json({ error: 'receipt_cancelled', message: `${receipt.receipt_number} is void. Raise a new receipt instead.` }, 409);
  }
  /* Snapshot BEFORE the update: a client that hands out live row references
     (the test fake does) would otherwise show the edited date here, and the
     contra must be dated as the OLD receipt was. */
  const oldDate = String(receipt.receipt_date).slice(0, 10);

  const payer = body.payerName !== undefined ? String(body.payerName ?? '').trim() : receipt.payer_name;
  if (!payer) return c.json({ error: 'payer_required', message: 'Who paid? Type the name.' }, 400);
  const bank = body.bankAccountCode !== undefined ? String(body.bankAccountCode ?? '').trim() : receipt.bank_account_code;
  if (!bank) return c.json({ error: 'bank_required' }, 400);
  if (bank !== receipt.bank_account_code) {
    const { data, error } = await sb.from('accounts')
      .select('acc_money, is_active').eq('company_id', coId).eq('account_code', bank).maybeSingle();
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    const a = data as { acc_money?: boolean; is_active?: boolean } | null;
    if (!a || a.is_active !== true || a.acc_money !== true) {
      return c.json({ error: 'not_a_money_account', message: `${bank} is not an active bank or cash account. Choose a bank or cash account for the receipt.` }, 400);
    }
  }
  const receiptDate = body.receiptDate !== undefined ? (dateOrNull(body.receiptDate) ?? oldDate) : oldDate;
  const notes = body.notes !== undefined ? (body.notes ? String(body.notes).trim() : null) : receipt.notes;

  let typed: ReceiptLine[];
  if (body.lines !== undefined) {
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (rawLines.length === 0 || rawLines.length > 50) {
      return c.json({ error: 'lines_required', message: 'A receipt takes 1 to 50 entries.' }, 400);
    }
    const { data: hadSubs } = await sb.from('acc_receipt_lines').select('line_no, sub_department_id').eq('company_id', coId).eq('receipt_id', receipt.id).order('line_no');
    const ws = await withSubs(sb, coId, rawLines, ((hadSubs ?? []) as Array<{ sub_department_id?: string | null }>).map((h) => h.sub_department_id ?? null));
    if (!ws.ok) return c.json(ws.body, ws.status);
    typed = [];
    for (const [i, l] of ws.raws.entries()) {
      const parsed = parseReceiptLine(l, i);
      if ('error' in parsed) return c.json(parsed, 400);
      typed.push({ ...parsed, subDepartmentId: ws.subs[i] ?? null });
    }
    const fit = await checkProjectsFit(sb, coId, ws.list, typed);
    if (fit) return c.json({ error: 'project_mismatch', message: fit }, 400);
    const badTag = await unknownTags(sb, coId, typed);
    if (badTag) return c.json(badTag, badTag.error === 'load_failed' ? 500 : 400);
  } else {
    const { data: old, error: oldErr } = await scopeToCompany(
      sb.from('acc_receipt_lines').select('description, credit_account_code, amount_sen, department, project_id, unit_id, sub_department_id').eq('receipt_id', receipt.id), c,
    ).order('line_no');
    if (oldErr) return c.json({ error: 'load_failed', reason: oldErr.message }, 500);
    typed = ((old ?? []) as Array<{ description: string | null; credit_account_code: string; amount_sen: number; department?: string | null; project_id?: number | null; unit_id?: string | null; sub_department_id?: string | null }>)
      .map((l) => ({
        description: l.description ?? null, code: l.credit_account_code, amountSen: Number(l.amount_sen),
        department: isDepartment(l.department) ? l.department : DEFAULT_DEPARTMENT,
        projectId: l.project_id == null ? null : Number(l.project_id), unitId: l.unit_id ?? null, subDepartmentId: l.sub_department_id ?? null,
      }));
    if (typed.length === 0) return c.json({ error: 'lines_required', message: `${receipt.receipt_number} has no entries. Add an entry before posting again.` }, 409);
  }
  /* Kept by the date as it now is, the saved lines too: another day may be another month's rent. */
  const kept = await keepLines(c, coId, receiptDate, typed);
  if ('no' in kept) return kept.no;
  const { lines, moved } = kept;
  const totalSen = lines.reduce((s, l) => s + l.amountSen, 0);

  const side = await ledgerEditSide(sb, coId, oldDate, receiptDate);
  if (!side.ok) return c.json({ error: 'load_failed', reason: side.error }, 500);
  if (side.side === 'across') return c.json({ error: side.message }, 409);

  /* D4 (#1126): the header, the lines and the ledger re-post commit together or not at all. Before, each was its own
     write: a failure part-way left a receipt whose lines, total and journal disagreed. */
  return runScmPgCommand(c, async (tx) => {
    const { data: upd, error: upErr } = await tx.from('acc_receipts').update({
      /* The coercion sits at the write (tests/dateWriteCoercion.test.ts): a
         missing or unreadable date keeps the receipt's own. */
      payer_name: payer, receipt_date: dateOrNull(body.receiptDate) ?? oldDate, bank_account_code: bank, total_sen: totalSen, notes,
    }).eq('company_id', coId).eq('id', receipt.id).neq('status', 'CANCELLED').select('id');
    if (upErr) return c.json({ error: 'save_failed', reason: upErr.message }, 500);
    if (((upd ?? []) as unknown[]).length === 0) return c.json({ error: 'receipt_cancelled', message: receipt.receipt_number + ' was voided while you were editing it. Reload the page.' }, 409);
    if (body.lines !== undefined || moved.length > 0) {
      await tx.from('acc_receipt_lines').delete().eq('company_id', coId).eq('receipt_id', receipt.id);
      const { error: lineErr } = await tx.from('acc_receipt_lines').insert(lineRows(coId, receipt.id, lines));
      if (lineErr) return c.json({ error: 'save_failed', reason: lineErr.message }, 500);
    }

    /* Before the ledger start the books stay as they were (Conts). */
    if (side.side === 'before') {
      return c.json({ ok: true, reposted: false, receipt: { id: receipt.id, receiptNumber: receipt.receipt_number, totalSen, receiptDate } });
    }

    /* The re-post: contra the entry the old receipt wrote, then book it as it
       now reads — through the one gate, so numbering and the one-active-entry
       rule hold exactly as on the first post. */
    const rev = await reverseJournal(tx, {
      companyId: coId,
      sourceType: 'RCT',
      sourceDocNo: receipt.receipt_number,
      narration: (orig) => `Reversal of ${orig.je_no} — receipt ${receipt.receipt_number} edited`,
      entryDate: oldDate,
    });
    if (!rev.ok) return c.json({ error: 'reverse_failed', status: rev.status, reason: (rev as { reason?: string }).reason ?? rev.status }, 500);
    const ruleLines = receiptRuleLines(bank, payer, receipt.receipt_number, lines, await ownUseOf(tx, coId, lines.map((l) => l.unitId)));
    const r = await postJournal(tx, {
      companyId: coId,
      entryDate: receiptDate,
      sourceType: 'RCT',
      sourceDocNo: receipt.receipt_number,
      narration: `Receipt ${receipt.receipt_number} — ${payer} — edited`,
      lines: ruleLines,
    });
    if (!r.ok) return c.json({ error: 'post_failed', status: r.status, reason: (r as { reason?: string }).reason ?? r.status }, 500);
    try { await saveRents(tx, coId, receipt.receipt_number, plannedRents(receipt.receipt_number, receiptDate, lines)); }
    catch (e) { return c.json({ error: 'post_failed', reason: (e as Error).message }, 500); }
    staysAfter(c, coId);
    return c.json({ ok: true, reposted: true, jeNo: r.jeNo, receipt: { id: receipt.id, receiptNumber: receipt.receipt_number, totalSen, receiptDate }, ...(moved.length ? { moved } : {}) });
  });
};

/* ── Router ───────────────────────────────────────────────────────────────── */

export const receipts = new Hono();
/* The SCM bridge is PER ROUTER (scm/index.ts mounts no global one): it stashes
   the real caller as houzsUser — what hasHouzsPerm reads — and hands out the
   service client. This router shipped without it and GET /receipts answered 500 to everyone. See docs/bugs/0648; tests/scmRouterBridge.test.ts pins it. */
receipts.use('*', supabaseAuth);
receipts.get('/', listReceiptsHandler);
receipts.post('/', createReceiptHandler);
receipts.post('/:id/void', voidReceiptHandler);
receipts.get('/:id', getReceiptHandler);
receipts.patch('/:id', updateReceiptHandler);
