// Conts only (not part of Houzs's code): finance's petty cash (SOP 6; design
// docs/superpowers/specs/2026-10-28-payment-requests-petty-cash-design.md §4.5, §4.7-4.9). Mounted under /accounting,
// behind the Ledger guard (view). Ledger edit (scm.payment_voucher.write) checks and rejects receipts and records cash;
// Ledger full (scm.payment_voucher.approve) sets floats, overrides and bank details, writes off and tops up.
//   GET   /accounting/petty-cash/floats                    overview: one row per float, with totals
//   POST  /accounting/petty-cash/floats                    { departmentId, keeperUserId, accountCode, floatSen, warnPct?, openingSen?, openingOn? }
//   PATCH /accounting/petty-cash/floats/:id                { keeperUserId?, accountCode?, floatSen?, warnPct?, active?, openingSen?, openingOn? }
//   GET   /accounting/petty-cash/floats/:id/receipts?month=YYYY-MM
//   POST  /accounting/petty-cash/floats/:id/top-up         { bankAccountCode }  -> a draft voucher to the keeper
//   POST  /accounting/petty-cash/floats/:id/returned       { amountSen, date, note? }
//   GET   /accounting/petty-cash/receipts?month=&id=       receipts finance pays back (no float), each with the bank it goes to
//   GET   /accounting/petty-cash/receipts/:id/files/:fileId
//   POST  /accounting/petty-cash/receipts/check            { items: [{ id, amountSen?, lines? }] }
//   POST  /accounting/petty-cash/receipts/:id/accounts     { lines: [{ id, accountCode }] }  change the accounts, checked or not
//   POST  /accounting/petty-cash/receipts/:id/undo-check   a checked float receipt waits for a check again
//   PUT   /accounting/petty-cash/receipts/:id/split-draft  { lines, changeTotal }  a split saved half done (0573)
//   POST  /accounting/petty-cash/receipts/:id/reject       { reason }
//   POST  /accounting/petty-cash/receipts/:id/repaid       { date? }
//   POST  /accounting/petty-cash/receipts/:id/write-off    { accountCode, date? }
//   POST  /accounting/petty-cash/receipts/:id/voucher      { bankAccountCode }  -> a draft voucher to the person
//   PUT   /accounting/petty-cash/receipts/:id/recoveries   { unitId, amountSen | null }  what the unit's owner pays back (0363)
//   GET|PUT /accounting/petty-cash/overrides               [{ userId, floatId }]
//   GET|PUT /accounting/staff-bank/:userId                 { bankName, accountNo, accountName }  (Ledger full)
// Each float books to its own cash-in-hand account (e.g. Maintenance -> 315-0101 PETTY CASH - AMIN; chew 29 Oct 2026):
// a receipt credits it, a write-off credits it, a top-up debits it.
// Every status change claims the row first (a conditional update that must change exactly one row), so a double click
// or two people at once cannot check, repay or write off a receipt twice.
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { todayMyt } from '../scm/lib/my-time';
import { CONTROL_ROLES, resolveRoles } from '../acc/rules';
import { projectsOverLimit } from './project-limit';
import { MAX_LINES, topUpAmount } from './petty-cash';
import { linkTopUpRequest, openTopUpRequests } from './petty-cash-topup';
import { postReceiptJournal, postWriteOffJournal } from './petty-cash-ledger';
import { reverseJournal } from '../acc/engine';
import { checkProjectsFit, resolveLinesSub } from './sub-departments';
import { fileResponse } from './claims-files';
import { withTargetLabels } from './claims-lines';
import { RECEIPT_CHARGED_STATUSES, fitRecoveries, recoveriesOf, unitCaps } from './owner-recovery';
import type { Staff } from './staff-identity';
import {
  RECEIPT_COLS, allRows, departmentNames, filesOf, floatBalances, floatsOf, linesAndPos, linesOf, monthRange, receiptView, splitDraftsOf, staffNames,
  type FloatRow, type ReceiptLineRow, type ReceiptRow,
} from './petty-cash-store';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
export const EDIT_KEY = 'scm.payment_voucher.write';
export const FULL_KEY = 'scm.payment_voucher.approve';
const who = (c: Ctx): string => String(c.get('houzsUser')?.name ?? c.get('houzsUser')?.email ?? 'unknown');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const forbid = (c: Ctx) => c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);
const bodyOf = async (c: Ctx): Promise<Record<string, unknown> | null> => { try { return await c.req.json(); } catch { return null; } };
const sen = (v: unknown): number | null => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null);
const now = () => new Date().toISOString();
const isUniqueClash = (e: { code?: string; message?: string } | null | undefined) => !!e && (e.code === '23505' || /duplicate key/i.test(String(e.message ?? '')));

/** How the drafts are made — the payment voucher's own creation, so a top-up is an ordinary voucher. Replaceable in tests. */
export const claimsDeps = {
  createVoucher: async (c: Ctx, body: Record<string, unknown>): Promise<{ ok: true; id: string; pvNumber: string } | { ok: false; status: number; body: unknown }> => {
    /* Loaded when a voucher is made, not with the accounting routes: the voucher module is large. */
    const { createPaymentVoucherCore } = await import('../scm/routes/payment-vouchers');
    const res = (await createPaymentVoucherCore(c, body)) as Response;
    const json = (await res.json()) as Record<string, unknown>;
    return res.status === 201 ? { ok: true, id: String(json.id), pvNumber: String(json.pvNumber) } : { ok: false, status: res.status, body: json };
  },
};

/** Change a receipt's status only if it is still in `from`: true when exactly this call changed it. */
async function claim(sb: any, id: string, from: string, patch: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await sb.from('staff_receipts').update({ ...patch, updated_at: now() }).eq('id', id).eq('status', from).select('id').maybeSingle();
  return !error && data != null;
}

/** A draft made a moment ago that lost a race is cancelled at once (it was never submitted, so nothing else moved). */
async function dropDraft(sb: any, pvId: string): Promise<void> {
  await sb.from('payment_vouchers').update({ status: 'CANCELLED', updated_at: now() }).eq('id', pvId).eq('status', 'DRAFT');
}

/** Accounts a receipt may book to: in the chart, active, not a header, and not money or a control account — a
 *  receipt is a cost, so it can never be used to move money between banks, petty cash, or a customer's or supplier's
 *  balance. Null when every code is fine, else the message. */
export async function receiptAccountProblem(sb: any, companyId: number, codes: string[]): Promise<string | null> {
  const wanted = [...new Set(codes)];
  if (wanted.length === 0) return null;
  const [{ data: accts, error }, { data: kids }, roles] = await Promise.all([
    sb.from('accounts').select('account_code, account_name, is_active, acc_money, special_type').eq('company_id', companyId).in('account_code', wanted),
    sb.from('accounts').select('parent_code').eq('company_id', companyId).in('parent_code', wanted),
    resolveRoles(sb, companyId),
  ]);
  if (error) return 'The chart of accounts could not be read.';
  const found = new Map(((accts ?? []) as Array<{ account_code: string; account_name: string; is_active: boolean | null; acc_money: boolean | null; special_type: string | null }>).map(a => [a.account_code, a]));
  const headers = new Set(((kids ?? []) as Array<{ parent_code: string }>).map(k => k.parent_code));
  const reserved = new Set([...CONTROL_ROLES.map(r => roles[r]), roles.CASH, roles.BANK_DEFAULT, roles.BANK_PAY_DEFAULT, roles.CUSTOMER_DEPOSITS]);
  for (const code of wanted) {
    const a = found.get(code);
    if (!a) return `${code} is not in the chart of accounts.`;
    if (a.is_active !== true) return `${code} ${a.account_name} is inactive.`;
    if (headers.has(code)) return `${code} ${a.account_name} is a header; choose an account under it.`;
    if (a.acc_money === true || reserved.has(code) || a.special_type === 'SDC' || a.special_type === 'SCC') return `${code} ${a.account_name} cannot be used on a receipt: choose an expense account.`;
  }
  return null;
}

type ChartRow = { account_code: string; account_name: string; account_type?: string; acc_money: boolean | null; special_type: string | null; parent_code: string | null; is_active: boolean | null };
/** A cash-in-hand account a float may book to: active, not a header, money of kind SCH (cash in hand, as the chart
 *  marks its PETTY CASH accounts), and not the cash drawer's own. */
const isFloatAccount = (a: ChartRow, headers: Set<string>, cashCode: string) =>
  a.is_active === true && !headers.has(a.account_code) && a.acc_money === true && a.special_type === 'SCH' && a.account_code !== cashCode;

/** Null when `code` may be this float's account, else the refusal. */
async function floatAccountProblem(sb: any, companyId: number, code: string, floatId: string | null): Promise<{ status: 409 | 422; body: Record<string, string> } | null> {
  const [{ data: acct }, { data: kids }, roles, live] = await Promise.all([
    sb.from('accounts').select('account_code, account_name, acc_money, special_type, parent_code, is_active').eq('company_id', companyId).eq('account_code', code).maybeSingle(),
    sb.from('accounts').select('account_code, parent_code').eq('company_id', companyId).eq('parent_code', code),
    resolveRoles(sb, companyId),
    floatsOf(sb, companyId, { activeOnly: true }),
  ]);
  const headers = new Set(((kids ?? []) as Array<{ parent_code: string }>).map(k => k.parent_code));
  if (!acct || !isFloatAccount(acct as ChartRow, headers, roles.CASH)) {
    return { status: 422, body: { error: 'account_not_petty_cash', message: `${code} is not a petty cash account: choose a cash-in-hand account such as PETTY CASH - (keeper).` } };
  }
  if (live.some(f => f.id !== floatId && f.account_code === code)) return { status: 409, body: { error: 'account_has_float', message: `${code} ${(acct as ChartRow).account_name} already belongs to another float.` } };
  return null;
}

/** Whether anything is booked to a float's account yet: a receipt checked or written off (by its journal or its status,
 *  since the journal is stamped on the receipt after it posts), or a top-up voucher. */
const BOOKED = new Set(['CHECKED', 'TOPPED_UP', 'WRITTEN_OFF']);
async function floatBooked(sb: any, companyId: number, floatId: string): Promise<boolean> {
  const [{ data: rc }, { data: pv }] = await Promise.all([
    sb.from('staff_receipts').select('id, status, je_id, writeoff_je_id').eq('company_id', companyId).eq('float_id', floatId),
    sb.from('payment_vouchers').select('id, status').eq('company_id', companyId).eq('petty_cash_float_id', floatId),
  ]);
  return ((rc ?? []) as Array<{ status: string; je_id: string | null; writeoff_je_id: string | null }>).some(r => r.je_id || r.writeoff_je_id || BOOKED.has(r.status))
    || ((pv ?? []) as Array<{ status: string }>).some(v => v.status !== 'CANCELLED');
}

/** The account a float books to, by the receipt's float. */
async function floatAccountOf(sb: any, companyId: number, floatId: string): Promise<string | null> {
  const { data } = await sb.from('petty_cash_floats').select('id, account_code').eq('company_id', companyId).eq('id', floatId).maybeSingle();
  return (data as { account_code: string | null } | null)?.account_code ?? null;
}

/** A float's account (any float's, open or closed) is cash in a keeper's hands, never the bank a voucher is paid from. */
export async function isFloatAccountCode(sb: any, companyId: number, code: string): Promise<boolean> {
  const { data } = await sb.from('petty_cash_floats').select('id').eq('company_id', companyId).eq('account_code', code).limit(1);
  return ((data ?? []) as unknown[]).length > 0;
}
export const NOT_A_BANK = { error: 'bank_is_petty_cash', message: "That is a petty cash float's account: choose the bank the money is paid from." };

/** Whether anything has happened on a float yet: money paid in or returned, a receipt handed in, or a top-up voucher
 *  (even a draft: it was sized from the balance). Until then the cash it started with may be corrected. A failed read
 *  throws rather than answering "not started". */
async function floatStarted(sb: any, companyId: number, floatId: string): Promise<boolean> {
  const [ev, rc, pv] = await Promise.all([
    sb.from('petty_cash_events').select('id').eq('float_id', floatId).limit(1),
    sb.from('staff_receipts').select('id').eq('float_id', floatId).limit(1),
    sb.from('payment_vouchers').select('id, status').eq('company_id', companyId).eq('petty_cash_float_id', floatId),
  ]);
  for (const res of [ev, rc, pv]) if (res.error) throw new Error(String(res.error.message));
  return (ev.data ?? []).length > 0 || (rc.data ?? []).length > 0 || ((pv.data ?? []) as Array<{ status: string }>).some(v => v.status !== 'CANCELLED');
}
/** A real calendar day, YYYY-MM-DD. */
const isDay = (v: unknown): v is string => DATE.test(String(v ?? '')) && new Date(`${String(v)}T00:00:00Z`).toISOString().slice(0, 10) === String(v);

async function accountNames(sb: any, companyId: number, codes: string[]): Promise<Map<string, string>> {
  if (codes.length === 0) return new Map();
  const { data } = await sb.from('accounts').select('account_code, account_name').eq('company_id', companyId).in('account_code', codes);
  return new Map(((data ?? []) as Array<{ account_code: string; account_name: string }>).map(a => [a.account_code, a.account_name]));
}

async function loadFloat(c: Ctx, companyId: number): Promise<FloatRow | null> {
  const { data } = await c.get('supabase').from('petty_cash_floats').select('*').eq('company_id', companyId).eq('id', c.req.param('id')).maybeSingle();
  return (data as FloatRow | null) ?? null;
}
async function loadReceipt(c: Ctx, companyId: number, id: string): Promise<ReceiptRow | null> {
  const { data } = await c.get('supabase').from('staff_receipts').select(RECEIPT_COLS).eq('company_id', companyId).eq('id', id).maybeSingle();
  return (data as ReceiptRow | null) ?? null;
}

/** Receipts with their lines, files, names, and an over-limit flag on any project already past its limit. */
async function receiptViews(sb: any, companyId: number, rows: ReceiptRow[], staff: Map<string, string> | Promise<Map<string, string>>) {
  const ids = rows.map(r => r.id);
  /* Only a claim still waiting has a draft to go on with, and only a float's claim is split. */
  const waiting = rows.filter(r => r.status === 'HANDED_IN' && r.float_id).map(r => r.id);
  const [{ lines, pos }, files, names, recovers, drafts] = await Promise.all([linesAndPos(sb, rows), filesOf(sb, ids), staff, recoveriesOf(sb, ids, 'receipt'), splitDraftsOf(sb, waiting)]);
  const over = await projectsOverLimit(sb, companyId, [...lines.values()].flat().flatMap(l => (l.project_id != null ? [Number(l.project_id)] : [])));
  return rows.map(r => {
    const ls = lines.get(r.id) ?? [];
    return { ...receiptView(r, ls, files.get(r.id) ?? [], names, pos), overLimit: ls.some(l => l.project_id != null && over.has(Number(l.project_id))),
      recoveries: recovers.get(r.id) ?? [], splitDraft: drafts.get(r.id) ?? null };
  });
}

/** A month of receipts (or all, or the one named), every page. */
async function receiptsWhere(sb: any, companyId: number, floatId: string | null, month: string | undefined, id?: string): Promise<ReceiptRow[]> {
  const m = monthRange(month);
  return allRows<ReceiptRow>((f, t) => {
    let q = sb.from('staff_receipts').select(RECEIPT_COLS).eq('company_id', companyId);
    q = floatId ? q.eq('float_id', floatId) : q.is('float_id', null);
    if (m) q = q.gte('spend_date', m.from).lt('spend_date', m.to);
    if (id) q = q.eq('id', id);
    return q.order('id').range(f, t);
  });
}

export const listFloatsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const floats = await floatsOf(sb, co.companyId);
  const [bal, names, depts, accts, waiting, asked] = await Promise.all([
    floatBalances(sb, floats), staffNames(sb), departmentNames(sb),
    accountNames(sb, co.companyId, floats.map(f => f.account_code).filter((x): x is string => !!x)),
    allRows<{ float_id: string; amount_sen: number }>((f, t) => sb.from('staff_receipts').select('id, float_id, amount_sen').eq('company_id', co.companyId).eq('status', 'HANDED_IN').not('float_id', 'is', null).order('id').range(f, t)),
    /* A keeper's top-up ask is a payment request (petty-cash-topup.ts): asked while one is open. */
    openTopUpRequests(sb, co.companyId, floats.map(f => f.id)),
  ]);
  const rows = floats.map(f => {
    const w = waiting.filter(r => r.float_id === f.id);
    const b = bal.get(f.id)!;
    return {
      id: f.id, departmentId: f.department_id, departmentName: depts.get(f.department_id) ?? '', keeperUserId: f.keeper_user_id,
      keeperName: names.get(f.keeper_user_id) ?? '', accountCode: f.account_code, accountName: f.account_code ? accts.get(f.account_code) ?? '' : null,
      openingSen: Number(f.opening_sen ?? 0), openingOn: f.opening_on ?? null,
      floatSen: Number(f.float_sen), warnPct: Number(f.warn_pct), active: f.active,
      balanceSen: b.balanceSen, low: b.low, lastTopUpOn: b.lastTopUpOn, topUpRequested: asked.has(f.id), topUpRequestNo: asked.get(f.id)?.requestNo ?? null,
      waitingCheckSen: w.reduce((n, r) => n + Number(r.amount_sen), 0), waitingCheckCount: w.length,
      canIssuePo: f.can_issue_po === true,
    };
  });
  const live = rows.filter(r => r.active);
  return c.json({ floats: rows, totals: { floatSen: live.reduce((n, r) => n + r.floatSen, 0), balanceSen: live.reduce((n, r) => n + r.balanceSen, 0), waitingCheckSen: live.reduce((n, r) => n + r.waitingCheckSen, 0) } });
};

export const createFloatHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const b = await bodyOf(c);
  const departmentId = String(b?.departmentId ?? '').trim();
  const keeperUserId = String(b?.keeperUserId ?? '').trim();
  const accountCode = String(b?.accountCode ?? '').trim();
  const floatSen = sen(b?.floatSen);
  const warnPct = b?.warnPct == null ? 20 : Number(b.warnPct);
  const openingSen = b?.openingSen == null || b.openingSen === '' ? 0 : sen(b.openingSen);
  if (b?.openingOn != null && b.openingOn !== '' && !isDay(b.openingOn)) return c.json({ error: 'validation', message: 'Check the date the cash was counted.' }, 422);
  const openingOn = isDay(b?.openingOn) ? b!.openingOn : todayMyt();
  if (!departmentId || !keeperUserId || !accountCode || floatSen == null || !(Number.isInteger(warnPct) && warnPct >= 0 && warnPct <= 100)) {
    return c.json({ error: 'validation', message: 'Pick the department, the keeper and the petty cash account, and enter the float.' }, 422);
  }
  if (openingSen == null) return c.json({ error: 'validation', message: 'Enter the cash the keeper holds now, or leave it at 0.' }, 422);
  const sb = c.get('supabase');
  const bad = await floatAccountProblem(sb, co.companyId, accountCode, null);
  if (bad) return c.json(bad.body, bad.status);
  const live = await floatsOf(sb, co.companyId, { activeOnly: true });
  if (live.some(f => f.department_id === departmentId)) return c.json({ error: 'department_has_float', message: 'This department already has a petty cash float.' }, 409);
  if (live.some(f => f.keeper_user_id === keeperUserId)) return c.json({ error: 'keeper_has_float', message: 'This person already keeps a petty cash float.' }, 409);
  const { data, error } = await sb.from('petty_cash_floats').insert({
    company_id: co.companyId, department_id: departmentId, keeper_user_id: keeperUserId, account_code: accountCode, opening_sen: openingSen, opening_on: openingSen > 0 ? openingOn : null, float_sen: floatSen, warn_pct: warnPct, active: true, created_by: who(c),
  }).select('*').single();
  if (isUniqueClash(error)) return c.json({ error: 'department_has_float', message: 'This department, person or account already has a petty cash float.' }, 409);
  if (error) return c.json({ error: 'insert_failed', reason: error.message }, 500);
  return c.json({ float: data }, 201);
};

export const updateFloatHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const f = await loadFloat(c, co.companyId);
  if (!f) return c.json({ error: 'not_found' }, 404);
  const b = (await bodyOf(c)) ?? {};
  const patch: Record<string, unknown> = { updated_at: now() };
  if (b.floatSen !== undefined) { const v = sen(b.floatSen); if (v == null) return c.json({ error: 'validation', message: 'Enter the float.' }, 422); patch.float_sen = v; }
  if (b.warnPct !== undefined) { const v = Number(b.warnPct); if (!(Number.isInteger(v) && v >= 0 && v <= 100)) return c.json({ error: 'validation' }, 422); patch.warn_pct = v; }
  if (b.active !== undefined) patch.active = b.active === true;
  if (b.canIssuePo !== undefined) patch.can_issue_po = b.canIssuePo === true;
  /* Opening a closed float again: its department, keeper and account may have gone to another float meanwhile. */
  if (b.active === true && !f.active) {
    const sb = c.get('supabase');
    const live = await floatsOf(sb, co.companyId, { activeOnly: true });
    if (live.some(x => x.department_id === f.department_id)) return c.json({ error: 'department_has_float', message: 'This department already has a petty cash float.' }, 409);
    const keeper = b.keeperUserId !== undefined ? String(b.keeperUserId).trim() : f.keeper_user_id;
    if (live.some(x => x.keeper_user_id === keeper)) return c.json({ error: 'keeper_has_float', message: 'This person already keeps a petty cash float.' }, 409);
    const code = b.accountCode !== undefined ? String(b.accountCode ?? '').trim() : f.account_code;
    if (code) { const bad = await floatAccountProblem(sb, co.companyId, code, f.id); if (bad) return c.json(bad.body, bad.status); }
  }
  if (b.keeperUserId !== undefined) {
    const k = String(b.keeperUserId).trim();
    if (!k) return c.json({ error: 'validation', message: 'Pick the keeper.' }, 422);
    const live = await floatsOf(c.get('supabase'), co.companyId, { activeOnly: true });
    if (live.some(x => x.id !== f.id && x.keeper_user_id === k)) return c.json({ error: 'keeper_has_float', message: 'This person already keeps a petty cash float.' }, 409);
    patch.keeper_user_id = k;
  }
  if (b.openingSen !== undefined || b.openingOn !== undefined) {
    const v = b.openingSen === undefined ? Number(f.opening_sen ?? 0) : typeof b.openingSen === 'number' || (typeof b.openingSen === 'string' && b.openingSen.trim() !== '') ? sen(b.openingSen) : null;
    if (v == null) return c.json({ error: 'validation', message: 'Enter the cash the keeper held at the start.' }, 422);
    if (b.openingOn !== undefined && !isDay(b.openingOn)) return c.json({ error: 'validation', message: 'Check the date the cash was counted.' }, 422);
    if (await floatStarted(c.get('supabase'), co.companyId, f.id)) {
      return c.json({ error: 'opening_locked', message: 'Money or receipts have already moved on this float, so its starting cash can no longer change. Record the difference as cash returned or a top-up.' }, 409);
    }
    patch.opening_sen = v;
    patch.opening_on = v > 0 ? (isDay(b.openingOn) ? b.openingOn : f.opening_on ?? todayMyt()) : null;
  }
  if (b.accountCode !== undefined) {
    const code = String(b.accountCode ?? '').trim();
    if (!code) return c.json({ error: 'validation', message: 'Choose the petty cash account.' }, 422);
    if (code !== f.account_code) {
      const sb = c.get('supabase');
      const bad = await floatAccountProblem(sb, co.companyId, code, f.id);
      if (bad) return c.json(bad.body, bad.status);
      /* What is booked stays on the old account; moving the float would split its money across two. */
      if (f.account_code && (await floatBooked(sb, co.companyId, f.id))) {
        return c.json({ error: 'account_in_use', message: `Receipts or top-ups are already booked to ${f.account_code}. Move its balance with a journal entry and start a new float instead.` }, 409);
      }
      patch.account_code = code;
    }
  }
  const { data, error } = await c.get('supabase').from('petty_cash_floats').update(patch).eq('id', f.id).select('*').single();
  if (isUniqueClash(error)) return c.json({ error: 'keeper_has_float', message: 'This department, person or account already has a petty cash float.' }, 409);
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  return c.json({ float: data });
};

export const floatReceiptsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const f = await loadFloat(c, co.companyId);
  if (!f) return c.json({ error: 'not_found' }, 404);
  const sb = c.get('supabase');
  const rows = (await receiptsWhere(sb, co.companyId, f.id, c.req.query('month')))
    .sort((a, b) => String(b.spend_date).localeCompare(String(a.spend_date)) || b.receipt_no.localeCompare(a.receipt_no));
  const [bal, names, depts, accts] = await Promise.all([floatBalances(sb, [f]), staffNames(sb), departmentNames(sb), accountNames(sb, co.companyId, f.account_code ? [f.account_code] : [])]);
  return c.json({
    float: { id: f.id, departmentName: depts.get(f.department_id) ?? '', keeperName: names.get(f.keeper_user_id) ?? '',
      accountCode: f.account_code, accountName: f.account_code ? accts.get(f.account_code) ?? '' : null,
      openingSen: Number(f.opening_sen ?? 0), openingOn: f.opening_on ?? null, floatSen: Number(f.float_sen), warnPct: Number(f.warn_pct), active: f.active, canIssuePo: f.can_issue_po === true, ...bal.get(f.id) },
    receipts: await receiptViews(sb, co.companyId, rows, staffNames(sb)),
  });
};

/** Who sent each reviewed renovation claim on to finance. Before migration 0379 runs the columns are missing (42703): none. */
async function renoReviewersOf(sb: any, companyId: number): Promise<Map<string, { reno_reviewed_by: string | null; reno_reviewed_at: string | null }>> {
  const reviewed = new Map<string, { reno_reviewed_by: string | null; reno_reviewed_at: string | null }>();
  try {
    const rows = await allRows<{ id: string; reno_reviewed_by: string | null; reno_reviewed_at: string | null }>((f, t) =>
      sb.from('staff_receipts').select('id, reno_reviewed_by, reno_reviewed_at').eq('company_id', companyId).not('reno_reviewed_by', 'is', null).order('id').range(f, t));
    for (const r of rows) reviewed.set(r.id, { reno_reviewed_by: r.reno_reviewed_by, reno_reviewed_at: r.reno_reviewed_at });
  } catch (e) {
    /* allRows keeps only the message: "column staff_receipts.reno_reviewed_by does not exist". */
    if (!/reno_reviewed\S* does not exist/.test(e instanceof Error ? e.message : String(e))) throw e;
  }
  return reviewed;
}

/** A claim to me from someone who keeps a petty cash float (finance, 7 Dec 2026): ALEX GOH's CLM-2611-008, a monthly
 *  claim for receipts his float's top-up TC-HPV-2611-195 had already paid. The claim cannot be matched receipt by
 *  receipt (one summary PDF against many float receipts), so finance is told the person keeps a float and when it was
 *  last topped up, to check the claim is not the same spending. Best effort: a failed read warns of nothing. */
export type FloatKeeperNote = { department: string | null; lastTopUp: { pvNumber: string; amountSen: number; date: string | null; status: string } | null };
export async function floatKeepersOf(sb: any, companyId: number, userIds: string[]): Promise<Map<string, FloatKeeperNote>> {
  const out = new Map<string, FloatKeeperNote>();
  const wanted = new Set(userIds.map(String));
  if (wanted.size === 0) return out;
  try {
    const floats = (await floatsOf(sb, companyId, { activeOnly: true })).filter(f => wanted.has(String(f.keeper_user_id)));
    if (floats.length === 0) return out;
    const [depts, { data: pvs, error }] = await Promise.all([
      departmentNames(sb),
      sb.from('payment_vouchers').select('pv_number, total_sen, voucher_date, status, petty_cash_float_id').eq('company_id', companyId)
        .in('petty_cash_float_id', floats.map(f => f.id)).neq('status', 'CANCELLED').order('voucher_date', { ascending: false }),
    ]);
    if (error) throw new Error(error.message);
    for (const f of floats) {
      const last = ((pvs ?? []) as Array<{ pv_number: string; total_sen: number; voucher_date: string | null; status: string; petty_cash_float_id: string }>)
        .find(v => v.petty_cash_float_id === f.id);
      const key = String(f.keeper_user_id);
      if (out.has(key) && !last) continue;
      out.set(key, {
        department: depts.get(f.department_id) ?? null,
        lastTopUp: last ? { pvNumber: last.pv_number, amountSen: Number(last.total_sen), date: last.voucher_date, status: last.status } : null,
      });
    }
  } catch (e) {
    console.warn('[petty-cash] float keepers not read:', e instanceof Error ? e.message : e);
  }
  return out;
}

export const financeReceiptsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const [receipts, reviewers, names] = await Promise.all([receiptsWhere(sb, co.companyId, null, c.req.query('month'), c.req.query('id')), renoReviewersOf(sb, co.companyId), staffNames(sb)]);
  const rows = receipts.sort((a, b) => String(a.spend_date).localeCompare(String(b.spend_date))).map(r => ({ ...r, ...reviewers.get(r.id) }));
  /* Only a claim still to be paid back carries the float note: one paid, rejected or in a float needs no warning. */
  const toPay = (r: { float_id: string | null; status: string; payback_pv_id: string | null }) =>
    !r.float_id && (r.status === 'HANDED_IN' || r.status === 'CHECKED') && !r.payback_pv_id;
  const [views, saved, keepers] = await Promise.all([
    receiptViews(sb, co.companyId, rows, names), savedBanksOf(sb, co.companyId, [...names.keys(), ...rows.map(r => String(r.submitter_user_id))]),
    floatKeepersOf(sb, co.companyId, rows.filter(toPay).map(r => String(r.submitter_user_id))),
  ]);
  /* Reading bank details is Ledger full's, as on GET /accounting/staff-bank (final review): view and edit see the bank,
     the name and the flags, with only the last four digits of the account. */
  const full = hasHouzsPerm(c, FULL_KEY);
  /* An account that is not the person's own but is saved for someone else names them, so finance need not look it up
     (chew, 16 Dec 2026: KENG's claims go to Mr Lim Wei Liang, saved as William). */
  const savedFor = new Map([...saved].map(([userId, b]) => [digitsOf(b.accountNo), names.get(userId) ?? null]));
  /* Each line names its unit, job or project, for finance's Unit column (chew, 20 Nov 2026). */
  const labelled = await withTargetLabels(sb, co.companyId, views);
  return c.json({
    receipts: labelled.map((v, i) => {
      const bank = payBackBank(rows[i], saved.get(rows[i].submitter_user_id) ?? null);
      const keeps = toPay(rows[i]) ? keepers.get(String(rows[i].submitter_user_id)) ?? null : null;
      return { ...v, payTo: claimPayee(v.submitterName, bank), bankSavedFor: bank?.differsFromSaved ? savedFor.get(digitsOf(bank.accountNo)) ?? null : null, bank: bank && !full ? { ...bank, accountNo: lastFour(bank.accountNo) } : bank, keepsFloat: keeps };
    }),
  });
};

export const financeReceiptFileHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  const { data: f } = await c.get('supabase').from('staff_receipt_files').select('r2_key, file_name, mime').eq('receipt_id', r.id).eq('id', c.req.param('fileId')).maybeSingle();
  const obj = f ? await c.env?.SLIPS?.get(f.r2_key) : null;
  if (!f || !obj) return c.json({ error: 'not_found' }, 404);
  return fileResponse(obj, f.file_name, f.mime);
};

type LineIn = { id?: unknown; department?: unknown; unitId?: unknown; maintenanceIssueId?: unknown; projectId?: unknown; accountCode?: unknown; amountSen?: unknown; description?: unknown; subDepartmentId?: unknown };
type NewLine = Omit<ReceiptLineRow, 'id' | 'receipt_id'>;
const DEPTS = new Set(['rental', 'supply', 'shared']);
/** Lines finance corrected while checking; null when any is malformed. */
export function parseLines(raw: unknown): NewLine[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_LINES) return null;
  const out: NewLine[] = [];
  for (const [i, l] of (raw as LineIn[]).entries()) {
    const amount = Number(l.amountSen);
    if (!DEPTS.has(String(l.department)) || !(Number.isInteger(amount) && amount > 0)) return null;
    const project = l.projectId == null || l.projectId === '' ? null : Number(l.projectId);
    if (project != null && !(Number.isInteger(project) && project > 0)) return null;
    out.push({
      department: String(l.department), unit_id: l.unitId ? String(l.unitId) : null, maintenance_issue_id: l.maintenanceIssueId ? String(l.maintenanceIssueId) : null,
      project_id: project, account_code: l.accountCode ? String(l.accountCode).trim() : null, amount_sen: amount,
      description: l.description ? String(l.description).slice(0, 300) : null, sort: i,
      /* SOP 1.1: finance's pick; checkOne resolves it and sets the line's department from it. */
      ...(l.subDepartmentId ? { sub_department_id: String(l.subDepartmentId) } : {}),
    });
  }
  return out;
}

type CheckResult = { id: string; ok: boolean; error?: string; message?: string };
async function checkOne(c: Ctx, companyId: number, it: Record<string, unknown>): Promise<CheckResult> {
  const sb = c.get('supabase');
  const id = String(it.id ?? '');
  const r = await loadReceipt(c, companyId, id);
  if (!r) return { id, ok: false, error: 'not_found' };
  if (r.status !== 'HANDED_IN') return { id, ok: false, error: 'not_waiting', message: `${r.receipt_no} is not waiting for a check.` };
  const current = (await linesOf(sb, [r.id])).get(r.id) ?? [];
  /* The lines finance ends with: as sent, or the one line moved to a corrected amount, or as they are. */
  let lines: NewLine[] = current.map(({ id: _i, receipt_id: _r, ...l }) => l);
  if (it.lines !== undefined) {
    const parsed = parseLines(it.lines);
    if (!parsed) return { id, ok: false, error: 'lines_invalid', message: `${r.receipt_no}: check the lines.` };
    /* Read before the receipt went with its PO to another project (claims-follow-po.ts): the old one is not put back. */
    if ((it.lines as LineIn[]).some((l) => l.id && !current.some((now) => now.id === l.id))) return { id, ok: false, error: 'lines_changed', message: `${r.receipt_no} has changed since this page read it. Check it again.` };
    /* Each named sub-department sets its line's department; one the receipt already had is kept even if retired. */
    const subs = await resolveLinesSub(sb, companyId, parsed.map((l) => ({ subDepartmentId: l.sub_department_id })), current.map((l) => l.sub_department_id ?? null));
    if (!subs.ok) return { id, ok: false, error: subs.error, message: `${r.receipt_no}: ${subs.message}` };
    subs.lines.forEach((s, i) => { if (s) parsed[i]!.department = s.department; });
    const fit = await checkProjectsFit(sb, companyId, subs.list, parsed.map((l) => ({ subDepartmentId: l.sub_department_id ?? null, department: l.department, projectId: l.project_id })));
    if (fit) return { id, ok: false, error: 'project_mismatch', message: `${r.receipt_no}: ${fit}` };
    /* The PO or production order a line paid for stays on it: by the line it names (a claim split into its receipts names one line several
       times; finance, 29 Dec 2026), else by its place, else the one order every line was for. */
    const sent = it.lines as LineIn[];
    const onlyOne = (key: 'purchase_order_id' | 'production_order_id') => {
      const named = new Set(current.map((l) => l[key] ?? null));
      return named.size === 1 ? [...named][0] : null;
    };
    lines = parsed.map((l, i) => {
      const from = sent[i]!.id ? current.find((now) => now.id === sent[i]!.id) : parsed.length === current.length ? current[i] : undefined;
      const named = from ?? { purchase_order_id: onlyOne('purchase_order_id'), production_order_id: onlyOne('production_order_id') };
      return { ...l, purchase_order_id: named.purchase_order_id ?? null, production_order_id: named.production_order_id ?? null };
    });
  } else if (it.amountSen !== undefined) {
    const v = Number(it.amountSen);
    if (!(Number.isInteger(v) && v > 0) || lines.length !== 1) return { id, ok: false, error: 'lines_invalid', message: `${r.receipt_no}: send the lines with the new amount.` };
    lines = [{ ...lines[0], amount_sen: v }];
  }
  const amount = lines.reduce((n, l) => n + Number(l.amount_sen), 0);
  if (lines.length === 0 || amount <= 0) return { id, ok: false, error: 'lines_invalid', message: `${r.receipt_no}: the receipt has no lines.` };
  if (lines.some(l => !l.account_code)) return { id, ok: false, error: 'account_missing', message: `${r.receipt_no}: choose the account on every line.` };
  const bad = await receiptAccountProblem(sb, companyId, lines.map(l => String(l.account_code)));
  if (bad) return { id, ok: false, error: 'account_not_allowed', message: `${r.receipt_no}: ${bad}` };

  /* What the owners pay back fits the lines finance ends with, before the check charges them (0363): a unit taken off
     the lines loses its recovery, one cut below it comes down to its lines. */
  if (it.lines !== undefined || it.amountSen !== undefined) {
    const fit = fitRecoveries((await recoveriesOf(sb, [r.id], 'receipt')).get(r.id) ?? [], lines);
    for (const unitId of fit.drop) await sb.from('staff_receipt_recoveries').delete().eq('receipt_id', r.id).eq('unit_id', unitId);
    for (const x of fit.lower) await sb.from('staff_receipt_recoveries').update({ amount_sen: x.amountSen }).eq('receipt_id', r.id).eq('unit_id', x.unitId);
  }

  /* Claim it first, so a reject landing at the same moment cannot leave a rejected receipt with a journal. */
  if (!(await claim(sb, r.id, 'HANDED_IN', { status: 'CHECKED', amount_sen: amount, checked_at: now(), checked_by: who(c) }))) {
    return { id, ok: false, error: 'not_waiting', message: `${r.receipt_no} is not waiting for a check.` };
  }
  const undo = () => claim(sb, r.id, 'CHECKED', { status: 'HANDED_IN', amount_sen: Number(r.amount_sen), checked_at: null, checked_by: null });
  if (it.lines !== undefined || it.amountSen !== undefined) {
    const del = await sb.from('staff_receipt_lines').delete().eq('receipt_id', r.id);
    const ins = del.error ? del : await sb.from('staff_receipt_lines').insert(lines.map(l => ({ ...l, receipt_id: r.id })));
    if (ins.error) {
      await sb.from('staff_receipt_lines').delete().eq('receipt_id', r.id);
      await sb.from('staff_receipt_lines').insert(current.map(({ id: _i, ...l }) => l));
      await undo();
      return { id, ok: false, error: 'update_failed', message: ins.error.message };
    }
  }
  if (r.float_id) {
    const je = await postReceiptJournal(sb, companyId, { receiptNo: r.receipt_no, spendDate: String(r.spend_date).slice(0, 10), floatAccountCode: await floatAccountOf(sb, companyId, r.float_id),
      lines: lines.map(l => ({ accountCode: String(l.account_code), amountSen: Number(l.amount_sen), department: l.department, description: l.description,
        projectId: l.project_id == null ? null : Number(l.project_id), subDepartmentId: l.sub_department_id ?? null, unitId: l.unit_id ?? null })) });
    if (!je.ok) {
      await undo();
      return { id, ok: false, error: 'journal_failed', message: `${r.receipt_no}: ${(je as { reason?: string }).reason ?? je.status}` };
    }
    await sb.from('staff_receipts').update({ je_id: (je as { jeId?: string }).jeId ?? null }).eq('id', r.id);
    /* Its split is done: a check undone later starts from the lines it was checked with, not from an older draft. */
    await sb.from('staff_receipt_split_drafts').delete().eq('receipt_id', r.id);
  }
  return { id, ok: true };
}

export const checkReceiptsHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const b = await bodyOf(c);
  const items = Array.isArray(b?.items) ? (b!.items as Array<Record<string, unknown>>) : [];
  if (items.length === 0 || items.length > 200) return c.json({ error: 'validation', message: 'Pick the receipts to check.' }, 422);
  const results: CheckResult[] = [];
  for (const it of items) results.push(await checkOne(c, co.companyId, it));
  return c.json({ results }, results.every(x => x.ok) ? 200 : 207);
};

/** PUT /accounting/petty-cash/receipts/:id/split-draft { lines, changeTotal } — a split saved half done (finance, 29 Dec
 *  2026). A line may still miss its account, department or amount; nothing is booked and the claim's own lines stay. The
 *  last save wins, whoever made it. */
export const saveSplitDraftHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const b = await bodyOf(c);
  const raw = Array.isArray(b?.lines) ? (b!.lines as unknown[]) : [];
  const text = (v: unknown, max: number) => (typeof v === 'string' && v ? v.slice(0, max) : null);
  if (raw.length === 0 || raw.length > MAX_LINES || raw.some(l => !l || typeof l !== 'object')) return c.json({ error: 'validation', message: 'There is nothing to save yet.' }, 422);
  const lines = (raw as Array<Record<string, unknown>>).map(l => {
    const amount = Number(l.amountSen), project = Number(l.projectId), page = Number(l.page);
    return { fromId: text(l.fromId, 60), page: Number.isInteger(page) && page > 0 ? page : null, description: text(l.description, 300) ?? '', accountCode: text(l.accountCode, 40) ?? '',
      amountSen: Number.isSafeInteger(amount) && amount > 0 ? amount : 0, department: DEPTS.has(String(l.department)) ? String(l.department) : 'shared',
      subDepartmentId: text(l.subDepartmentId, 60), unitId: text(l.unitId, 60), projectId: Number.isInteger(project) && project > 0 ? project : null };
  });
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (r.status !== 'HANDED_IN' || !r.float_id) return c.json({ error: 'not_waiting', message: `${r.receipt_no} is not waiting for a check.` }, 409);
  const { error } = await c.get('supabase').from('staff_receipt_split_drafts')
    .upsert({ receipt_id: r.id, lines, change_total: b?.changeTotal === true, saved_by: who(c), saved_at: now() }, { onConflict: 'receipt_id' });
  return error ? c.json({ error: 'update_failed', message: 'The draft was not saved. Try again.' }, 500) : c.json({ ok: true });
};

/** POST /accounting/petty-cash/receipts/:id/undo-check — a float receipt checked by mistake waits for a check again
 *  (finance, 29 Dec 2026). Its journal is reversed on its own day; its lines stay as they were checked. Refused once a
 *  top-up counts it, or while an owner is charged for it on a statement that is closed. */
export const undoCheckHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (r.status !== 'CHECKED' || !r.float_id) return c.json({ error: 'not_checked', message: `${r.receipt_no} is not a checked petty cash receipt.` }, 409);
  const inTopUp = () => c.json({ error: 'in_top_up', message: `${r.receipt_no} is already in a top-up: cancel that voucher first.` }, 409);
  if (r.topup_pv_id) return inTopUp();
  const { data: jes, error: jeErr } = await sb.from('journal_entries').select('id, entry_date, reversed').eq('company_id', co.companyId).eq('source_type', 'CLM').eq('source_doc_no', r.receipt_no);
  if (jeErr) return c.json({ error: 'journal_read_failed', message: 'The journal could not be read; nothing was changed.' }, 500);
  const live = ((jes ?? []) as Array<{ id: string; entry_date: string; reversed: boolean | null }>).find(j => !j.reversed);

  const before = { checked_at: r.checked_at, checked_by: r.checked_by };
  /* The receipt first, so a top-up landing at the same moment cannot count it. */
  const { data: mine, error: claimErr } = await sb.from('staff_receipts').update({ status: 'HANDED_IN', checked_at: null, checked_by: null, updated_at: now() })
    .eq('id', r.id).eq('status', 'CHECKED').is('topup_pv_id', null).select('id').maybeSingle();
  if (claimErr) return c.json({ error: 'update_failed', message: 'Not undone. Try again.' }, 500);
  if (!mine) return inTopUp();
  const back = () => claim(sb, r.id, 'HANDED_IN', { status: 'CHECKED', ...before });

  /* The database takes back what the owner was charged when the status changes (0363); what is still charged is on a
     closed statement. */
  if (((await recoveriesOf(sb, [r.id], 'receipt')).get(r.id) ?? []).some(x => x.charged)) {
    await back();
    return c.json({ error: 'charged', message: `An owner is already charged for ${r.receipt_no}: undo that on the owner's statement first.` }, 409);
  }
  if (live) {
    const rev = await reverseJournal(sb, { sourceType: 'CLM', jeId: live.id, companyId: co.companyId, entryDate: String(live.entry_date).slice(0, 10),
      narration: (o) => `Reversal of ${o.je_no}: the check of petty cash receipt ${r.receipt_no} was undone` });
    if (!rev.ok || (rev.status !== 'reversed' && rev.status !== 'already_reversed')) {
      await back();
      return c.json({ error: 'journal_failed', message: `${r.receipt_no}: the journal could not be reversed (${rev.status}); it is still checked.` }, 500);
    }
  }
  await sb.from('staff_receipts').update({ je_id: null }).eq('id', r.id).eq('status', 'HANDED_IN');
  return c.json({ ok: true });
};

/** POST /accounting/petty-cash/receipts/:id/accounts { lines: [{ id, accountCode }] } — finance changes the account a
 *  receipt's lines book to after it was first saved (finance, 9 Dec 2026). Waiting for a check: the lines change. Checked
 *  on a float: its journal is reversed on the day it was booked and booked again on the new accounts, so the ledger
 *  reads as if the right account had been chosen at the check. Anything else (rejected, repaid, written off, paid back
 *  by voucher) is refused. Lines not named keep their account. */
const fromJournal = (l: ReceiptLineRow) => ({ accountCode: String(l.account_code), amountSen: Number(l.amount_sen), department: l.department, description: l.description,
  projectId: l.project_id == null ? null : Number(l.project_id), subDepartmentId: l.sub_department_id ?? null, unitId: l.unit_id ?? null });
export const changeReceiptAccountsHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const b = await bodyOf(c);
  const asked = Array.isArray(b?.lines) ? (b!.lines as Array<{ id?: unknown; accountCode?: unknown }>) : [];
  const want = new Map(asked.map(l => [String(l.id ?? ''), String(l.accountCode ?? '').trim()]));
  if (want.size === 0 || [...want.values()].some(v => !v)) return c.json({ error: 'validation', message: 'Choose the account for each line.' }, 422);
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  const checkedOnFloat = r.status === 'CHECKED' && !!r.float_id;
  if (r.status !== 'HANDED_IN' && !checkedOnFloat) {
    return c.json({ error: 'not_changeable', message: `${r.receipt_no} is ${String(r.status).toLowerCase().replace(/_/g, ' ')}: its account can no longer change here.` }, 409);
  }
  const current = (await linesOf(sb, [r.id])).get(r.id) ?? [];
  if ([...want.keys()].some(id => !current.some(l => l.id === id))) return c.json({ error: 'validation', message: 'A line is not on this receipt.' }, 422);
  const next = current.map(l => (want.has(l.id) ? { ...l, account_code: want.get(l.id)! } : l));
  if (next.every((l, i) => l.account_code === current[i]!.account_code)) return c.json({ ok: true, changed: 0 });
  if (checkedOnFloat && next.some(l => !l.account_code)) return c.json({ error: 'account_missing', message: 'Choose the account on every line.' }, 422);
  const bad = await receiptAccountProblem(sb, co.companyId, next.filter(l => l.account_code).map(l => String(l.account_code)));
  if (bad) return c.json({ error: 'account_not_allowed', message: bad }, 422);

  const setCodes = async (rows: ReceiptLineRow[]) => {
    for (const l of rows) {
      const { error } = await sb.from('staff_receipt_lines').update({ account_code: l.account_code }).eq('id', l.id).eq('receipt_id', r.id);
      if (error) return error.message as string;
    }
    return null;
  };
  if (!checkedOnFloat) {
    const err = await setCodes(next);
    return err ? c.json({ error: 'update_failed', message: err }, 500) : c.json({ ok: true, changed: want.size });
  }

  /* Checked: the journal goes back and is booked again, dated as it was. */
  const { data: jes, error: jeErr } = await sb.from('journal_entries').select('id, entry_date, reversed').eq('company_id', co.companyId).eq('source_type', 'CLM').eq('source_doc_no', r.receipt_no);
  if (jeErr) return c.json({ error: 'journal_read_failed', message: jeErr.message }, 500);
  const live = ((jes ?? []) as Array<{ id: string; entry_date: string; reversed: boolean | null }>).find(j => !j.reversed);
  if (!live) return c.json({ error: 'journal_missing', message: `${r.receipt_no} has no journal to correct; nothing was changed.` }, 409);
  const floatAccountCode = await floatAccountOf(sb, co.companyId, String(r.float_id));
  const err = await setCodes(next);
  if (err) { await setCodes(current); return c.json({ error: 'update_failed', message: err }, 500); }
  const rev = await reverseJournal(sb, { sourceType: 'CLM', jeId: live.id, companyId: co.companyId, entryDate: String(live.entry_date).slice(0, 10),
    narration: (o) => `Reversal of ${o.je_no}: petty cash receipt ${r.receipt_no} booked to another account` });
  if (!rev.ok || rev.status !== 'reversed') {
    await setCodes(current);
    return c.json({ error: 'journal_failed', message: `${r.receipt_no}: the journal could not be reversed (${rev.status}); nothing was changed.` }, 500);
  }
  const je = await postReceiptJournal(sb, co.companyId, { receiptNo: r.receipt_no, spendDate: String(r.spend_date).slice(0, 10), floatAccountCode, lines: next.map(fromJournal) });
  if (!je.ok) {
    /* Booked again as it was, so the receipt is never left without a journal. */
    await setCodes(current);
    const back = await postReceiptJournal(sb, co.companyId, { receiptNo: r.receipt_no, spendDate: String(r.spend_date).slice(0, 10), floatAccountCode, lines: current.map(fromJournal) });
    if (back.ok) await sb.from('staff_receipts').update({ je_id: (back as { jeId?: string }).jeId ?? null }).eq('id', r.id);
    return c.json({ error: 'journal_failed', message: `${r.receipt_no}: ${(je as { reason?: string }).reason ?? je.status}. The old account stays.` }, 500);
  }
  await sb.from('staff_receipts').update({ je_id: (je as { jeId?: string }).jeId ?? null, updated_at: now() }).eq('id', r.id);
  return c.json({ ok: true, changed: want.size });
};

/** PUT /accounting/petty-cash/receipts/:id/recoveries { unitId, amountSen | null } — finance sets or clears what a unit's
 *  owner pays back on a claim (chew, 23 Nov 2026, as on a payment request), until it is checked: from CHECKED the owner
 *  is charged (0363), and a charge made is changed on the owner's statement instead. The unit is one of the claim's
 *  lines' that is not a maintenance job's. */
export const setReceiptRecoveryHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const b = await bodyOf(c);
  const unitId = typeof b?.unitId === 'string' ? b.unitId : '';
  const amount = b?.amountSen == null ? null : Number(b.amountSen);
  if (!unitId) return c.json({ error: 'validation', message: 'Pick the unit.' }, 422);
  if (amount != null && !(Number.isInteger(amount) && amount > 0)) return c.json({ error: 'validation', message: 'Enter what the owner pays back, more than RM 0.00.' }, 422);
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (r.status !== 'HANDED_IN' && r.status !== 'REJECTED') {
    return c.json({ error: 'not_open', message: RECEIPT_CHARGED_STATUSES.has(r.status)
      ? `${r.receipt_no} is checked: what the owner pays back is changed on the owner's statement now.`
      : `${r.receipt_no} is ${r.status.toLowerCase().replace('_', ' ')}: nothing is paid back on it.` }, 409);
  }
  const onUnit = unitCaps((await linesOf(sb, [r.id])).get(r.id) ?? []).get(unitId) ?? 0;
  if (!onUnit) return c.json({ error: 'validation', message: 'That unit is not on this claim, or only for a maintenance job (its Who pays decides).' }, 422);
  if (amount != null && amount > onUnit) return c.json({ error: 'validation', message: 'The owner pays back no more than the claim spent on the unit.' }, 422);
  const { data: had } = await sb.from('staff_receipt_recoveries').select('adjustment_id').eq('receipt_id', r.id).eq('unit_id', unitId).maybeSingle();
  if ((had as { adjustment_id?: string | null } | null)?.adjustment_id) return c.json({ error: 'charged', message: 'The owner is already charged for this. Change it on the owner\'s statement.' }, 409);
  const res = amount == null
    ? await sb.from('staff_receipt_recoveries').delete().eq('receipt_id', r.id).eq('unit_id', unitId)
    : await sb.from('staff_receipt_recoveries').upsert({ receipt_id: r.id, unit_id: unitId, amount_sen: amount, set_by: (c.get('staff') as Staff | undefined)?.userId ?? null, set_at: now() }, { onConflict: 'receipt_id,unit_id' });
  if (res.error) return c.json({ error: 'save_failed', reason: res.error.message }, 500);
  return c.json({ ok: true, unitId, amountSen: amount });
};

export const rejectReceiptHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const reason = String((await bodyOf(c))?.reason ?? '').trim();
  if (!reason) return c.json({ error: 'reason_required', message: 'Say why the receipt is rejected.' }, 422);
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  const sb = c.get('supabase');
  /* finance, 7 Dec 2026: CLM-2611-008, a claim checked under the old Check step and paid some other way, sat under
     Make voucher with no way off the list. A checked claim nothing has paid is still rejectable: no float (its check
     posted a journal), no voucher paying it back, and no owner charged for it yet. */
  let from = 'HANDED_IN';
  if (r.status === 'CHECKED' && !r.float_id && !r.payback_pv_id) {
    const { data: charged } = await sb.from('staff_receipt_recoveries').select('adjustment_id').eq('receipt_id', r.id).not('adjustment_id', 'is', null).limit(1);
    if (((charged as unknown[] | null) ?? []).length > 0) {
      return c.json({ error: 'charged', message: `An owner is already charged for ${r.receipt_no}: undo that on the owner's statement first.` }, 409);
    }
    from = 'CHECKED';
  }
  if (!(await claim(sb, r.id, from, { status: 'REJECTED', reject_reason: reason.slice(0, 500), checked_by: who(c), checked_at: now() }))) {
    return c.json({ error: 'not_waiting', message: 'Only a receipt waiting for a check, or a checked claim nothing pays yet, can be rejected.' }, 409);
  }
  return c.json({ ok: true });
};

/** A purchase order issued from a receipt on a float that allows it (finance, 11 Dec 2026): the receipt names the PO, as a
 *  Claim to Me names the PO it paid for (0424), so finance sees its number beside the receipt. The keeper's cash paid the
 *  supplier, so the PO is not paid again. */
export const linkReceiptPoHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const poId = String((await bodyOf(c))?.purchaseOrderId ?? '').trim();
  if (!poId) return c.json({ error: 'validation', message: 'Name the purchase order.' }, 422);
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  const sb = c.get('supabase');
  const { data: fl } = r.float_id ? await sb.from('petty_cash_floats').select('id, can_issue_po').eq('company_id', co.companyId).eq('id', r.float_id).maybeSingle() : { data: null };
  if (!(fl as { can_issue_po?: boolean } | null)?.can_issue_po) {
    return c.json({ error: 'not_allowed', message: 'Purchase orders are not issued from this float. Turn it on in Change float first.' }, 409);
  }
  if (r.status === 'REJECTED') return c.json({ error: 'rejected', message: `${r.receipt_no} is rejected.` }, 409);
  const onLines = ((await linesOf(sb, [r.id])).get(r.id) ?? []).some(l => l.purchase_order_id);
  if (onLines || (r.purchase_order_id && r.purchase_order_id !== poId)) return c.json({ error: 'has_po', message: `${r.receipt_no} already names another purchase order.` }, 409);
  const { data: po } = await sb.from('purchase_orders').select('id, supplier_id').eq('company_id', co.companyId).eq('id', poId).maybeSingle();
  if (!po) return c.json({ error: 'po_not_found', message: 'That purchase order is not in this company.' }, 404);
  const patch: Record<string, unknown> = { purchase_order_id: poId };
  if (!r.supplier_id && (po as { supplier_id?: string | null }).supplier_id) patch.supplier_id = (po as { supplier_id: string }).supplier_id;
  const { error } = await sb.from('staff_receipts').update(patch).eq('company_id', co.companyId).eq('id', r.id);
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  return c.json({ ok: true });
};

export const repaidReceiptHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const b = (await bodyOf(c)) ?? {};
  const date = DATE.test(String(b.date ?? '')) ? String(b.date) : todayMyt();
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (r.status !== 'REJECTED' || !r.float_id) return c.json({ error: 'not_rejected', message: 'Only a rejected receipt paid from a float can be repaid.' }, 409);
  const sb = c.get('supabase');
  if (!(await claim(sb, r.id, 'REJECTED', { status: 'REPAID' }))) return c.json({ error: 'not_rejected', message: 'This receipt is no longer waiting to be repaid.' }, 409);
  const ev = await sb.from('petty_cash_events').insert({ float_id: r.float_id, kind: 'REPAID', amount_sen: Number(r.amount_sen), receipt_id: r.id, event_date: date, created_by: who(c) });
  if (ev.error && !isUniqueClash(ev.error)) {
    await claim(sb, r.id, 'REPAID', { status: 'REJECTED' });
    return c.json({ error: 'insert_failed', reason: ev.error.message }, 500);
  }
  return c.json({ ok: true });
};

export const writeOffReceiptHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const b = (await bodyOf(c)) ?? {};
  const accountCode = String(b.accountCode ?? '').trim();
  if (!accountCode) return c.json({ error: 'validation', message: 'Choose the account the loss is written off to.' }, 422);
  const date = DATE.test(String(b.date ?? '')) ? String(b.date) : todayMyt();
  const sb = c.get('supabase');
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (r.status !== 'REJECTED' || !r.float_id) return c.json({ error: 'not_rejected', message: 'Only a rejected receipt paid from a float can be written off.' }, 409);
  const bad = await receiptAccountProblem(sb, co.companyId, [accountCode]);
  if (bad) return c.json({ error: 'account_not_allowed', message: bad }, 422);
  if (!(await claim(sb, r.id, 'REJECTED', { status: 'WRITTEN_OFF', writeoff_account_code: accountCode }))) {
    return c.json({ error: 'not_rejected', message: 'This receipt is no longer waiting to be repaid or written off.' }, 409);
  }
  const je = await postWriteOffJournal(sb, co.companyId, { receiptNo: r.receipt_no, amountSen: Number(r.amount_sen), accountCode, date, floatAccountCode: await floatAccountOf(sb, co.companyId, r.float_id) });
  if (!je.ok) {
    await claim(sb, r.id, 'WRITTEN_OFF', { status: 'REJECTED', writeoff_account_code: null });
    return c.json({ error: 'journal_failed', message: (je as { reason?: string }).reason ?? je.status }, 409);
  }
  await sb.from('staff_receipts').update({ writeoff_je_id: (je as { jeId?: string }).jeId ?? null }).eq('id', r.id);
  return c.json({ ok: true });
};

export const returnedHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const f = await loadFloat(c, co.companyId);
  if (!f) return c.json({ error: 'not_found' }, 404);
  const b = (await bodyOf(c)) ?? {};
  const amount = Number(b.amountSen);
  if (!(Number.isInteger(amount) && amount > 0) || !DATE.test(String(b.date ?? ''))) return c.json({ error: 'validation', message: 'Enter the amount and the date.' }, 422);
  const { error } = await c.get('supabase').from('petty_cash_events').insert({ float_id: f.id, kind: 'RETURNED', amount_sen: amount, event_date: String(b.date), note: b.note ? String(b.note).slice(0, 300) : null, created_by: who(c) });
  if (error) return c.json({ error: 'insert_failed', reason: error.message }, 500);
  return c.json({ ok: true }, 201);
};

export const topUpHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const f = await loadFloat(c, co.companyId);
  if (!f || !f.active) return c.json({ error: 'not_found' }, 404);
  return raiseTopUp(c, co.companyId, f, String((await bodyOf(c))?.bankAccountCode ?? ''));
};

/** A draft voucher to the keeper bringing the float back to its amount, from the Petty cash page or by paying the
 *  keeper's top-up request on Payment requests (petty-cash-topup.ts): either way the float's open request rides it. */
export async function raiseTopUp(c: Ctx, companyId: number, f: FloatRow, bankAccountCode: string): Promise<Response> {
  const co = { companyId };
  const bank = bankAccountCode.trim();
  if (!bank) return c.json({ error: 'validation', message: 'Choose the bank the top-up is paid from.' }, 422);
  const sb = c.get('supabase');
  if (await isFloatAccountCode(sb, co.companyId, bank)) return c.json(NOT_A_BANK, 422);
  /* One top-up at a time: a draft already raised for this float is finished or cancelled first. */
  const { data: open } = await sb.from('payment_vouchers').select('id, pv_number, status').eq('company_id', co.companyId).eq('petty_cash_float_id', f.id).eq('status', 'DRAFT');
  if ((open ?? []).length > 0) return c.json({ error: 'top_up_open', message: `Voucher ${(open as Array<{ pv_number: string }>)[0].pv_number} already tops this float up.` }, 409);
  if (!f.account_code) return c.json({ error: 'float_account_missing', message: "Choose this float's petty cash account first." }, 409);
  const bal = (await floatBalances(sb, [f])).get(f.id)!;
  const amount = topUpAmount(Number(f.float_sen), bal.balanceSen);
  if (amount <= 0) return c.json({ error: 'nothing_to_top_up', message: 'The float is already at its amount.' }, 409);
  const [checked, names, depts] = await Promise.all([
    allRows<{ id: string; receipt_no: string }>((fr, t) => sb.from('staff_receipts').select('id, receipt_no').eq('company_id', co.companyId).eq('float_id', f.id).eq('status', 'CHECKED').is('topup_pv_id', null).order('id').range(fr, t)),
    staffNames(sb), departmentNames(sb),
  ]);
  const nos = checked.map(r => r.receipt_no).sort();
  const made = await claimsDeps.createVoucher(c, {
    payeeName: names.get(f.keeper_user_id) || 'Petty cash keeper', creditAccountCode: bank, purpose: 'OTHER',
    lines: [{ debitAccountCode: f.account_code, amountSen: amount, description: `Petty cash top-up — ${depts.get(f.department_id) ?? 'department'}`, department: 'shared' }],
    notes: nos.length ? `Top-up for receipts ${nos.join(', ')}` : 'Petty cash float',
  });
  if (!made.ok) return c.json(made.body, made.status as 400);
  const link = await sb.from('payment_vouchers').update({ petty_cash_float_id: f.id }).eq('id', made.id);
  if (link.error) {
    await dropDraft(sb, made.id);
    if (isUniqueClash(link.error)) return c.json({ error: 'top_up_open', message: 'Another top-up for this float was just raised.' }, 409);
    return c.json({ error: 'update_failed', reason: link.error.message }, 500);
  }
  /* The receipts this top-up covers are the ones checked now; a receipt checked later waits for the next one. */
  if (checked.length) await sb.from('staff_receipts').update({ topup_pv_id: made.id, updated_at: now() }).in('id', checked.map(r => r.id)).eq('status', 'CHECKED').is('topup_pv_id', null);
  await linkTopUpRequest(sb, co.companyId, f.id, made.id, amount);
  await sb.from('petty_cash_floats').update({ topup_requested_at: null }).eq('id', f.id);
  return c.json({ pvId: made.id, pvNumber: made.pvNumber, amountSen: amount }, 201);
}

type SavedBank = { bankName: string; accountNo: string; accountName: string | null };

/** Saved bank details for paying people back, per person: finance's own record first, else the HR employee record.
 *  Only read: a Direct Claim to Me keeps the bank given on it and never changes these (chew, 12 Nov 2026). */
export async function savedBanksOf(sb: any, companyId: number, userIds: string[]): Promise<Map<string, SavedBank>> {
  const ids = [...new Set(userIds)];
  const out = new Map<string, SavedBank>();
  if (ids.length === 0) return out;
  const [{ data: own }, { data: hr }] = await Promise.all([
    sb.from('staff_bank_details').select('user_id, bank_name, account_no, account_name').eq('company_id', companyId).in('user_id', ids),
    sb.schema('public').from('conts_employee_bank').select('user_id, bank_name, bank_account').in('user_id', ids),
  ]);
  for (const o of (own ?? []) as Array<{ user_id: string; bank_name: string; account_no: string; account_name: string | null }>) {
    out.set(String(o.user_id), { bankName: o.bank_name, accountNo: o.account_no, accountName: o.account_name });
  }
  /* A person on both rosters has two HR rows; the first with an account will do. */
  for (const h of (hr ?? []) as Array<{ user_id: string; bank_name: string | null; bank_account: string | null }>) {
    if (h.bank_account && !out.has(String(h.user_id))) out.set(String(h.user_id), { bankName: String(h.bank_name ?? ''), accountNo: String(h.bank_account), accountName: null });
  }
  return out;
}

/** Bank details for paying a person back: finance's own record first, else the HR employee record. */
export async function bankDetailsOf(sb: any, companyId: number, userId: string): Promise<SavedBank | null> {
  return (await savedBanksOf(sb, companyId, [userId])).get(userId) ?? null;
}

const digitsOf = (v: string) => v.replace(/[\s-]/g, '');
/** An account number shown to someone who may not read it whole: its last four digits. */
export const lastFour = (v: string) => `•••• ${digitsOf(v).slice(-4)}`;
/** Where a receipt finance pays back goes: the bank given on the claim (Direct Claim to Me), else the person's saved
 *  details; null when there is neither. differsFromSaved tells finance that the claim's account number is not the
 *  saved one, or that nothing is saved to compare it with. */
export function payBackBank(r: Pick<ReceiptRow, 'payee_bank_name' | 'payee_account_no' | 'payee_account_name'>, saved: SavedBank | null):
  (SavedBank & { fromClaim: boolean; differsFromSaved: boolean }) | null {
  if (r.payee_account_no) {
    return {
      bankName: r.payee_bank_name ?? '', accountNo: r.payee_account_no, accountName: r.payee_account_name ?? null, fromClaim: true,
      differsFromSaved: !saved || digitsOf(saved.accountNo) !== digitsOf(r.payee_account_no),
    };
  }
  return saved ? { ...saved, fromClaim: false, differsFromSaved: false } : null;
}

/** Two names alike but for case, spaces and punctuation. */
const lettersOf = (v: string) => v.replace(/[^\p{L}]/gu, '').toUpperCase();
export const sameName = (a: string, b: string): boolean => lettersOf(a) === lettersOf(b);

/** Who a claim's money goes to: the person who handed it in, or the name on the account when the claim gives one that is
 *  not theirs (chew, 16 Dec 2026: KENG hands claims in for others, so the money goes to another person's account). */
export function claimPayee(who: string, bank: ReturnType<typeof payBackBank>): string {
  return bank?.differsFromSaved && bank.accountName && !sameName(bank.accountName, who) ? bank.accountName : who;
}

export const receiptVoucherHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const bank = String((await bodyOf(c))?.bankAccountCode ?? '').trim();
  if (!bank) return c.json({ error: 'validation', message: 'Choose the bank the person is paid from.' }, 422);
  const sb = c.get('supabase');
  if (await isFloatAccountCode(sb, co.companyId, bank)) return c.json(NOT_A_BANK, 422);
  const r = await loadReceipt(c, co.companyId, c.req.param('id'));
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (r.float_id) return c.json({ error: 'paid_from_float', message: 'This receipt is paid from petty cash.' }, 409);
  if (r.status !== 'CHECKED' || r.payback_pv_id) return c.json({ error: 'not_checked', message: 'Check the receipt before paying it back.' }, 409);
  /* The bank given on a Direct Claim to Me wins over the saved details, which stay as they are. */
  const details = payBackBank(r, await bankDetailsOf(sb, co.companyId, r.submitter_user_id));
  if (!details) return c.json({ error: 'bank_details_missing', message: 'Bank details missing — add them before paying this person back.' }, 409);
  const lines = (await linesOf(sb, [r.id])).get(r.id) ?? [];
  const names = await staffNames(sb);
  const made = await claimsDeps.createVoucher(c, {
    payeeName: claimPayee(names.get(r.submitter_user_id) || 'Staff', details), creditAccountCode: bank, purpose: 'OTHER',
    lines: lines.map(l => ({ debitAccountCode: l.account_code, amountSen: Number(l.amount_sen), description: l.description ?? `Receipt ${r.receipt_no}`, department: l.department })),
    notes: `Pays back receipt ${r.receipt_no}. Bank: ${details.bankName} ${details.accountNo}${details.accountName ? ` (${details.accountName})` : ''}`,
  });
  if (!made.ok) return c.json(made.body, made.status as 400);
  /* One live voucher per receipt (a unique index): a second click loses here and its draft is dropped. */
  const link = await sb.from('payment_vouchers').update({ staff_receipt_id: r.id }).eq('id', made.id);
  if (link.error) {
    await dropDraft(sb, made.id);
    if (isUniqueClash(link.error)) return c.json({ error: 'already_vouchered', message: 'A voucher already pays this receipt back.' }, 409);
    return c.json({ error: 'update_failed', reason: link.error.message }, 500);
  }
  /* Each voucher line keeps its own receipt line's project, unit and sub-department (SOP 1.1) — set here, not on the
     new voucher, so one retired since the receipt was checked still pays it back. */
  for (const [i, l] of lines.entries()) {
    await sb.from('payment_voucher_lines').update({ project_id: l.project_id, unit_id: l.unit_id, sub_department_id: l.sub_department_id ?? null }).eq('pv_id', made.id).eq('line_no', i + 1);
  }
  const { data: won } = await sb.from('staff_receipts').update({ payback_pv_id: made.id, updated_at: now() }).eq('id', r.id).is('payback_pv_id', null).select('id').maybeSingle();
  if (!won) {
    await dropDraft(sb, made.id);
    return c.json({ error: 'already_vouchered', message: 'A voucher already pays this receipt back.' }, 409);
  }
  return c.json({ pvId: made.id, pvNumber: made.pvNumber }, 201);
};

export const listOverridesHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data, error } = await c.get('supabase').from('petty_cash_overrides').select('user_id, float_id').eq('company_id', co.companyId);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ overrides: ((data ?? []) as Array<{ user_id: string; float_id: string }>).map(o => ({ userId: o.user_id, floatId: o.float_id })) });
};

export const putOverridesHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const list = (await bodyOf(c))?.overrides;
  if (!Array.isArray(list) || list.length > 500) return c.json({ error: 'validation' }, 422);
  const rows = (list as Array<{ userId?: unknown; floatId?: unknown }>).map(o => ({ company_id: co.companyId, user_id: String(o.userId ?? '').trim(), float_id: String(o.floatId ?? '').trim() }));
  if (rows.some(r => !r.user_id || !r.float_id) || new Set(rows.map(r => r.user_id)).size !== rows.length) return c.json({ error: 'validation', message: 'Each person once, with a float.' }, 422);
  const sb = c.get('supabase');
  const floats = new Set((await floatsOf(sb, co.companyId, { activeOnly: true })).map(f => f.id));
  if (rows.some(r => !floats.has(r.float_id))) return c.json({ error: 'validation', message: 'Point people at an active float.' }, 422);
  const del = await sb.from('petty_cash_overrides').delete().eq('company_id', co.companyId);
  if (del.error) return c.json({ error: 'update_failed', reason: del.error.message }, 500);
  if (rows.length) { const ins = await sb.from('petty_cash_overrides').insert(rows); if (ins.error) return c.json({ error: 'update_failed', reason: ins.error.message }, 500); }
  return c.json({ ok: true });
};

/** A person's bank details: Ledger full only (account numbers are not for everyone with Ledger view). */
export const getStaffBankHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  return c.json({ details: await bankDetailsOf(c.get('supabase'), co.companyId, c.req.param('userId')) });
};

/** GET /accounting/staff-banks — every active staff member with the bank they are paid back to (chew, 18 Nov 2026: a
 *  page to keep them): finance's own record, else the HR employee record, else none. Ledger full only. */
export const listStaffBanksHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const [{ data: staff, error }, { data: depts }] = await Promise.all([
    sb.schema('public').from('conts_staff').select('id, full_name, department_id, active'),
    sb.schema('public').from('conts_departments').select('id, name'),
  ]);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const live = ((staff ?? []) as Array<{ id: string; full_name: string; department_id: string | null; active: boolean }>).filter((s) => s.active);
  const ids = live.map((s) => String(s.id));
  const [{ data: own }, saved] = await Promise.all([
    ids.length ? sb.from('staff_bank_details').select('user_id').eq('company_id', co.companyId).in('user_id', ids) : Promise.resolve({ data: [] }),
    savedBanksOf(sb, co.companyId, ids),
  ]);
  const ownSet = new Set(((own ?? []) as Array<{ user_id: string }>).map((o) => String(o.user_id)));
  const deptOf = new Map(((depts ?? []) as Array<{ id: string; name: string }>).map((d) => [String(d.id), d.name]));
  return c.json({
    staff: live.map((s) => {
      const bank = saved.get(String(s.id)) ?? null;
      return { userId: String(s.id), name: s.full_name, department: s.department_id ? deptOf.get(String(s.department_id)) ?? null : null,
        bank, source: bank ? (ownSet.has(String(s.id)) ? 'finance' : 'hr') : null };
    }).sort((a, b) => a.name.localeCompare(b.name)),
  });
};

export const putStaffBankHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const b = (await bodyOf(c)) ?? {};
  const bankName = String(b.bankName ?? '').trim();
  const accountNo = String(b.accountNo ?? '').replace(/\s+/g, '');
  const accountName = String(b.accountName ?? '').trim();
  if (!bankName || !/^\d{6,20}$/.test(accountNo) || !accountName) return c.json({ error: 'validation', message: 'Enter the bank, the account number (digits only) and the name on the account.' }, 422);
  const { error } = await c.get('supabase').from('staff_bank_details').upsert({
    company_id: co.companyId, user_id: c.req.param('userId'), bank_name: bankName, account_no: accountNo, account_name: accountName,
    checked_by: who(c), checked_at: now(), updated_at: now(),
  }, { onConflict: 'company_id,user_id' });
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  return c.json({ ok: true });
};

/** What finance's petty cash screens pick from: departments and staff (Property OS), the cash-in-hand accounts a float
 *  may book to (with the float already on each), banks to pay from (never a float's own account), and the accounts a
 *  receipt or a write-off may go to (never money or a control account). */
export const optionsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const [{ data: depts }, { data: staff }, accts, roles, live] = await Promise.all([
    sb.schema('public').from('conts_departments').select('id, name, kind, side'),
    sb.schema('public').from('conts_staff').select('id, full_name, department_id, active'),
    allRows<{ account_code: string; account_name: string; account_type: string; acc_money: boolean | null; special_type: string | null; parent_code: string | null; is_active: boolean | null }>((f, t) =>
      sb.from('accounts').select('account_code, account_name, account_type, acc_money, special_type, parent_code, is_active').eq('company_id', co.companyId).order('account_code').range(f, t)),
    resolveRoles(sb, co.companyId),
    floatsOf(sb, co.companyId),
  ]);
  const active = accts.filter(a => a.is_active === true);
  const headers = new Set(accts.map(a => a.parent_code).filter((p): p is string => !!p));
  const reserved = new Set([...CONTROL_ROLES.map(r => roles[r]), roles.CASH, roles.BANK_DEFAULT, roles.BANK_PAY_DEFAULT, roles.CUSTOMER_DEPOSITS]);
  const floatOn = new Map(live.filter(f => f.active && f.account_code).map(f => [String(f.account_code), f.id]));
  const everFloat = new Set(live.map(f => f.account_code).filter((x): x is string => !!x));
  const costable = active.filter(a => !headers.has(a.account_code) && a.acc_money !== true && !a.special_type && !reserved.has(a.account_code));
  return c.json({
    departments: ((depts ?? []) as Array<{ id: string; name: string; kind: string; side: string }>).map(d => ({ id: d.id, name: d.name, kind: d.kind, side: d.side })).sort((a, b) => a.name.localeCompare(b.name)),
    staff: ((staff ?? []) as Array<{ id: string; full_name: string; department_id: string | null; active: boolean }>).filter(s => s.active).map(s => ({ id: s.id, name: s.full_name, departmentId: s.department_id })).sort((a, b) => a.name.localeCompare(b.name)),
    floatAccounts: accts.filter(a => isFloatAccount(a, headers, roles.CASH)).map(a => ({ code: a.account_code, name: a.account_name, floatId: floatOn.get(a.account_code) ?? null })),
    banks: active.filter(a => a.acc_money === true && !everFloat.has(a.account_code)).map(a => ({ code: a.account_code, name: a.account_name })),
    expenseAccounts: costable.filter(a => a.account_type === 'EXPENSE').map(a => ({ code: a.account_code, name: a.account_name })),
    writeOffAccounts: costable.map(a => ({ code: a.account_code, name: a.account_name })),
  });
};
