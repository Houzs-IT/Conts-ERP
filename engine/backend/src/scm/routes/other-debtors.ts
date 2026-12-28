// ----------------------------------------------------------------------------
// Other Debtors — the counterparty registry and its two documents.
//
// The owner's design, confirmed line by line (2026-09-03): other debtor 主要
// 就是我会开 bill 其他和生意性质没有关系的人或公司收回钱. So:
//
//   · a REGISTRY of counterparties (name/phone/notes) — 因为 other debtor
//     需要填他们的资料, and 照理 chart of account 只能维护其他的: the GL
//     keeps ONE control (305-0000, role AR_OTHER) and never a per-party
//     sub-account;
//   · a DEBTOR BILL that posts DIRECTLY (his call: bill 直接过账) —
//     Dr AR_OTHER / Cr each line's own account (我开 bill 时决定 account
//     就行了), source ODB;
//   · a RECEIPT that walks the SAME FOUR LAYERS as the PV (就收款就好):
//     Draft → Prepared → Checked → Approved, approve posts Dr bank /
//     Cr AR_OTHER (source ODR) and knocks the ticked bills off, partial
//     included (确定到时也可以 partial), the exact AP-Payment shape.
//
// Receipts land in Daily Bank for free: the posted ODR debits a money
// account, and Daily Bank reads the GL. Permission keys are the PV family's
// on purpose — the same people prepare, check and approve money documents:
// create/write raise and prepare, scm.payment_voucher.check checks,
// scm.payment_voucher.approve approves-and-posts, cancel cancels bills.
//
// Handlers exported bare for the vitest harness (accounting-chart precedent).
// ----------------------------------------------------------------------------

import { resolveLinesSub } from '../../conts/sub-departments';
import { Hono } from 'hono';
import { runScmPgCommand } from '../lib/pg-supabase-transaction';
import { ledgerEditSide } from '../../acc/ledger-settings';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { supabaseAuth } from '../middleware/auth';
import { activeCompanyId, companyDocPrefix, requireActiveCompanyId, scopeToCompany } from '../lib/companyScope';
import { docMonthTag, mintMonthlyDocNo } from '../lib/doc-no';
import { todayMyt } from '../lib/my-time';
import { postJournal, reverseJournal } from '../../acc/engine';
import { dateOrNull } from '../lib/date-coerce';
import { DEFAULT_DEPARTMENT, isDepartment, resolveRoles, settlementDepartments, splitByDepartment, type Department, type RuleLine } from '../../acc/rules';
import { requireLeafAccount } from './accounting-chart';
import { fmtSen } from '../shared/format';

type Row = Record<string, any>;

const now = () => new Date().toISOString();

/* The party's data as the supplier master carries it (owner 2026-09-21: 他要填的
   资料就和 supplier 的一样): identity, contact and the structured address the
   printed invoice's BILL TO reads — body key → column, the columns named as
   scm.suppliers names them. A blank is stored as NULL. */
export const DEBTOR_PARTY_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ['tinNumber', 'tin_number'], ['businessRegNo', 'business_reg_no'], ['contactPerson', 'contact_person'], ['attention', 'attention'],
  ['email', 'email'], ['phone2', 'phone2'], ['mobile', 'mobile'], ['whatsappNumber', 'whatsapp_number'], ['fax', 'fax'],
  ['address1', 'address1'], ['address2', 'address2'], ['address3', 'address3'], ['address4', 'address4'],
  ['city', 'city'], ['postcode', 'postcode'], ['state', 'state'], ['country', 'country'],
];
const DEBTOR_PARTY_COLS = DEBTOR_PARTY_FIELDS.map(([, col]) => col).join(', ');
const partyText = (v: unknown): string | null => { const s = String(v ?? '').trim(); return s ? s : null; };
/** Every party column from a create body — absent and blank alike are NULL. */
const partyColumns = (body: Row): Row => Object.fromEntries(DEBTOR_PARTY_FIELDS.map(([key, col]) => [col, partyText(body[key])]));

/* Same door as the PV's Paid From: the receiving account must BE money. */
const requireMoneyIn = async (c: any, code: string): Promise<Response | null> => {
  const sb = c.get('supabase');
  const coId = activeCompanyId(c);
  const { data, error } = await sb.from('accounts')
    .select('acc_money, is_active')
    .eq('company_id', coId).eq('account_code', code).maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const a = data as { acc_money?: boolean; is_active?: boolean } | null;
  if (!a || a.is_active !== true || a.acc_money !== true) {
    return c.json({ error: 'not_a_money_account', message: `${code} is not an active bank or cash account. Choose a bank or cash account for the receipt.` }, 400);
  }
  return null;
};

const loadDebtor = async (c: any, id: string): Promise<{ debtor: Row } | { resp: Response }> => {
  const sb = c.get('supabase');
  const { data, error } = await scopeToCompany(
    sb.from('acc_debtors').select(`id, company_id, name, phone, notes, is_active, ${DEBTOR_PARTY_COLS}`).eq('id', id), c,
  ).maybeSingle();
  if (error) return { resp: c.json({ error: 'load_failed', reason: error.message }, 500) };
  if (!data) return { resp: c.json({ error: 'not_found' }, 404) };
  return { debtor: data as Row };
};

/* ── Registry ─────────────────────────────────────────────────────────────── */

export const listDebtorsHandler = async (c: any): Promise<Response> => {
  const sb = c.get('supabase');
  const { data: debtors, error } = await scopeToCompany(
    sb.from('acc_debtors').select(`id, name, phone, notes, is_active, created_at, ${DEBTOR_PARTY_COLS}`), c,
  ).order('name');
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const { data: bills, error: bErr } = await scopeToCompany(
    sb.from('acc_debtor_bills').select('debtor_id, total_sen, received_sen, status'), c,
  );
  if (bErr) return c.json({ error: 'load_failed', reason: bErr.message }, 500);
  const outstanding = new Map<string, number>();
  for (const b of (bills ?? []) as Row[]) {
    if (b.status === 'CANCELLED') continue;
    outstanding.set(b.debtor_id, (outstanding.get(b.debtor_id) ?? 0) + Number(b.total_sen) - Number(b.received_sen ?? 0));
  }
  return c.json({
    debtors: ((debtors ?? []) as Row[]).map((d) => ({ ...d, outstanding_sen: outstanding.get(d.id) ?? 0 })),
  });
};

export const createDebtorHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.create')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const name = String(body.name ?? '').trim();
  if (!name) return c.json({ error: 'name_required' }, 400);
  const sb = c.get('supabase');
  const { data, error } = await sb.from('acc_debtors').insert({
    company_id: activeCompanyId(c),
    name,
    phone: body.phone ? String(body.phone).trim() : null,
    notes: body.notes ? String(body.notes).trim() : null,
    ...partyColumns(body),
    created_by: String(c.get('user')?.id ?? ''),
  }).select('id, name').single();
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true, debtor: data }, 201);
};

export const updateDebtorHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const found = await loadDebtor(c, c.req.param('id'));
  if ('resp' in found) return found.resp;
  const patch: Row = {};
  if (body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name) return c.json({ error: 'name_required' }, 400);
    patch.name = name;
  }
  if (body.phone !== undefined) patch.phone = body.phone ? String(body.phone).trim() : null;
  if (body.notes !== undefined) patch.notes = body.notes ? String(body.notes).trim() : null;
  for (const [key, col] of DEBTOR_PARTY_FIELDS) if (body[key] !== undefined) patch[col] = partyText(body[key]);
  if (body.isActive !== undefined) patch.is_active = body.isActive === true;
  if (Object.keys(patch).length === 0) return c.json({ error: 'nothing_to_change' }, 400);
  const sb = c.get('supabase');
  const { error } = await sb.from('acc_debtors').update(patch).eq('company_id', found.debtor.company_id).eq('id', found.debtor.id);
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true });
};

export const debtorDetailHandler = async (c: any): Promise<Response> => {
  const found = await loadDebtor(c, c.req.param('id'));
  if ('resp' in found) return found.resp;
  const sb = c.get('supabase');
  const [bills, receipts] = await Promise.all([
    scopeToCompany(sb.from('acc_debtor_bills')
      .select('id, bill_number, bill_date, total_sen, received_sen, status, notes, created_at')
      .eq('debtor_id', found.debtor.id), c).order('bill_number'),
    scopeToCompany(sb.from('acc_debtor_receipts')
      .select('id, receipt_number, receipt_date, bank_account_code, total_sen, status, submitted_at, submitted_by, checked_at, checked_by, approved_at, approved_by, posted_at, notes, created_at')
      .eq('debtor_id', found.debtor.id), c).order('receipt_number'),
  ]);
  if (bills.error) return c.json({ error: 'load_failed', reason: bills.error.message }, 500);
  if (receipts.error) return c.json({ error: 'load_failed', reason: receipts.error.message }, 500);
  /* Each bill's lines ride along (2026-09-06): Edit and Copy start from them. */
  const billRows = (bills.data ?? []) as Row[];
  const byBill = new Map<string, Row[]>();
  if (billRows.length > 0) {
    const { data: lineRows, error: lErr } = await scopeToCompany(
      sb.from('acc_debtor_bill_lines').select('id, bill_id, line_no, description, credit_account_code, amount_sen, department').in('bill_id', billRows.map((b) => b.id)), c,
    ).order('line_no');
    if (lErr) return c.json({ error: 'load_failed', reason: lErr.message }, 500);
    for (const l of (lineRows ?? []) as Row[]) {
      const k = String(l.bill_id);
      byBill.set(k, [...(byBill.get(k) ?? []), l]);
    }
  }
  return c.json({ debtor: found.debtor, bills: billRows.map((b) => ({ ...b, lines: byBill.get(String(b.id)) ?? [] })), receipts: receipts.data ?? [] });
};

/* ── Debtor Bill — posts directly (the owner: bill 直接过账) ───────────────── */

/** A MONEY line names a credit account and a positive sen; a TEXT line (code
    null, amount 0) carries a description alone — it prints, books nothing. */
/* Conts: each line's department (finance phase 1, spec 3.5); none is Supply chain. */
type BillLine = { description: string | null; code: string | null; amountSen: number; department: Department; subDepartmentId?: string | null };

/** Each line's sub-department (SOP 1.1; chew 4 Nov 2026): a named one sets the line's department. Null = all good. */
async function billSubRefusal(c: any, companyId: number, lines: BillLine[], raw: unknown, saved: ReadonlyArray<string | null> = []): Promise<Response | null> {
  const r = await resolveLinesSub(c.get('supabase'), companyId, Array.isArray(raw) ? raw : [], saved);
  if (!r.ok) return c.json({ error: r.error, message: r.message }, r.status);
  r.lines.forEach((s, i) => { if (s && lines[i] && lines[i]!.code !== null) { lines[i]!.department = s.department; lines[i]!.subDepartmentId = s.subDepartmentId; } });
  return null;
}
const isMoneyLine = (l: BillLine): l is BillLine & { code: string } => l.code !== null;

/** 1–50 lines: money lines (an account and a positive integer sen) and text
    lines (owner 2026-09-21: 有一些我只想放 description 罢了 — a description, no
    account, no amount). At least one money line. The one parser behind
    raising a bill and editing one. */
function buildBillLines(raw: unknown): { lines: BillLine[]; total: number } | { error: string; message: string } {
  const rawLines = Array.isArray(raw) ? raw : [];
  if (rawLines.length === 0 || rawLines.length > 50) {
    return { error: 'lines_required', message: 'A bill needs between 1 and 50 entries.' };
  }
  const lines: BillLine[] = [];
  for (const line of rawLines) {
    const code = String(line?.creditAccountCode ?? '').trim();
    const description = line?.description ? String(line.description).trim() : '';
    const blankAmount = line?.amountSen === undefined || line?.amountSen === null || line?.amountSen === '';
    const amount = blankAmount ? 0 : Number(line?.amountSen);
    if (!code && amount === 0) {
      if (!description) return { error: 'bad_line', message: 'One of the entries is empty. Type a description or remove it.' };
      lines.push({ description, code: null, amountSen: 0, department: DEFAULT_DEPARTMENT });
      continue;
    }
    if (!code) return { error: 'bad_line', message: `${description || 'One of the entries'} has no account. Choose an account.` };
    if (!Number.isInteger(amount) || amount <= 0) {
      return { error: 'bad_line', message: `Account ${code} has no amount. Enter an amount above 0.` };
    }
    if (line?.department != null && !isDepartment(line.department)) {
      return { error: 'bad_line', message: `Choose a department for account ${code}: Rental, Renovation or Shared.` };
    }
    lines.push({ description: description || null, code, amountSen: amount, department: isDepartment(line?.department) ? line.department : DEFAULT_DEPARTMENT });
  }
  if (!lines.some(isMoneyLine)) {
    return { error: 'lines_required', message: 'A bill needs at least one entry with an account and an amount. Text-only entries are not enough.' };
  }
  return { lines, total: lines.reduce((s, l) => s + l.amountSen, 0) };
}

/** The ODB entry for a bill: Dr the other-debtor control, Cr each line its own account — the same shape on first
    post and on re-post. Conts: the control is debited per department (one line when the bill has one), so each
    department balances. */
function debtorBillRuleLines(roles: { AR_OTHER: string }, debtorName: string, billNumber: string, lines: BillLine[]): RuleLine[] {
  const money = lines.filter(isMoneyLine);
  return [
    ...splitByDepartment(money.map((l) => ({ department: l.department, sen: l.amountSen }))).map((part) => ({
      accountCode: roles.AR_OTHER, debitSen: part.sen, creditSen: 0,
      partyType: 'ODEBTOR', partyCode: null, partyName: debtorName,
      notes: `Other debtor ${debtorName} — ${billNumber}`, department: part.department,
    })),
    ...money.map((l) => ({
      accountCode: l.code, debitSen: 0, creditSen: l.amountSen,
      partyType: null, partyCode: null, partyName: null,
      notes: l.description ?? billNumber, department: l.department, subDepartmentId: l.subDepartmentId ?? null,
    })),
  ];
}

export const createDebtorBillHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.create')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const found = await loadDebtor(c, c.req.param('id'));
  if ('resp' in found) return found.resp;
  if (found.debtor.is_active !== true) return c.json({ error: 'debtor_inactive', message: `${found.debtor.name} is deactivated.` }, 400);

  const built = buildBillLines(body.lines);
  if ('error' in built) return c.json({ error: built.error, message: built.message }, 400);
  const lines = built.lines;
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json({ error: 'no_company', message: 'No company is selected. Choose a company and try again.' }, 409);
  const coId = co.companyId;
  const badSub = await billSubRefusal(c, coId, lines, body.lines);
  if (badSub) return badSub;
  /* Each credit line takes only ordinary LEAVES — the same door the PV's
     debit walks: headers refuse (父户不记账), controls refuse (由模块过账). */
  for (const code of [...new Set(lines.filter(isMoneyLine).map((l) => l.code))]) {
    const leafErr = await requireLeafAccount(c, coId, code);
    if (leafErr) return leafErr;
  }
  const billDate = dateOrNull(body.billDate) ?? todayMyt();
  const totalSen = lines.reduce((s, l) => s + l.amountSen, 0);

  const sb = c.get('supabase');
  const billNumber = await mintMonthlyDocNo(sb, 'acc_debtor_bills', 'bill_number', `${companyDocPrefix(c)}ODB-${docMonthTag(billDate)}`);
  const { data: bill, error: insErr } = await sb.from('acc_debtor_bills').insert({
    company_id: coId,
    bill_number: billNumber,
    debtor_id: found.debtor.id,
    bill_date: billDate,
    total_sen: totalSen,
    received_sen: 0,
    status: 'POSTED',
    notes: body.notes ? String(body.notes).trim() : null,
    created_by: String(c.get('user')?.id ?? ''),
  }).select('id, bill_number').single();
  if (insErr || !bill) return c.json({ error: 'save_failed', reason: insErr?.message ?? 'insert returned nothing' }, 500);

  const { error: lineErr } = await sb.from('acc_debtor_bill_lines').insert(lines.map((l, i) => ({
    company_id: coId,
    bill_id: bill.id,
    line_no: i + 1,
    description: l.description,
    credit_account_code: l.code,
    amount_sen: l.amountSen,
    department: l.department,
    ...(l.subDepartmentId ? { sub_department_id: l.subDepartmentId } : {}),
  })));
  if (lineErr) {
    await sb.from('acc_debtor_bills').delete().eq('company_id', coId).eq('id', bill.id);
    return c.json({ error: 'save_failed', reason: lineErr.message }, 500);
  }

  const roles = await resolveRoles(sb, coId);
  const ruleLines = debtorBillRuleLines(roles, String(found.debtor.name), String(bill.bill_number), lines);
  const r = await postJournal(sb, {
    companyId: coId,
    entryDate: billDate,
    sourceType: 'ODB',
    sourceDocNo: bill.bill_number,
    narration: `Debtor bill ${bill.bill_number} — ${found.debtor.name}`,
    lines: ruleLines,
  });
  if (!r.ok) {
    /* The bill does not exist without its journal — direct-post means BOTH. */
    await sb.from('acc_debtor_bill_lines').delete().eq('company_id', coId).eq('bill_id', bill.id);
    await sb.from('acc_debtor_bills').delete().eq('company_id', coId).eq('id', bill.id);
    return c.json({ error: 'post_failed', reason: (r as { reason?: string }).reason ?? r.status }, 500);
  }
  return c.json({ ok: true, bill: { id: bill.id, billNumber: bill.bill_number, totalSen } }, 201);
};

/* ── PATCH /bills/:billId — every field may change (owner 2026-09-06: edit
   这个不能全部都设成可以改吗 — the same rule the AP invoice got). A debtor bill
   is on the books the moment it exists, so an edit RE-POSTS: the old ODB
   entry gets its contra dated as the old bill was, a fresh entry books the
   bill as saved. Money already received caps the new total; a cancelled bill
   is left alone; the debtor stays — a bill belongs to its debtor. */
export const updateDebtorBillHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write') && !hasHouzsPerm(c, 'scm.payment_voucher.create')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const sb = c.get('supabase');
  const { data: billRaw, error } = await scopeToCompany(
    sb.from('acc_debtor_bills').select('id, bill_number, debtor_id, bill_date, total_sen, received_sen, status, notes, company_id').eq('id', c.req.param('billId')), c,
  ).maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!billRaw) return c.json({ error: 'not_found' }, 404);
  const bill = billRaw as Row;
  if (bill.status === 'CANCELLED') return c.json({ error: 'cancelled', message: `${bill.bill_number} is cancelled. Raise a new bill instead.` }, 409);
  /* Snapshot before the update — a client handing out live row references
     (the test fake does) would otherwise show the edited date to the contra. */
  const oldDate = String(bill.bill_date);
  const billNumber = String(bill.bill_number);
  const coId = Number(bill.company_id);
  const received = Number(bill.received_sen ?? 0);
  const found = await loadDebtor(c, String(bill.debtor_id));
  if ('resp' in found) return found.resp;

  let rebuilt: { lines: BillLine[]; total: number } | null = null;
  if (body.lines !== undefined) {
    const built = buildBillLines(body.lines);
    if ('error' in built) return c.json({ error: built.error, message: built.message }, 400);
    if (built.total < received) {
      return c.json({ error: 'total_below_received', message: `${billNumber} already has ${fmtSen(received)} received against it. The total cannot be lower than that.` }, 409);
    }
    for (const code of [...new Set(built.lines.filter(isMoneyLine).map((l) => l.code))]) {
      const leafErr = await requireLeafAccount(c, coId, code);
      if (leafErr) return leafErr;
    }
    const { data: hadSubs } = await sb.from('acc_debtor_bill_lines').select('line_no, sub_department_id').eq('company_id', coId).eq('bill_id', bill.id).order('line_no');
    const badSub = await billSubRefusal(c, coId, built.lines, body.lines, ((hadSubs ?? []) as Array<{ sub_department_id?: string | null }>).map((h) => h.sub_department_id ?? null));
    if (badSub) return badSub;
    rebuilt = built;
  }
  /* A blank or absent date keeps the old one — through the shared coercion, so
     an unfilled <input type="date"> ("") never reaches the DATE column. */
  const billDate = dateOrNull(body.billDate) ?? oldDate;
  const notes = body.notes !== undefined ? (body.notes ? String(body.notes).trim() : null) : (bill.notes ?? null);

  /* Not moved across the ledger start; before it, the books stay (Conts). */
  const side = await ledgerEditSide(sb, coId, oldDate.slice(0, 10), billDate.slice(0, 10));
  if (!side.ok) return c.json({ error: 'load_failed', reason: side.error }, 500);
  if (side.side === 'across') return c.json({ error: side.message }, 409);

  /* D3/D4 (#1126): the lines, the header and the ledger re-post commit together or not at all. Before, a failure
     between them left new lines under an old journal (or no journal), and a retry could not tell what had landed. */
  return runScmPgCommand(c, async (tx) => {
    if (rebuilt) {
      const { error: delErr } = await tx.from('acc_debtor_bill_lines').delete().eq('company_id', coId).eq('bill_id', bill.id);
      if (delErr) return c.json({ error: 'save_failed', reason: delErr.message }, 500);
      const { error: lineErr } = await tx.from('acc_debtor_bill_lines').insert(rebuilt.lines.map((l, i) => ({
        company_id: coId, bill_id: bill.id, line_no: i + 1,
        description: l.description, credit_account_code: l.code, amount_sen: l.amountSen, department: l.department,
        ...(l.subDepartmentId ? { sub_department_id: l.subDepartmentId } : {}),
      })));
      if (lineErr) return c.json({ error: 'save_failed', reason: lineErr.message }, 500);
    }
    const totalSen = rebuilt ? rebuilt.total : Number(bill.total_sen ?? 0);
    /* The status follows the new total (D3): a bill cut down to what was already received is PAID, one raised above
       it owes again. Compare-and-set on received_sen and status: a receipt or a cancel that landed since the page
       loaded makes the edit refuse instead of writing over it. */
    const nextStatus = received > 0 && received >= totalSen ? 'PAID' : 'POSTED';
    const { data: upd, error: upErr } = await tx.from('acc_debtor_bills')
      .update({ bill_date: billDate, notes, total_sen: totalSen, status: nextStatus })
      .eq('company_id', coId).eq('id', bill.id).eq('received_sen', received).neq('status', 'CANCELLED')
      .select('id');
    if (upErr) return c.json({ error: 'save_failed', reason: upErr.message }, 500);
    if (((upd ?? []) as unknown[]).length === 0) {
      return c.json({ error: 'changed', message: `${billNumber} was changed while you were editing it (money received, or cancelled). Reload the page and try again.` }, 409);
    }
    if (side.side === 'before') return c.json({ ok: true, bill: { id: bill.id, billNumber, totalSen }, reposted: false });

    /* The re-post: contra the entry the old bill wrote, then book the bill as
       it now reads — through the one gate. */
    const rev = await reverseJournal(tx, {
      companyId: coId,
      sourceType: 'ODB',
      sourceDocNo: billNumber,
      narration: (orig) => `Edit debtor bill ${billNumber} — voids ${orig.je_no}`,
      entryDate: oldDate,
    });
    if (!rev.ok) return c.json({ error: 'reverse_failed', reason: (rev as { reason?: string }).reason ?? rev.status }, 500);
    let lines: BillLine[];
    if (rebuilt) lines = rebuilt.lines;
    else {
      const { data: rows, error: lErr } = await scopeToCompany(
        tx.from('acc_debtor_bill_lines').select('line_no, description, credit_account_code, amount_sen, department, sub_department_id').eq('bill_id', bill.id), c,
      ).order('line_no');
      if (lErr) return c.json({ error: 'load_failed', reason: lErr.message }, 500);
      lines = ((rows ?? []) as Row[]).map((l) => ({
        description: l.description ?? null, code: l.credit_account_code ? String(l.credit_account_code) : null, amountSen: Number(l.amount_sen),
        department: isDepartment(l.department) ? l.department : DEFAULT_DEPARTMENT, subDepartmentId: l.sub_department_id ?? null,
      }));
    }
    const roles = await resolveRoles(tx, coId);
    const r = await postJournal(tx, {
      companyId: coId,
      entryDate: billDate,
      sourceType: 'ODB',
      sourceDocNo: billNumber,
      narration: `Debtor bill ${billNumber} — ${found.debtor.name} — edited`,
      lines: debtorBillRuleLines(roles, String(found.debtor.name), billNumber, lines),
    });
    if (!r.ok) return c.json({ error: 'post_failed', reason: (r as { reason?: string }).reason ?? r.status }, 500);
    return c.json({ ok: true, bill: { id: bill.id, billNumber, totalSen }, reposted: true, jeNo: r.jeNo });
  });
};

export const cancelDebtorBillHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.cancel')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const sb = c.get('supabase');
  const { data: bill, error } = await scopeToCompany(
    sb.from('acc_debtor_bills').select('id, bill_number, status, received_sen, company_id').eq('id', c.req.param('billId')), c,
  ).maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!bill) return c.json({ error: 'not_found' }, 404);
  if (bill.status === 'CANCELLED') return c.json({ error: 'already_cancelled' }, 409);
  if (Number(bill.received_sen ?? 0) > 0) {
    return c.json({ error: 'bill_has_receipts', message: 'Money was already received against this bill, so it cannot be cancelled. Cancel the receipt first.' }, 409);
  }
  const rev = await reverseJournal(sb, {
    companyId: bill.company_id,
    sourceType: 'ODB',
    sourceDocNo: bill.bill_number,
    narration: (orig) => `Cancel debtor bill ${bill.bill_number} — voids ${orig.je_no}`,
  });
  if (!rev.ok) return c.json({ error: 'reverse_failed', reason: (rev as { reason?: string }).reason ?? rev.status }, 500);
  const { error: upErr } = await sb.from('acc_debtor_bills').update({ status: 'CANCELLED' }).eq('company_id', bill.company_id).eq('id', bill.id);
  if (upErr) return c.json({ error: 'save_failed', reason: upErr.message }, 500);
  return c.json({ ok: true });
};

/* ── Receipt — the owner's four layers, then Dr bank / Cr AR_OTHER ────────── */

export const createDebtorReceiptHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.create')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const found = await loadDebtor(c, c.req.param('id'));
  if ('resp' in found) return found.resp;

  const bank = String(body.bankAccountCode ?? '').trim();
  if (!bank) return c.json({ error: 'bank_required' }, 400);
  const moneyErr = await requireMoneyIn(c, bank);
  if (moneyErr) return moneyErr;

  const rawAllocs = Array.isArray(body.allocations) ? body.allocations : [];
  if (rawAllocs.length === 0) return c.json({ error: 'allocations_required', message: 'Tick at least one bill.' }, 400);
  const allocs: Array<{ billId: string; amountSen: number }> = [];
  for (const [i, a] of rawAllocs.entries()) {
    const billId = String(a?.billId ?? '').trim();
    const amount = Number(a?.amountSen);
    if (!billId || !Number.isInteger(amount) || amount <= 0) {
      return c.json({ error: 'bad_allocation', message: `Allocation ${i + 1} needs a bill and an amount greater than zero.` }, 400);
    }
    allocs.push({ billId, amountSen: amount });
  }
  const sb = c.get('supabase');
  const coId = activeCompanyId(c);
  const { data: bills, error: bErr } = await scopeToCompany(
    sb.from('acc_debtor_bills').select('id, debtor_id, status, total_sen, received_sen').in('id', allocs.map((a) => a.billId)), c,
  );
  if (bErr) return c.json({ error: 'load_failed', reason: bErr.message }, 500);
  const byId = new Map(((bills ?? []) as Row[]).map((b) => [b.id, b]));
  for (const a of allocs) {
    const b = byId.get(a.billId);
    if (!b || b.debtor_id !== found.debtor.id) {
      return c.json({ error: 'bad_allocation', message: 'One of the ticked bills does not belong to this debtor. Untick it and try again.' }, 400);
    }
    if (b.status === 'CANCELLED') return c.json({ error: 'bad_allocation', message: 'A cancelled bill cannot receive money. Untick it and try again.' }, 400);
    const outstanding = Number(b.total_sen) - Number(b.received_sen ?? 0);
    if (a.amountSen > outstanding) {
      return c.json({ error: 'over_allocation', message: `That bill has only ${fmtSen(outstanding)} outstanding. Lower the amount.` }, 400);
    }
  }
  const totalSen = allocs.reduce((s, a) => s + a.amountSen, 0);
  const receiptDate = dateOrNull(body.receiptDate) ?? todayMyt();
  /* 录入即过账 from the Receipts page (owner 2026-09-08: 用这个方式 — the
     Other Debtor's money is received where every other ringgit in is, and
     posts on Post like a sundry receipt). The four layers stay the Other
     Debtors page's own door; this one stamps all three marks with the same
     hand and posts in the same call. */
  const postNow = body.postNow === true;

  const receiptNumber = await mintMonthlyDocNo(sb, 'acc_debtor_receipts', 'receipt_number', `${companyDocPrefix(c)}ODR-${docMonthTag(receiptDate)}`);
  const { data: receipt, error: insErr } = await sb.from('acc_debtor_receipts').insert({
    company_id: coId,
    receipt_number: receiptNumber,
    debtor_id: found.debtor.id,
    receipt_date: receiptDate,
    bank_account_code: bank,
    total_sen: totalSen,
    status: 'DRAFT',
    notes: body.notes ? String(body.notes).trim() : null,
    created_by: String(c.get('user')?.id ?? ''),
  }).select('id, receipt_number').single();
  if (insErr || !receipt) return c.json({ error: 'save_failed', reason: insErr?.message ?? 'insert returned nothing' }, 500);
  const { error: aErr } = await sb.from('acc_debtor_receipt_allocations').insert(allocs.map((a) => ({
    company_id: coId, receipt_id: receipt.id, bill_id: a.billId, amount_sen: a.amountSen,
  })));
  if (aErr) {
    await sb.from('acc_debtor_receipts').delete().eq('company_id', coId).eq('id', receipt.id);
    return c.json({ error: 'save_failed', reason: aErr.message }, 500);
  }
  const made = { id: receipt.id, receiptNumber: receipt.receipt_number, totalSen };
  if (!postNow) return c.json({ ok: true, receipt: made }, 201);
  if (coId == null) return c.json({ error: 'no_company', message: 'No company is selected. Choose a company and try again.', receipt: made }, 409);

  const s = stamp(c);
  const { error: markErr } = await sb.from('acc_debtor_receipts').update({
    submitted_at: s.at, submitted_by: s.by, checked_at: s.at, checked_by: s.by, approved_at: s.at, approved_by: s.by,
  }).eq('company_id', coId).eq('id', receipt.id);
  if (markErr) return c.json({ error: 'save_failed', reason: markErr.message, receipt: made }, 500);
  const { data: fresh, error: freshErr } = await sb.from('acc_debtor_receipts').select('*').eq('company_id', coId).eq('id', receipt.id).maybeSingle();
  if (freshErr || !fresh) return c.json({ error: 'load_failed', reason: freshErr?.message ?? 'receipt vanished', receipt: made }, 500);
  /* A failure past this point leaves a stamped DRAFT the Other Debtors page
     can re-approve (resume), so the number and the allocations are not lost. */
  const posted = await postDebtorReceiptAtomic(c, coId, fresh as Row);
  if ('resp' in posted) return posted.resp;
  return c.json({ ok: true, receipt: made, posted: true, jeNo: posted.jeNo }, 201);
};

const loadReceipt = async (c: any): Promise<{ receipt: Row } | { resp: Response }> => {
  const sb = c.get('supabase');
  const { data, error } = await scopeToCompany(
    sb.from('acc_debtor_receipts').select('*').eq('id', c.req.param('receiptId')), c,
  ).maybeSingle();
  if (error) return { resp: c.json({ error: 'load_failed', reason: error.message }, 500) };
  if (!data) return { resp: c.json({ error: 'not_found' }, 404) };
  return { receipt: data as Row };
};

const stamp = (c: any) => ({ at: now(), by: String(c.get('user')?.id ?? '') });

export const submitDebtorReceiptHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const found = await loadReceipt(c);
  if ('resp' in found) return found.resp;
  const r = found.receipt;
  if (r.status !== 'DRAFT') return c.json({ error: 'not_editable' }, 409);
  if (r.submitted_at) return c.json({ error: 'already_prepared' }, 409);
  const s = stamp(c);
  const { error } = await c.get('supabase').from('acc_debtor_receipts')
    .update({ submitted_at: s.at, submitted_by: s.by }).eq('company_id', r.company_id).eq('id', r.id);
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true });
};

export const withdrawDebtorReceiptHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.write')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const found = await loadReceipt(c);
  if ('resp' in found) return found.resp;
  const r = found.receipt;
  if (!r.submitted_at || r.checked_at) return c.json({ error: 'not_withdrawable', message: 'Only a prepared receipt that has not been checked can be withdrawn.' }, 409);
  const { error } = await c.get('supabase').from('acc_debtor_receipts')
    .update({ submitted_at: null, submitted_by: null }).eq('company_id', r.company_id).eq('id', r.id);
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true });
};

export const checkDebtorReceiptHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.check')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const found = await loadReceipt(c);
  if ('resp' in found) return found.resp;
  const r = found.receipt;
  if (r.status !== 'DRAFT' || !r.submitted_at) return c.json({ error: 'not_checkable', message: 'Prepare the receipt first.' }, 409);
  if (r.checked_at) return c.json({ error: 'already_checked' }, 409);
  const s = stamp(c);
  const { error } = await c.get('supabase').from('acc_debtor_receipts')
    .update({ checked_at: s.at, checked_by: s.by }).eq('company_id', r.company_id).eq('id', r.id);
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true });
};

export const rejectDebtorReceiptHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.check') && !hasHouzsPerm(c, 'scm.payment_voucher.approve')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  let body: any = {};
  try { body = await c.req.json(); } catch { /* note is optional */ }
  const found = await loadReceipt(c);
  if ('resp' in found) return found.resp;
  const r = found.receipt;
  if (r.status !== 'DRAFT' || !r.submitted_at) return c.json({ error: 'not_rejectable' }, 409);
  if (r.approved_at) return c.json({ error: 'already_approved' }, 409);
  /* 一律退回 Draft (the owner's PV rule, reused verbatim): every mark clears. */
  const note = body?.note ? String(body.note).trim() : '';
  const { error } = await c.get('supabase').from('acc_debtor_receipts').update({
    submitted_at: null, submitted_by: null, checked_at: null, checked_by: null,
    notes: note ? `${r.notes ? `${r.notes}\n` : ''}[rejected] ${note}` : r.notes,
  }).eq('company_id', r.company_id).eq('id', r.id);
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true });
};

export const approveDebtorReceiptHandler = async (c: any): Promise<Response> => {
  if (!hasHouzsPerm(c, 'scm.payment_voucher.approve')) {
    return c.json({ error: "You don't have permission to do that." }, 403);
  }
  const found = await loadReceipt(c);
  if ('resp' in found) return found.resp;
  const r = found.receipt;
  if (r.status === 'CANCELLED') return c.json({ error: 'cancelled' }, 409);
  if (r.status === 'POSTED') return c.json({ error: 'already_posted' }, 409);
  if (!r.checked_at) return c.json({ error: 'not_approvable', message: 'Check the receipt first.' }, 409);
  const sb = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json({ error: 'no_company', message: 'No company is selected. Choose a company and try again.' }, 409);
  const coId = co.companyId;

  /* Approve stamps once; a resume after a died post never rewrites the stamp
     (the PV's 0343 rule, reused). */
  if (!r.approved_at) {
    const s = stamp(c);
    const { error } = await sb.from('acc_debtor_receipts')
      .update({ approved_at: s.at, approved_by: s.by }).eq('company_id', r.company_id).eq('id', r.id);
    if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  }
  const posted = await postDebtorReceiptAtomic(c, coId, r);
  if ('resp' in posted) return posted.resp;
  return c.json({ ok: true, jeNo: posted.jeNo });
};

/** The departments a debtor receipt falls in: its allocations spread over the settled bills' money lines. */
async function receiptDepartments(sb: Parameters<typeof postJournal>[0], coId: number, r: Row): Promise<{ departments: Array<{ department: Department; sen: number }> } | { resp: string }> {
  const { data: allocs, error: aErr } = await sb.from('acc_debtor_receipt_allocations')
    .select('bill_id, amount_sen').eq('company_id', coId).eq('receipt_id', r.id);
  if (aErr) return { resp: aErr.message };
  const billIds = [...new Set(((allocs ?? []) as Row[]).map((a) => String(a.bill_id)))];
  const linesByBill = new Map<string, Array<{ department: Department; sen: number }>>();
  if (billIds.length > 0) {
    const { data: rows, error: lErr } = await sb.from('acc_debtor_bill_lines')
      .select('bill_id, credit_account_code, amount_sen, department').eq('company_id', coId).in('bill_id', billIds);
    if (lErr) return { resp: lErr.message };
    for (const l of (rows ?? []) as Row[]) {
      if (!l.credit_account_code) continue;
      const at = linesByBill.get(String(l.bill_id)) ?? [];
      at.push({ department: isDepartment(l.department) ? l.department : DEFAULT_DEPARTMENT, sen: Number(l.amount_sen ?? 0) });
      linesByBill.set(String(l.bill_id), at);
    }
  }
  const bills = ((allocs ?? []) as Row[]).map((a) => ({ sen: Number(a.amount_sen ?? 0), lines: linesByBill.get(String(a.bill_id)) ?? [] }));
  return { departments: settlementDepartments(Number(r.total_sen ?? 0), bills) };
}

/* The posting itself — Dr bank / Cr AR_OTHER (source ODR), then the ticked
   bills knocked off — shared by the fourth layer's Approve and by the
   Receipts page's post-now door, so both book the identical entry. */
const postDebtorReceipt = async (c: any, sb: any, coId: number, r: Row): Promise<{ jeNo: string } | { resp: Response }> => {
  /* D3 (#1126): claimed FIRST, compare-and-set, inside the caller's transaction (postDebtorReceiptAtomic). A double
     click or a retry waits on this row and then finds it POSTED, so the bills are never knocked off twice; and a
     failure further down rolls the claim back with everything else. */
  const { data: claimed, error: claimErr } = await sb.from('acc_debtor_receipts')
    .update({ status: 'POSTED', posted_at: now() })
    .eq('company_id', coId).eq('id', r.id).neq('status', 'POSTED').neq('status', 'CANCELLED')
    .select('id');
  if (claimErr) return { resp: c.json({ error: 'save_failed', reason: claimErr.message }, 500) };
  if (((claimed ?? []) as unknown[]).length === 0) {
    return { resp: c.json({ error: 'already_posted', message: `${String(r.receipt_number)} was posted or cancelled a moment ago. Reload.` }, 409) };
  }
  const { data: debtor, error: dErr } = await sb.from('acc_debtors').select('name').eq('company_id', coId).eq('id', r.debtor_id).maybeSingle();
  if (dErr) return { resp: c.json({ error: 'load_failed', reason: dErr.message }, 500) };
  const roles = await resolveRoles(sb, coId);
  /* Conts (spec 3.5): the money and the control are booked in the departments of the bills this receipt settles,
     so each bill's department nets to nothing once it is paid. */
  const parts = await receiptDepartments(sb, coId, r);
  if ('resp' in parts) return { resp: c.json({ error: 'load_failed', reason: parts.resp }, 500) };
  const lines: RuleLine[] = [
    ...parts.departments.map((p) => ({
      accountCode: r.bank_account_code, debitSen: p.sen, creditSen: 0,
      partyType: null, partyCode: null, partyName: null,
      notes: `Receipt ${r.receipt_number}`, department: p.department,
    })),
    ...parts.departments.map((p) => ({
      accountCode: roles.AR_OTHER, debitSen: 0, creditSen: p.sen,
      partyType: 'ODEBTOR', partyCode: null, partyName: (debtor as Row | null)?.name ?? null,
      notes: `Other debtor settlement — ${r.receipt_number}`, department: p.department,
    })),
  ];
  const post = await postJournal(sb, {
    companyId: coId,
    entryDate: r.receipt_date,
    sourceType: 'ODR',
    sourceDocNo: r.receipt_number,
    narration: `Debtor receipt ${r.receipt_number} — ${(debtor as Row | null)?.name ?? ''}`,
    lines,
  });
  if (!post.ok) return { resp: c.json({ error: 'post_failed', reason: (post as { reason?: string }).reason ?? post.status }, 500) };

  /* Knock the ticked bills off — clamped at each bill's outstanding, the
     pv-settle shape (a concurrent receipt may have landed first). */
  const { data: allocs, error: aErr } = await sb.from('acc_debtor_receipt_allocations')
    .select('bill_id, amount_sen').eq('company_id', coId).eq('receipt_id', r.id);
  if (aErr) return { resp: c.json({ error: 'load_failed', reason: aErr.message }, 500) };
  for (const a of (allocs ?? []) as Row[]) {
    const { data: bill, error: billErr } = await sb.from('acc_debtor_bills')
      .select('id, total_sen, received_sen').eq('company_id', coId).eq('id', a.bill_id).maybeSingle();
    /* Fail LOUD: the journal already posted; a bill we cannot read is a
       knock-off we cannot prove — the operator re-approves and it resumes. */
    if (billErr) return { resp: c.json({ error: 'load_failed', reason: billErr.message }, 500) };
    if (!bill) continue;
    const room = Number(bill.total_sen) - Number(bill.received_sen ?? 0);
    const applied = Math.min(room, Number(a.amount_sen));
    if (applied < Number(a.amount_sen)) {
      console.error('[debtor-receipt] allocation exceeded the bill outstanding — clamped:', r.receipt_number, a.bill_id);
    }
    if (applied <= 0) continue;
    const nextReceived = Number(bill.received_sen ?? 0) + applied;
    /* Compare-and-set on what was read: another receipt landing on the same bill meanwhile refuses this one (and
       rolls it back) instead of the second write losing the first one's money. */
    const { data: moved, error: upErr } = await sb.from('acc_debtor_bills').update({
      received_sen: nextReceived,
      status: nextReceived >= Number(bill.total_sen) ? 'PAID' : 'POSTED',
    }).eq('company_id', coId).eq('id', bill.id).eq('received_sen', Number(bill.received_sen ?? 0)).select('id');
    if (upErr) return { resp: c.json({ error: 'save_failed', reason: upErr.message }, 500) };
    if (((moved ?? []) as unknown[]).length === 0) {
      return { resp: c.json({ error: 'changed', message: 'Another receipt just paid a bill this receipt settles. Reload the page and try again.' }, 409) };
    }
  }

  return { jeNo: String((post as Row).jeNo ?? '') };
};

/** postDebtorReceipt in one transaction: the claim, the journal and every bill knock-off commit together or not at
    all (D3, #1126). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Hono context is untyped across this route file, as in every handler above
const postDebtorReceiptAtomic = async (c: any, coId: number, r: Row): Promise<{ jeNo: string } | { resp: Response }> => {
  let jeNo = '';
  const resp = await runScmPgCommand(c, async (tx) => {
    const posted = await postDebtorReceipt(c, tx, coId, r);
    if ('resp' in posted) return posted.resp;
    jeNo = posted.jeNo;
    return c.json({ ok: true });
  });
  return resp.ok ? { jeNo } : { resp };
};

/* ── Router ───────────────────────────────────────────────────────────────── */

/* One receipt or one bill (with its lines), as the debtor page shows it: the AI Connector reads the record before it
   proposes a change to it (owner's gap brief, 16 Dec 2026). Same router gate and company scope as the writes. */
export const debtorReceiptDetailHandler = async (c: Parameters<typeof loadReceipt>[0]): Promise<Response> => {
  const found = await loadReceipt(c);
  if ('resp' in found) return found.resp;
  return c.json({ receipt: found.receipt });
};

export const debtorBillDetailHandler = async (c: Parameters<typeof loadReceipt>[0]): Promise<Response> => {
  const sb = c.get('supabase');
  const { data: bill, error } = await scopeToCompany(
    sb.from('acc_debtor_bills').select('id, debtor_id, bill_number, bill_date, total_sen, received_sen, status, notes, created_at').eq('id', c.req.param('billId')), c,
  ).maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!bill) return c.json({ error: 'not_found' }, 404);
  const { data: lines, error: lErr } = await scopeToCompany(
    sb.from('acc_debtor_bill_lines').select('id, bill_id, line_no, description, credit_account_code, amount_sen, department').eq('bill_id', (bill as Row).id), c,
  ).order('line_no');
  if (lErr) return c.json({ error: 'load_failed', reason: lErr.message }, 500);
  return c.json({ bill: { ...(bill as Row), lines: lines ?? [] } });
};

export const otherDebtors = new Hono();
/* The SCM bridge is PER ROUTER (scm/index.ts mounts no global one): it stashes
   the real caller as houzsUser — what hasHouzsPerm reads — and hands out the
   service client. This router shipped without it: the list answered 500 and every write 403. See docs/bugs/0648; tests/scmRouterBridge.test.ts pins it. */
otherDebtors.use('*', supabaseAuth);
otherDebtors.get('/', listDebtorsHandler);
otherDebtors.post('/', createDebtorHandler);
otherDebtors.get('/:id', debtorDetailHandler);
otherDebtors.patch('/:id', updateDebtorHandler);
otherDebtors.post('/:id/bills', createDebtorBillHandler);
otherDebtors.get('/bills/:billId', debtorBillDetailHandler);
otherDebtors.post('/bills/:billId/cancel', cancelDebtorBillHandler);
otherDebtors.patch('/bills/:billId', updateDebtorBillHandler);
otherDebtors.post('/:id/receipts', createDebtorReceiptHandler);
otherDebtors.get('/receipts/:receiptId', debtorReceiptDetailHandler);
otherDebtors.post('/receipts/:receiptId/submit', submitDebtorReceiptHandler);
otherDebtors.post('/receipts/:receiptId/withdraw', withdrawDebtorReceiptHandler);
otherDebtors.post('/receipts/:receiptId/check', checkDebtorReceiptHandler);
otherDebtors.post('/receipts/:receiptId/reject', rejectDebtorReceiptHandler);
otherDebtors.post('/receipts/:receiptId/approve', approveDebtorReceiptHandler);
