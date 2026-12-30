// ----------------------------------------------------------------------------
// Paid, on the Unit report (chew, 21 Dec 2026: "我还钱才是开voucher", "我可能几个unit一次过完的", "合成一张"). The units ticked there
// are paid by one voucher, a line for each unit (Dr 400-0000 naming it) and the bank once for the whole; two when both
// shares and rents are ticked, as they are two suppliers. It goes into the ledger at once, with no Approve to wait for
// (chew, 23 Dec 2026: "不用等").
//
//   POST /payment-vouchers/owners { month, paidOn, bank?, units: [{ kind: PS | LT, unitId, statementId, amountSen }] }
//     -> { month, vouchers: [{ kind, ref, id, pvNumber, units, totalSen, posted, problem }] }
//
// All of it or nothing: every unit must be on the month's invoice for exactly this amount, with no voucher paying it yet,
// or none is made and the answer names the unit. Somebody without the right to approve leaves the voucher waiting for
// one who has it (`posted` false, no `problem`). A voucher made but refused by the ledger stays a draft and says why.
// Property OS calls this as the person who pressed Paid.
// ----------------------------------------------------------------------------
import { MONTH_RE } from '../acc/dashboard';
import { apControlOf, resolveRoles } from '../acc/rules';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { todayMyt } from '../scm/lib/my-time';
import { withVoucherKeys } from '../scm/lib/renovation-po-voucher';
import { fmtSen } from '../scm/shared/format';
import { OWNERS_OWED_FROM, ownersBill, unitNames, type OwnerKind } from './owner-invoices';
import { BadCall, DAY, id, inTurn, list, sen } from './owner-ledger-routes';
import { ownerLineKey, payingBanks, unitsPaid } from './owner-vouchers';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes it sits beside */
type Ctx = any;
type Raw = Record<string, unknown>;

/** What the voucher keeps of whom it pays (migration 0533): the month and kind, and each line's statement. */
export type OwnersPaid = { month: string; kind: OwnerKind; statementIds: Array<string | null> };
type UnitToPay = { kind: OwnerKind; unitId: string; statementId: string | null; amountSen: number };
type Payment = { month: string; paidOn: string; bank: string | null; units: UnitToPay[] };
type Voucher = { kind: OwnerKind; ref: string; id: string; pvNumber: string; units: number; totalSen: number; posted: boolean; problem: string | null };

const MAKE = ['scm.payment_voucher.create', 'scm.payment_voucher.write'];
const POST = ['scm.payment_voucher.check', 'scm.payment_voucher.approve'];

/** Replaceable in tests. Read when called: the voucher's own file opens this one. */
export const payOwnersDeps = {
  create: async (c: Ctx, body: Raw, owners: OwnersPaid): Promise<Response> => (await import('../scm/routes/payment-vouchers')).createPaymentVoucherCore(c, body, owners),
  post: async (c: Ctx): Promise<Response> => (await import('./pv-post-now')).postNowHandler(c),
  submit: async (c: Ctx): Promise<Response> => (await import('../scm/routes/payment-vouchers')).submitPaymentVoucherHandler(c),
};

function paymentOf(b: Raw): Payment {
  const month = String(b.month ?? ''), paidOn = String(b.paidOn ?? '');
  if (!MONTH_RE.test(month) || month < OWNERS_OWED_FROM) throw new BadCall(`Owners are paid here from ${OWNERS_OWED_FROM} on.`);
  if (!DAY.test(paidOn) || new Date(`${paidOn}T00:00:00Z`).toISOString().slice(0, 10) !== paidOn) throw new BadCall('Choose the day it was paid.');
  if (paidOn > todayMyt()) throw new BadCall('The payment date is still to come.');
  if (paidOn < `${month}-01`) throw new BadCall('The payment date is before the month it pays.');
  const units = list(b.units, 'Units').map((u): UnitToPay => {
    if (u.kind !== 'PS' && u.kind !== 'LT') throw new BadCall('A unit is a share or a rent.');
    const amountSen = sen(u.amountSen);
    if (amountSen <= 0) throw new BadCall('A unit is paid more than nothing.');
    return { kind: u.kind, unitId: id(u.unitId, 'A unit'), statementId: u.statementId == null ? null : id(u.statementId, 'A statement'), amountSen };
  });
  if (!units.length) throw new BadCall('Tick the units that were paid.');
  if (new Set(units.map(ownerLineKey)).size !== units.length) throw new BadCall('A unit is sent twice.');
  return { month, paidOn, bank: b.bank == null ? null : id(b.bank, 'The bank'), units };
}

/** The same request, on the transaction. */
const onTx = (c: Ctx, tx: any): Ctx => new Proxy(c, { get(t, k) {
  if (k === 'get') return (key: string) => (key === 'supabase' ? tx : t.get(key));
  const v = t[k];
  return typeof v === 'function' ? v.bind(t) : v;
} });
const reasonOf = (j: Raw): string => String(j.message ?? j.reason ?? j.error ?? 'The voucher was refused.');

/** The vouchers, as drafts. Throws, so that nothing of it stays, on the first unit that cannot be paid as asked. */
async function make(c: Ctx, tx: any, companyId: number, p: Payment): Promise<Voucher[]> {
  const banks = await payingBanks(tx, companyId);
  const bank = p.bank ? banks.find((b) => b.code === p.bank) : banks.find((b) => b.isDefault);
  if (!bank) throw new Error(p.bank ? `${p.bank} is not a bank vouchers are paid from.` : 'Choose the bank it was paid from.');
  const names = await unitNames(tx, p.units.map((u) => u.unitId));
  const nameOf = (u: UnitToPay): string => names.get(u.unitId)!;
  const roles = await resolveRoles(tx, companyId);
  const made: Voucher[] = [];
  for (const kind of ['PS', 'LT'] as const) {
    const units = p.units.filter((u) => u.kind === kind).sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'en', { numeric: true }));
    if (!units.length) continue;
    const { ref, what, supplier, invoice } = await ownersBill(tx, companyId, p.month, kind);
    if (!invoice || !supplier) throw new Error(`${ref} is not in the books yet. Press Record in the books first.`);
    const owed = new Map(invoice.lines.map((l) => [ownerLineKey(l), l.amountSen]));
    const paid = await unitsPaid(tx, companyId, p.month, kind);
    for (const u of units) {
      const now = owed.get(ownerLineKey(u)), by = paid.get(ownerLineKey(u));
      if (by) throw new Error(`${nameOf(u)} is already on ${by.pvNumber}.`);
      if (now !== u.amountSen) throw new Error(`${nameOf(u)}: the books owe ${now == null ? 'nothing' : fmtSen(now)} for ${ref}, not ${fmtSen(u.amountSen)}. Open the Unit report again.`);
    }
    const totalSen = units.reduce((n, u) => n + u.amountSen, 0);
    const body = {
      payeeName: supplier.name ?? supplier.code, supplierId: supplier.id, purpose: 'SUPPLIER_PAYMENT', currency: 'MYR', exchangeRate: 1,
      creditAccountCode: bank.code, voucherDate: p.paidOn, notes: `${what}, ${ref.slice(3)}, ${units.length === 1 ? '1 unit' : `${units.length} units`}`,
      lines: units.map((u) => ({ debitAccountCode: apControlOf(roles, supplier), description: `${nameOf(u)}, ${ref}`, amountSen: u.amountSen, unitId: u.unitId })),
      allocations: [{ apInvoiceId: invoice.id, amountSen: totalSen }],
    };
    const answer = await payOwnersDeps.create(onTx(c, tx), body, { month: p.month, kind, statementIds: units.map((u) => u.statementId) });
    const pv = (await answer.json()) as Raw;
    if (answer.status !== 201) throw new Error(reasonOf(pv));
    made.push({ kind, ref, id: String(pv.id), pvNumber: String(pv.pvNumber), units: units.length, totalSen, posted: false, problem: null });
  }
  return made;
}

/** One voucher into the ledger, or handed to someone who may approve it. */
async function settle(c: Ctx, v: Voucher, mayPost: boolean): Promise<void> {
  try {
    const answer = await (mayPost ? payOwnersDeps.post : payOwnersDeps.submit)(withVoucherKeys(c, v.id, []));
    const out = ((await answer.json().catch(() => null)) as Raw | null) ?? {};
    v.posted = mayPost && answer.ok;
    const left = Array.isArray(out.settleErrors) ? out.settleErrors.join(' ') : '';
    v.problem = !answer.ok ? reasonOf(out) : left || null;
  } catch (e) {
    v.problem = (e as Error).message;
  }
  // eslint-disable-next-line no-console
  if (v.problem) console.error('[owner-payments] made, not finished:', v.pvNumber, v.problem);
}

export async function payOwnersHandler(c: Ctx): Promise<Response> {
  const may = (keys: string[]): boolean => keys.every((k) => hasHouzsPerm(c, k));
  if (!may(MAKE)) return c.json({ error: 'forbidden', message: 'Paying owners needs Edit on the Ledger.' }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let p: Payment;
  try { p = paymentOf(((await c.req.json()) as Raw | null) ?? {}); } catch (e) {
    return c.json({ error: 'bad_call', message: e instanceof BadCall ? e.message : 'The call could not be read.' }, 400);
  }
  const done = await inTurn(c, async (tx) => ({ vouchers: await make(c, tx, co.companyId, p) }));
  if (!done.ok) return done;
  const { vouchers } = (await done.json()) as { vouchers: Voucher[] };
  for (const v of vouchers) await settle(c, v, may(POST));
  /* As they now stand: checked, a draft takes its own number (TC-HPV-...), and one may be in the ledger although its bill
     could not be marked paid. */
  const { data } = await c.get('supabase').from('payment_vouchers').select('id, pv_number, status').eq('company_id', co.companyId).in('id', vouchers.map((v) => v.id));
  const now = new Map(((data ?? []) as Raw[]).map((v) => [String(v.id), v]));
  return c.json({ month: p.month, vouchers: vouchers.map((v) => {
    const at = now.get(v.id);
    return at ? { ...v, pvNumber: String(at.pv_number), posted: at.status === 'POSTED' } : v;
  }) });
}
