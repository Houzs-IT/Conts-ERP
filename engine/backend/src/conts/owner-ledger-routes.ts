// ----------------------------------------------------------------------------
// What owners are owed, from Property OS to the ledger (forwarded calls only; office staff). Property OS knows the owners'
// statements and bills, the engine the books, so Property OS sends them whole and the engine works out what to write:
//   POST /owner-ledger/bills  { credits: [{ id, unitId, amountSen, on, text, bill, tenantPays? }], check? } -> { booked, takenBack, left }
//        every bill an owner paid for us, from November 2026 (owner-bills.ts); asked again while `left` is not 0
//   POST /owner-ledger/month  { month, lines: [{ kind: PS | LT, statementId, unitId, payoutSen, o2: [{ id, amountSen, text,
//        bill, late, carried }] }], managed: [{ unitId, feeSen, bills: [{ kind, amountSen, text }], tenantPays, o2 }],
//        rents: [{ unitId, amountSen }], waitingStatements, waitingUnits, check? }
//        -> { month, kinds: Standing[] }; with `check` and `owed`, also `owed`: each unit on the month's two invoices and
//        the voucher that pays it, as pos.owners_owed gives them
//        a month's two AP invoices to owners (owner-invoices.ts), our part of the units we only manage, and the rent of the
//        units we rent to let on, income in the month (month-entries.ts)
// With `check` nothing is written: `left` is how many bills are still to record, `kinds` how the invoices stand, and a
// month says too which banks its owners can be paid from (`banks`, for Paid: owner-payments.ts).
// ----------------------------------------------------------------------------
import { MONTH_RE } from '../acc/dashboard';
import { loadLedgerSettings } from '../acc/ledger-settings';
import { companyDocPrefix, requireActiveCompanyId } from '../scm/lib/companyScope';
import { todayMyt } from '../scm/lib/my-time';
import { runScmPgCommand } from '../scm/lib/pg-supabase-transaction';
import { openTrail, trailOf } from './books-history';
import { entryStanding, planManaged, planRents, saveEntry, type EntryPlan } from './month-entries';
import { plannedBills, saveOwnerBills, type OwnerCredit } from './owner-bills';
import { OWNERS_OWED_FROM, ownersBill, planOwnerMonth, saveOwnerMonth, standingOf, type KindPlan, type OwnerKind, type OwnerMonth } from './owner-invoices';
import type { O2Item } from './owner-o2';
import { ownerLineKey, payingBanks, unitsPaid } from './owner-vouchers';
import type { Staff } from './staff-identity';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context, untyped as in the routes it sits beside */
type Ctx = any;
type Raw = Record<string, unknown>;

export const DAY = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ID = /^[A-Za-z0-9_:.-]{1,80}$/;
/** Far above a month's units or a year's bills: a call with more is not one Property OS makes. */
const MAX_ROWS = 5_000;
/** One owners' entry is written at a time: two calls at once would each take the same entry back. */
const LOCK = 4_050_005;

export class BadCall extends Error {}
export const id = (v: unknown, what: string): string => { if (typeof v === 'string' && ID.test(v)) return v; throw new BadCall(`${what} is not named.`); };
export const list = (v: unknown, what: string): Raw[] => { if (Array.isArray(v) && v.length <= MAX_ROWS) return v as Raw[]; throw new BadCall(`${what}: a list of up to ${MAX_ROWS} is expected.`); };
export const sen = (v: unknown): number => { if (Number.isSafeInteger(v)) return v as number; throw new BadCall('An amount is not in whole sen.'); };
const words = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null);
const billKinds = (v: unknown): string[] => list(v, 'Bills').map((k) => id(k, 'A bill'));
const o2Of = (v: unknown, unitId: string, more: Partial<O2Item> = {}): O2Item[] => list(v, 'O2').map((x) => ({
  id: x.id == null ? null : id(x.id, 'An O2'), unitId, amount: sen(x.amountSen), text: words(x.text, 300), bill: words(x.bill, 40), late: x.late === true, carried: x.carried === true, ...more,
}));

function creditsOf(b: Raw): OwnerCredit[] {
  const credits = list(b.credits, 'Credits').map((x) => {
    const on = String(x.on ?? ''), amount = sen(x.amountSen);
    if (!DAY.test(on)) throw new BadCall('A credit has no day.');
    if (amount <= 0) throw new BadCall('A credit is above zero.');
    return { id: id(x.id, 'A credit'), unitId: id(x.unitId, "A credit's unit"), amount, on, text: words(x.text, 300), bill: words(x.bill, 40), ...(x.tenantPays == null ? {} : { tenantPays: billKinds(x.tenantPays) }) };
  });
  if (new Set(credits.map((c) => c.id)).size !== credits.length) throw new BadCall('A credit is sent twice.');
  return credits;
}

function monthOf(b: Raw): OwnerMonth {
  const month = String(b.month ?? '');
  if (!MONTH_RE.test(month) || month < OWNERS_OWED_FROM) throw new BadCall(`Owners are recorded here from ${OWNERS_OWED_FROM} on.`);
  const lines = list(b.lines, 'Units').map((l) => {
    const unitId = id(l.unitId, 'A unit'), payoutSen = sen(l.payoutSen);
    if (l.kind !== 'PS' && l.kind !== 'LT') throw new BadCall('A unit is a share or a rent.');
    if (payoutSen < 0) throw new BadCall('An owner is not paid less than nothing.');
    return { kind: l.kind as OwnerKind, statementId: l.statementId == null ? null : id(l.statementId, 'A statement'), unitId, payoutSen, o2: o2Of(l.o2, unitId) };
  });
  if (new Set(lines.map((l) => `${l.statementId ?? ''}|${l.unitId}`)).size !== lines.length) throw new BadCall('A unit is sent twice.');
  const managed = b.managed === undefined ? null : list(b.managed, 'Managed units').map((u) => {
    const unitId = id(u.unitId, 'A unit'), feeSen = sen(u.feeSen), tenantPays = billKinds(u.tenantPays);
    const bills = list(u.bills, 'Bills').map((x): O2Item => ({ id: null, unitId, amount: -sen(x.amountSen), text: words(x.text, 300), bill: id(x.kind, 'A bill'), tenantPays }));
    if (feeSen < 0 || bills.some((x) => x.amount > 0)) throw new BadCall('A fee or a bill is not less than nothing.');
    return { unitId, feeSen, items: [...bills, ...o2Of(u.o2, unitId, { tenantPays })] };
  });
  if (new Set(managed?.map((u) => u.unitId)).size !== (managed ?? []).length) throw new BadCall('A unit is sent twice.');
  const rents = b.rents === undefined ? null : list(b.rents, 'Rents').map((r) => ({ unitId: id(r.unitId, 'A unit'), amountSen: sen(r.amountSen) }));
  if (rents?.some((r) => r.amountSen < 0)) throw new BadCall('A rent is not less than nothing.');
  if (new Set(rents?.map((r) => r.unitId)).size !== (rents ?? []).length) throw new BadCall('A rent is sent twice.');
  return { month, lines, managed, rents, waitingStatements: list(b.waitingStatements, 'Waiting').map((v) => id(v, 'A statement')), waitingUnits: list(b.waitingUnits, 'Waiting').map((v) => id(v, 'A unit')) };
}

/** Reads the call, or says what is wrong with it; field staff keep no books. */
export async function readCall<T>(c: Ctx, parse: (b: Raw) => T): Promise<{ call: T; raw: Raw; companyId: number } | { no: Response }> {
  if ((c.get('staff') as Staff).field) return { no: c.json({ error: 'forbidden', message: 'These entries are made by the office.' }, 403) };
  const co = requireActiveCompanyId(c);
  if (!co.ok) return { no: c.json(co.refusal, 409) };
  try {
    const raw = ((await c.req.json()) as Raw | null) ?? {};
    return { call: parse(raw), raw, companyId: co.companyId };
  } catch (e) {
    return { no: c.json({ error: 'bad_call', message: e instanceof BadCall ? e.message : 'The call could not be read.' }, 400) };
  }
}

/** One at a time and all or nothing. The ledger's reason comes back when it refuses. */
export const inTurn = (c: Ctx, work: (tx: any) => Promise<object>): Promise<Response> => runScmPgCommand(c, async (tx) => {
  const turn = await (tx as any).rpc('pg_try_advisory_lock', { key: LOCK });
  if (turn.data !== true) return c.json({ error: 'busy', message: 'What owners are owed is being recorded now. Try again in a moment.' }, 409);
  try {
    return c.json(await work(tx));
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[owner-ledger] nothing written:', (e as Error).message);
    return c.json({ error: 'not_booked', message: `Nothing was recorded. ${(e as Error).message}` }, 409);
  }
});

export async function ownerBillsHandler(c: Ctx): Promise<Response> {
  const got = await readCall(c, creditsOf);
  if ('no' in got) return got.no;
  const sb = c.get('supabase');
  const settings = await loadLedgerSettings(sb, got.companyId);
  if (!settings.ok) return c.json({ error: 'read_failed', message: 'The ledger settings could not be read.' }, 500);
  let planned;
  try { planned = await plannedBills(sb, got.companyId, got.call, todayMyt(), settings.settings.ledgerStartDate); } catch (e) {
    return c.json({ error: 'read_failed', message: (e as Error).message }, 500);
  }
  if (got.raw.check === true) {
    try { return c.json(await saveOwnerBills(sb, got.companyId, planned, 0)); } catch (e) { return c.json({ error: 'read_failed', message: (e as Error).message }, 500); }
  }
  return inTurn(c, (tx) => saveOwnerBills(tx, got.companyId, planned));
}

/** Each unit on a month's two bills to owners, with the voucher that pays it: what pos.owners_owed gives Property OS,
 *  for one that reads these books only through this engine. */
async function owedUnits(db: any, companyId: number, month: string): Promise<Array<{ kind: 'PS' | 'LT'; statementId: string | null; unitId: string; sen: number; paidBy: { no: string; on: string; posted: boolean } | null }>> {
  const out = [];
  for (const kind of ['PS', 'LT'] as const) {
    const invoice = (await ownersBill(db, companyId, month, kind)).invoice;
    if (!invoice) continue;
    const paid = await unitsPaid(db, companyId, month, kind);
    for (const l of invoice.lines) {
      const by = paid.get(ownerLineKey(l));
      out.push({ kind, statementId: l.statementId, unitId: l.unitId, sen: l.amountSen, paidBy: by ? { no: by.pvNumber, on: by.paidOn, posted: by.posted } : null });
    }
  }
  return out;
}

export async function ownerMonthHandler(c: Ctx): Promise<Response> {
  const got = await readCall(c, monthOf);
  if ('no' in got) return got.no;
  const { call, companyId } = got;
  const entriesOf = async (db: any): Promise<EntryPlan[]> => [
    ...(call.managed ? [await planManaged(db, companyId, call.month, call.managed, call.waitingUnits)] : []),
    ...(call.rents ? [await planRents(db, companyId, call.month, call.rents, call.waitingUnits)] : []),
  ];
  const answer = (bills: KindPlan[], entries: EntryPlan[]) => ({ month: call.month, kinds: [...bills.map(standingOf), ...entries.map(entryStanding)] });
  if (got.raw.check === true) {
    const sb = c.get('supabase');
    try {
      const [bills, entries, banks] = await Promise.all([planOwnerMonth(sb, companyId, call), entriesOf(sb), payingBanks(sb, companyId)]);
      /* `owed`: asked for by a Property OS that cannot read these books itself, the store review copy. */
      return c.json({ ...answer(bills, entries), banks, ...(got.raw.owed === true ? { owed: await owedUnits(sb, companyId, call.month) } : {}) });
    } catch (e) { return c.json({ error: 'read_failed', message: (e as Error).message }, 500); }
  }
  /* The month's invoices were entered, changed or cancelled by whoever had it recorded (books-history.ts). */
  const asked = await openTrail(c, 'AP_INVOICE', 'UPDATE', companyId);
  if ('resp' in asked) return asked.resp;
  const kept: Array<() => Promise<void>> = [];
  const res = await inTurn(c, async (tx) => {
    const bills = await planOwnerMonth(tx, companyId, call), entries = await entriesOf(tx);
    const moving = await Promise.all(bills.filter((p) => !p.refused && !p.sameInvoice).map(async (p) => ({ p, had: p.had, trail: await trailOf(c, 'AP_INVOICE', companyId, p.had?.id) })));
    await saveOwnerMonth(tx, companyId, bills, c.get('staff') as Staff, companyDocPrefix(c));
    for (const e of entries) await saveEntry(tx, companyId, e);
    for (const { p, had, trail } of moving) {
      kept.push(() => trail.keep(!had ? 'CREATE' : p.had ? 'UPDATE' : 'CANCEL', { id: p.had?.id, note: `Follows the Unit report of ${call.month}` }));
    }
    return answer(bills, entries);
  });
  if (res.ok) for (const keep of kept) await keep();
  return res;
}

export function ownerLedgerRoutes(r: { post: (p: string, h: (c: Ctx) => Promise<Response>) => unknown }): void {
  r.post('/owner-ledger/bills', ownerBillsHandler);
  r.post('/owner-ledger/month', ownerMonthHandler);
}
