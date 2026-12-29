/** What owners are owed, from their statements here to the books (the engine; chew, 21 and 22 Dec 2026).
 *
 *  - A bill an owner paid for us is owed from the day it is entered ("单录进的时候就当我欠业主"): every such O2 credit from
 *    November 2026 goes to the books after it changes (recordOwnerBills; engine: conts/owner-bills.ts).
 *  - A month's final statements are what we owe for the month ("应该先记欠账，然后payment还钱"): two AP invoices, one of the
 *    owners' shares and one of the rents, a line for each unit ("开一张list 全部"), recorded after Make final or from the
 *    Unit report (recordOwners; engine: conts/owner-invoices.ts). October 2026 and before are in AutoCount.
 *  - With it go two entries that owe nobody anything (chew agreed, 22 Dec 2026; engine: conts/month-entries.ts): the rent of
 *    the units we rent to let on, which their tenants pay ahead, income in the month it is for; and what is ours of the
 *    units we only manage, whose rent is money we hold for their owners: our fee, and the bills we paid for them. Those
 *    owners are paid by a voucher when the rent comes in, so they are on neither bill.
 *  - And with it, what guests paid goes to the months they stayed (recordStays; engine: conts/stay-months.ts), as it does
 *    each time a payout goes into the books.
 *  - The units ticked as paid there pay those bills, in one voucher of each ("我还钱才是开voucher"; payOwners; engine:
 *    conts/owner-payments.ts). Which are paid is read from the books (ownersOwed), never kept here.
 *
 *  Every list goes whole every time and the engine works out what to write, so a call sent twice, or missed and sent later,
 *  leaves the books the same. A draft statement is sent as waiting, which keeps what the books have: unlocking a final
 *  statement moves nothing until it is final again. */
import { type Env, all, audit, fail, json, one } from './db';
import type { Session } from './auth';
import { can } from './access';
import { forwardClaims } from './claimsForward';
import { auditMany } from './history';
import { sideKey } from './reviewSide';
import { unitLabel } from './lockGuards';
import { classifyCost, costLabel, isLate, loadUnits, tenancyRentFor, termsFor, unitForMonth, type Terms, type UnitRow } from './ownerStatement';
import { ownersOwed, type BookedUnit, type PaidBy } from './ownersOwed';
import { scmEngineConfigured, writeAsPerson } from './scmEngine';
import { isRented, leaseRents, nonRentalUnits, rentOutIncome, secondListings } from './unitReport';

export const OWNERS_OWED_FROM = '2026-11';

/* ------------------------------------------------------------------ the month ---------------------------------- */

/** PS: a share of the income (a unit with no contract too). LT: a rent. */
export type OwedKind = 'PS' | 'LT';
/** A unit on one of the month's statements, with our share of it, and the O2 on a final one. Money in sen. */
export interface StatementUnit { statementId: string; state: string; unitId: string; model: string | null; payout: number; ours: number }
export interface StatementO2 { statementId: string; unitId: string; id: string | null; amountSen: number; text: string | null; bill: string | null; late: boolean; carried: boolean }
export interface OwedLine { kind: OwedKind; statementId: string | null; unitId: string; payoutSen: number; o2: Omit<StatementO2, 'statementId' | 'unitId'>[] }
/** A unit we only manage and let by the month (src/lib/managedRent.ts). `let`: its contract covers the month, so its
 *  statement has the rent, or our fee on it. `tenantPays`: the bills its tenant pays. */
export interface ManagedUnit { let: boolean; tenantPays: readonly string[] }
/** What there is of one beside its O2. On its final statement, the rent or our fee (`rent`), and each bill taken off; on
 *  none (`statementId` null), a bill of the month it leaves off: the tenant's, or any when the owner collects the rent. */
export interface ManagedLine { statementId: string | null; unitId: string; rent: boolean; kind: string; amountSen: number; text: string | null }
export interface OwnersMonth {
  month: string; lines: OwedLine[]; waitingStatements: string[]; waitingUnits: string[];
  /** The rent of each unit we rent to let on, from its tenant: income in the month, and nobody is owed it. */
  rents: { unitId: string; amountSen: number }[];
  /** What is ours of each unit we only manage: our fee, and what else comes off the money we hold for its owner, or goes
   *  onto it: every bill we paid for it, whoever pays it back, and its O2. */
  managed: { unitId: string; feeSen: number; tenantPays: string[]; bills: { kind: string; amountSen: number; text: string | null }[]; o2: OwedLine['o2'] }[];
  /** Units on a final statement that go nowhere: one below zero, made final before what it is short was moved on
   *  (carryOver.ts), and one we only manage, made final before its rent or our fee was on the statement. */
  leftOff: { unitId: string; why: 'below_zero' | 'without_rent'; payoutSen: number }[];
}

const kindOf = (u: StatementUnit): OwedKind => (isRented(u.model) ? 'LT' : 'PS');

/** The month as the books take it, from its statements. `mainOf`: a second listing's main one, which it counts under as
 *  on the Unit report; `managed`: the units we only manage, and `managedLines` what there is of them; `leases`: the rent of
 *  each unit we rent to let on (RTR), and `rentOut` what its tenant owes for the month. Such a unit is on a statement only
 *  when it has O2, and without the rent. With no statement it goes with the month's first final one. */
export function ownersMonthOf(month: string, units: readonly StatementUnit[], o2: readonly StatementO2[], f: {
  mainOf: ReadonlyMap<string, string>; managed: ReadonlyMap<string, ManagedUnit>; managedLines: readonly ManagedLine[];
  leases: ReadonlyMap<string, number>; rentOut: ReadonlyMap<string, number>;
}): OwnersMonth {
  const key = (statementId: string, unitId: string) => `${statementId}|${unitId}`;
  const rowOf = new Map(units.map(u => [key(u.statementId, u.unitId), u]));
  const under = (u: StatementUnit): string => {
    const main = rowOf.get(key(u.statementId, f.mainOf.get(u.unitId) ?? ''));
    return main && kindOf(main) === kindOf(u) && f.managed.has(main.unitId) === f.managed.has(u.unitId) ? main.unitId : u.unitId;
  };
  const o2Of = new Map<string, OwedLine['o2']>();
  for (const { statementId, unitId, ...x } of o2) {
    const k = key(statementId, unitId);
    if (x.amountSen) o2Of.set(k, [...(o2Of.get(k) ?? []), x]);
  }

  const lines = new Map<string, OwedLine>(), managed = new Map<string, OwnersMonth['managed'][number]>();
  const waitingStatements = new Set<string>(), waitingUnits = new Set<string>(), leftOff: OwnersMonth['leftOff'] = [];
  const billsSent = new Set<string>();
  for (const u of units) {
    const unitId = under(u);
    if (u.state === 'provisional') { waitingStatements.add(u.statementId); waitingUnits.add(unitId); continue; }
    const itsO2 = o2Of.get(key(u.statementId, u.unitId)) ?? [], m = f.managed.get(u.unitId);
    if (m) {
      const own = f.managedLines.filter(l => l.unitId === u.unitId && (l.statementId ? l.statementId === u.statementId : !billsSent.has(u.unitId)));
      if (m.let && !own.some(l => l.rent)) { leftOff.push({ unitId, why: 'without_rent', payoutSen: u.payout }); continue; }
      billsSent.add(u.unitId);
      const ours = managed.get(unitId) ?? { unitId, feeSen: 0, tenantPays: [...m.tenantPays], bills: [], o2: [] };
      ours.feeSen += u.ours;
      ours.bills.push(...own.filter(l => !l.rent && l.amountSen).map(({ kind, amountSen, text }) => ({ kind, amountSen, text })));
      ours.o2.push(...itsO2);
      managed.set(unitId, ours);
      continue;
    }
    const line = lines.get(key(u.statementId, unitId)) ?? { kind: kindOf(u), statementId: u.statementId, unitId, payoutSen: 0, o2: [] };
    line.payoutSen += u.payout + (f.leases.get(u.unitId) ?? 0);
    line.o2.push(...itsO2);
    lines.set(key(u.statementId, unitId), line);
  }
  const anyFinal = units.some(u => u.state !== 'provisional'), listed = new Set(units.map(u => u.unitId));
  for (const [unitId, rent] of f.leases) {
    if (listed.has(unitId) || rent <= 0) continue;
    if (anyFinal) lines.set(key('', unitId), { kind: 'LT', statementId: null, unitId, payoutSen: rent, o2: [] });
    else waitingUnits.add(unitId);
  }
  const rents: OwnersMonth['rents'] = [];
  for (const [unitId, amountSen] of f.rentOut) {
    if (amountSen <= 0 || waitingUnits.has(unitId)) continue;
    if (anyFinal) rents.push({ unitId, amountSen });
    else waitingUnits.add(unitId);
  }

  const out: OwnersMonth = { month, lines: [], rents, managed: [...managed.values()], waitingStatements: [...waitingStatements], waitingUnits: [...waitingUnits], leftOff };
  for (const l of lines.values()) {
    if (l.payoutSen < 0) leftOff.push({ unitId: l.unitId, why: 'below_zero', payoutSen: l.payoutSen });
    else if (l.payoutSen || l.o2.length) out.lines.push(l);
  }
  return out;
}

/** The units with their contracts, and which of them the company keeps for its own use. */
interface Contracts { units: UnitRow[]; ownUse: ReadonlySet<string> }
async function contractsOf(env: Env): Promise<Contracts> {
  const [units, ownUse] = await Promise.all([loadUnits((sql, ...args) => all(env, sql, ...args)), nonRentalUnits(env)]);
  return { units, ownUse };
}
/** The month's terms of a unit we only manage and let by the month; null for any other. */
function managedTerms(c: Contracts, u: UnitRow, month: string): Terms | null {
  const t = termsFor(unitForMonth(u, month), 0);
  return t.rentBy && !c.ownUse.has(u.id) ? t : null;
}

/* A difference on an earlier, closed month, carried here by the locks or by Airbnb reconciliation: part of what the owner
   is paid for the stays, not a bill or a payment. */
const LATE_SQL = `(COALESCE(a.source, '') IN ('stage_lock', 'airbnb_recon') OR COALESCE(a.reference, '') LIKE 'stage-lock:%' OR COALESCE(a.reference, '') LIKE 'final-unlock:%')`;
/* What a unit was short and the owner still owes us, as the statement moves it on, and as the later month or the owner's other
   unit takes it back (src/lib/carryOver.ts). */
const CARRIED_SQL = `(l.category IN ('carried', 'other_unit') OR COALESCE(l.reference, '') LIKE 'carry:%')`;
/* A credit owed since it was entered, so already in the books when its month is made final. One on hold is in doubt and one
   settled was paid another way: neither is owed from here. */
const ENTERED_SQL = `(a.amount > 0 AND a.state = 'open' AND a.unit_id IS NOT NULL AND a.occurred_on >= '${OWNERS_OWED_FROM}-01' AND NOT ${LATE_SQL})`;

/** What there is of the units we only manage beside their O2 (ManagedLine), for the month. */
async function managedLinesOf(env: Env, month: string, units: readonly UnitRow[]): Promise<ManagedLine[]> {
  if (!units.length) return [];
  const ids = JSON.stringify(units.map(u => u.id)), contractsBy = new Map(units.map(u => [u.id, u.history]));
  const rows = await all<{ statement_id: string | null; unit_id: string; rent: boolean; category: string; description: string | null; amount: number | string; task_kind: string | null; rolled: boolean; incurred_on: string; deduct_month: string }>(env, `
    SELECT l.id, l.statement_id, l.unit_id, l.line_type = 'gross' AS rent, l.category, l.description, abs(l.amount) AS amount, NULL AS task_kind, false AS rolled, '' AS incurred_on, '' AS deduct_month
    FROM statement_lines l JOIN owner_statements s ON s.id = l.statement_id
    WHERE s.period_start = ? AND s.state <> 'provisional' AND l.unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
      AND (l.line_type = 'expense' OR (l.line_type = 'gross' AND l.category IN ('long_term_rent', 'rent_fee')))
    UNION ALL
    SELECT e.id, NULL, e.unit_id, false, e.category, e.description, e.amount, t.kind, e.rolled, e.incurred_on, e.deduct_month
    FROM expenses e LEFT JOIN tasks t ON t.id = e.task_id
    WHERE e.deduct_month = ? AND e.charge_to = 'owner' AND NOT e.record_only AND e.unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
      AND NOT EXISTS (SELECT 1 FROM statement_lines l JOIN owner_statements s ON s.id = l.statement_id WHERE l.expense_id = e.id AND s.state <> 'provisional')
    ORDER BY unit_id, id`, `${month}-01`, ids, month, ids);
  return rows.map(r => {
    /* On a statement the kind is the deduction's, off it the bill's own. */
    const kind = r.statement_id ? r.category : classifyCost({ category: r.category, description: r.description ?? '', task_kind: r.task_kind });
    return { statementId: r.statement_id, unitId: r.unit_id, rent: r.rent === true, kind: kind.startsWith('cleaning') ? 'cleaning' : kind, amountSen: Number(r.amount),
      text: r.statement_id ? r.description : costLabel({ category: r.category, description: r.description ?? '', rolled: isLate(r, contractsBy.get(r.unit_id)) }) };
  });
}

export async function ownersMonth(env: Env, month: string, known: Promise<Contracts> = contractsOf(env)): Promise<OwnersMonth> {
  const [rows, o2, contracts, rentOut] = await Promise.all([
    all<{ statement_id: string; state: string; unit_id: string; revenue_model: string | null; net_payout: number | string; operator_share: number | string }>(env, `
      SELECT s.id AS statement_id, s.state, su.unit_id, su.revenue_model, su.net_payout, su.operator_share
      FROM owner_statements s JOIN statement_units su ON su.statement_id = s.id WHERE s.period_start = ? ORDER BY s.id, su.unit_id`, `${month}-01`),
    all<{ statement_id: string; unit_id: string; id: string | null; amount: number | string; description: string | null; bill: string | null; late: boolean; carried: boolean }>(env, `
      SELECT l.statement_id, l.unit_id, CASE WHEN l.amount > 0 AND NOT COALESCE(${ENTERED_SQL}, false) THEN NULL ELSE a.id END AS id,
        l.amount, l.description, e.category AS bill,
        COALESCE(${LATE_SQL}, false) OR COALESCE(l.reference, '') LIKE 'stage-lock:%' OR COALESCE(l.reference, '') LIKE 'final-unlock:%' AS late,
        ${CARRIED_SQL} AS carried
      FROM statement_lines l JOIN owner_statements s ON s.id = l.statement_id
      LEFT JOIN owner_adjustments a ON a.id = l.adjustment_id LEFT JOIN expenses e ON e.id = a.expense_id
      WHERE s.period_start = ? AND s.state <> 'provisional' AND l.line_type = 'adjustment' AND l.category IN ('owner_credit', 'owner_charge', 'carried', 'other_unit') AND l.unit_id IS NOT NULL
      ORDER BY l.statement_id, l.sort_order, l.id`, `${month}-01`),
    known, rentOutIncome(env, [month]),
  ]);
  const { units } = contracts;
  const managed = new Map(units.flatMap(u => {
    const t = managedTerms(contracts, u, month);
    return t ? [[u.id, { let: tenancyRentFor(month, t).tenancyDays > 0, tenantPays: t.tenantPays ?? [] }] as const] : [];
  }));
  const [mainOf, managedLines] = await Promise.all([secondListings(env, units), managedLinesOf(env, month, units.filter(u => managed.has(u.id)))]);
  return ownersMonthOf(month,
    rows.map(r => ({ statementId: r.statement_id, state: r.state, unitId: r.unit_id, model: r.revenue_model, payout: Number(r.net_payout), ours: Number(r.operator_share) })),
    o2.map(l => ({ statementId: l.statement_id, unitId: l.unit_id, id: l.id, amountSen: Number(l.amount), text: l.description, bill: l.bill, late: l.late === true, carried: l.carried === true })),
    {
      mainOf, managed, managedLines, leases: leaseRents(units, month),
      /* As the report counts it: only for a unit it reads as one we rent to let on, whatever an earlier contract says. */
      rentOut: new Map(units.filter(u => termsFor(unitForMonth(u, month), 0).model === 'master_lease').flatMap(u => { const rent = rentOut.get(`${u.id}|${month}`); return rent ? [[u.id, rent] as const] : []; })),
    });
}

/* ------------------------------------------------------------------ the bills ---------------------------------- */

/** `tenantPays`: on a unit we only manage alone, the bills its tenant pays. A credit typed for one passes the tenant's money
 *  on to the owner: no bill of ours (engine: conts/owner-o2.ts). */
interface OwnerCredit { id: string; unitId: string; amountSen: number; on: string; text: string | null; bill: string | null; tenantPays?: string[] }

/** Every bill an owner paid for us from November 2026, on the day its cost belongs to: the bill's, or the credit's own. */
async function ownerCredits(env: Env, known: Promise<Contracts> = contractsOf(env)): Promise<OwnerCredit[]> {
  const [rows, contracts] = await Promise.all([all<{ id: string; unit_id: string; amount: number | string; on_day: string; description: string | null; bill: string | null }>(env, `
    SELECT a.id, COALESCE(m.id, a.unit_id) AS unit_id, a.amount, substr(COALESCE(e.incurred_on, a.occurred_on)::text, 1, 10) AS on_day, a.description, e.category AS bill
    FROM owner_adjustments a JOIN units u ON u.id = a.unit_id LEFT JOIN units m ON m.id = u.parent_unit_id AND m.owner_id = u.owner_id
    LEFT JOIN expenses e ON e.id = a.expense_id
    WHERE ${ENTERED_SQL} ORDER BY a.id`), known]);
  const unitOf = new Map(contracts.units.map(u => [u.id, u]));
  return rows.map(r => {
    const u = unitOf.get(r.unit_id), managed = u && managedTerms(contracts, u, r.on_day.slice(0, 7));
    return { id: r.id, unitId: r.unit_id, amountSen: Number(r.amount), on: r.on_day, text: r.description, bill: r.bill, ...(managed ? { tenantPays: [...(managed.tenantPays ?? [])] } : {}) };
  });
}

/* ------------------------------------------------------------------ to the books ------------------------------- */

/** How a kind stands in the books, as the engine says it (conts/owner-invoices.ts): the owners' two bills, and the month's
 *  other entries, which have no invoice (conts/month-entries.ts; STAY: conts/stay-months.ts). */
export interface Standing {
  kind: OwedKind | 'LM' | 'R2R' | 'STAY'; ref: string; day: string; state: 'none' | 'missing' | 'changed' | 'recorded' | 'refused';
  invoice: { id: string; no: string; totalSen: number; paidSen: number; units: number } | null;
  units: number; totalSen: number; message: string | null;
}
type Answer<T> = { ok: true; data: T } | { ok: false; res: Response };

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

/** One call on this person's behalf. The books take one owners' entry at a time and say when they are busy: asked again
 *  until `until` (ms since the epoch). */
async function ask<T>(env: Env, session: Session, path: string, body: unknown, until: number): Promise<Answer<T>> {
  for (;;) {
    const res = await forwardClaims(env, session, 'POST', path, body);
    if (res.ok) return { ok: true, data: await res.json<T>() };
    const code = res.status === 409 ? (await res.clone().json<{ error?: { code?: string } }>().catch(() => null))?.error?.code : null;
    if (code !== 'BUSY' || Date.now() > until) return { ok: false, res };
    await wait(700);
  }
}

/** The bills owners paid for us, in the books as owed to them. Read again after sending, so an older list never stands.
 *  null when done; else what the books said. */
export async function recordOwnerBills(env: Env, session: Session, until: number): Promise<Response | null> {
  let sent = '';
  for (;;) {
    const credits = await ownerCredits(env), list = JSON.stringify(credits);
    if (list === sent) return null;
    for (let left = 1; left > 0;) {
      // A few at a time, each part saved on its own (BILLS_PER_CALL).
      if (Date.now() > until) return fail('NOT_DONE', 'Some bills owners paid are not in the books yet. Record them again.', 409);
      const r = await ask<{ left: number }>(env, session, '/owner-ledger/bills', { credits }, until);
      if (!r.ok) return r.res;
      left = Number(r.data.left) || 0;
    }
    sent = list;
  }
}

/** What was paid for stays, in the months the guests stayed ("哪一个月还是要跟着他租的晚上 cut off"): the engine reads both from the
 *  books and the reservations, and moves what is not there yet, of every month (conts/stay-months.ts). `month`: the one to say
 *  the standing of. */
const moveStays = (env: Env, session: Session, until: number, month?: string, check = false): Promise<Answer<{ kinds: Standing[] }>> =>
  ask(env, session, '/stay-months', { month, check }, until);

/** The same once Airbnb payouts went into the books. Not done, the next one does it, or a month's Make final. */
export async function recordStays(env: Env, session: Session): Promise<void> {
  const r = await moveStays(env, session, Date.now() + 8_000);
  if (!r.ok) await said('stays not moved to their months', r.res);
}

/** A month's bills to owners in the books, after the bills they paid for us, and its stays. The month is read again after
 *  sending: a statement made final meanwhile goes too. */
export async function recordOwners(env: Env, session: Session, month: string, until: number): Promise<Answer<Standing[]>> {
  const refused = await recordOwnerBills(env, session, until);
  if (refused) return { ok: false, res: refused };
  let sent = '', kinds: Standing[] = [];
  for (;;) {
    const { leftOff: _, ...body } = await ownersMonth(env, month), text = JSON.stringify(body);
    if (text === sent) break;
    const r = await ask<{ kinds: Standing[] }>(env, session, '/owner-ledger/month', body, until);
    if (!r.ok) return r;
    kinds = r.data.kinds; sent = text;
    if (Date.now() > until) break;
  }
  const stays = await moveStays(env, session, until, month);
  if (stays.ok) kinds = [...kinds, ...stays.data.kinds];
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'owner_ledger.record', entityTable: 'owner_ledger', entityId: month,
    after: Object.fromEntries(kinds.map(k => [k.ref, { state: k.state, invoice: k.invoice?.no ?? null, units: k.units, total: k.totalSen }])) });
  return stays.ok ? { ok: true, data: kinds } : stays;
}

/** A bank a voucher can be paid from (engine: conts/owner-vouchers.ts). */
export interface PayingBank { code: string; name: string; isDefault: boolean }
/** A unit on a month's bills to owners. `sen`: what the books owe, null when it is not in them yet. `dueSen`: what its
 *  final statement says now, null when that is a draft or owes nothing any more. */
export interface OwedUnit { kind: OwedKind; statementId: string | null; unitId: string; sen: number | null; dueSen: number | null; paidBy: PaidBy | null }
export interface OwnersInBooks {
  month: string; kinds: Standing[]; billsLeft: number; waiting: number; leftOff: OwnersMonth['leftOff'];
  units: OwedUnit[]; banks: PayingBank[]; may: { record: boolean; pay: boolean; approve: boolean };
}

/** Who may see how a month's owners stand in the books, record them, and pay them. Paid makes payment vouchers, which the
 *  Ledger's level allows: Edit makes them, Full approves them (engine/backend/src/conts/ledger-access.ts). */
export const mayOwners = (s: Session) => {
  const write = can(s, 'finance', 'edit'), record = write && can(s, 'makeFinal', 'edit');
  return { see: can(s, 'finance', 'view') && (can(s, 'makeFinal', 'edit') || can(s, 'ledger', 'view')), record, pay: write && can(s, 'ledger', 'edit'), approve: write && can(s, 'ledger', 'full') };
};

const lineKey = (l: { kind: OwedKind; statementId: string | null; unitId: string }): string => `${l.kind}|${l.statementId ?? ''}|${l.unitId}`;

/** How a month's owners stand in the books, for the Unit report: nothing is written. */
export async function ownersInBooks(env: Env, session: Session, month: string): Promise<Response> {
  const contracts = contractsOf(env);
  const [{ leftOff, ...body }, credits] = await Promise.all([ownersMonth(env, month, contracts), ownerCredits(env, contracts)]);
  const until = Date.now();
  const [m, b, s, own] = await Promise.all([
    // The store review's copy of the books is another database: its engine says what is owed there, not the app's copy.
    ask<{ kinds: Standing[]; banks?: PayingBank[]; owed?: BookedUnit[] }>(env, session, '/owner-ledger/month', { ...body, check: true, ...(env.REVIEW ? { owed: true } : {}) }, until),
    ask<{ left: number }>(env, session, '/owner-ledger/bills', { credits, check: true }, until),
    moveStays(env, session, until, month, true),
    ownersOwed(env, month),
  ]);
  if (!m.ok) return m.res;
  if (!b.ok) return b.res;
  if (!s.ok) return s.res;
  const owed = (env.REVIEW ? m.data.owed : undefined) ?? own;
  const due = new Map(body.lines.map(l => [lineKey(l), l])), inBooks = new Set(owed.map(lineKey));
  const units: OwedUnit[] = [
    ...owed.map(u => ({ ...u, dueSen: due.get(lineKey(u))?.payoutSen ?? null })),
    ...body.lines.filter(l => !inBooks.has(lineKey(l))).map(l => ({ kind: l.kind, statementId: l.statementId, unitId: l.unitId, sen: null, dueSen: l.payoutSen, paidBy: null })),
  ];
  const { see: _, ...may } = mayOwners(session);
  return json({ month, kinds: [...m.data.kinds, ...s.data.kinds], billsLeft: b.data.left, waiting: body.waitingStatements.length, leftOff, units, banks: m.data.banks ?? [], may } satisfies OwnersInBooks);
}

/* ------------------------------------------------------------------ paying them --------------------------------- */

export interface OwnersPayment { month: string; paidOn: string; bank: string | null; units: { kind: OwedKind; statementId: string | null; unitId: string; amountSen: number }[] }
/** The voucher of a kind, as the engine made it (conts/owner-payments.ts). */
export interface OwnersVoucher { kind: OwedKind; ref: string; id: string; pvNumber: string; units: number; totalSen: number; posted: boolean; problem: string | null }

/** Paid on the Unit report: the ticked units in one voucher of each kind, as the person who pressed it. Each must be on a
 *  final statement for exactly this amount; the engine then checks the same of its bill, and that nothing pays it yet.
 *  All of them or none. */
export async function payOwners(env: Env, session: Session, p: OwnersPayment): Promise<Response> {
  const due = new Map((await ownersMonth(env, p.month)).lines.map(l => [lineKey(l), l.payoutSen]));
  const off = p.units.find(u => due.get(lineKey(u)) !== u.amountSen);
  if (off) {
    return fail('CHANGED', `Nothing was recorded: ${await unitLabel(env, off.unitId)} ${due.has(lineKey(off))
      ? 'was made final for another amount since. Press Record in the books first, then pay it.' : 'is not on a final statement for this month.'}`, 409);
  }
  /* The older way to pay a statement (functions/api/payouts): one under way or done has sent this money already. */
  const statements = JSON.stringify([...new Set(p.units.flatMap(u => u.statementId ?? []))]);
  const sent = await one<{ statement_id: string; state: string }>(env, `SELECT statement_id, state FROM payouts
    WHERE statement_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND state IN ('processing', 'paid') ORDER BY statement_id LIMIT 1`, statements);
  if (sent) {
    return fail('CONFLICT', `Nothing was recorded: the payout of ${await unitLabel(env, p.units.find(u => u.statementId === sent.statement_id)!.unitId)}'s statement ${sent.state === 'paid' ? 'is paid already' : 'is being transferred'}, on Payouts.`, 409);
  }
  const res = await writeAsPerson(env, session, 'payment-vouchers/owners', p, 60_000);
  if (!res.ok) return res;
  const { vouchers } = await res.clone().json<{ vouchers: OwnersVoucher[] }>();
  await dropPayouts(env, session, statements, vouchers.map(v => v.pvNumber).join(', '));
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'owner_ledger.pay', entityTable: 'owner_ledger', entityId: p.month,
    after: { paidOn: p.paidOn, ...Object.fromEntries(vouchers.map(v => [v.ref, { voucher: v.pvNumber, units: v.units, total: v.totalSen, posted: v.posted }])) } });
  return res;
}

/** The payouts still to be sent of statements a voucher now pays: cancelled, so that nobody sends the money again. The
 *  payment is recorded by now, so one that cannot be is only logged: a payout run and Payouts' Paid ask the books too. */
async function dropPayouts(env: Env, session: Session, statements: string, vouchers: string): Promise<void> {
  try {
    const gone = await all<{ id: string }>(env, `UPDATE payouts SET state = 'cancelled', failure_reason = ?
      WHERE statement_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND state IN ('pending', 'failed') RETURNING id`, `Paid on the Unit report: ${vouchers}`, statements);
    if (gone.length) await auditMany(env, gone.map(y => ({ actorId: session.userId, actorLabel: session.fullName, action: 'payout.cancel', entityTable: 'payouts', entityId: y.id, after: { state: 'cancelled', reason: `Paid on the Unit report: ${vouchers}` } })));
  } catch (e) { console.error('[owner-ledger] payouts not cancelled:', e); }
}

/* ------------------------------------------------------------------ after a change ------------------------------ */

/* After an answer has gone: a burst of edits, or of Make finals one by one, is recorded once, by the last of them, which
   reads what all of them left. The wait and the work stay inside the 30 s Cloudflare gives work after an answer (as the
   Channex flush, channexQueue.ts). */
const QUIET_MS = 6_000, BUDGET_MS = 18_000;
/** The writes that can add, change or remove a bill an owner paid for us. */
const BILL_WRITES = /^\/api\/(expenses|approvals|owners)(\/|$)/;
export const mayChangeOwnerBills = (path: string): boolean => BILL_WRITES.test(path);

const said = async (what: string, res: Response) => console.error(`owner ledger: ${what}`, res.status, (await res.text().catch(() => '')).slice(0, 300));

/** Counted for each side apart, so that a reviewer's write never stands in for one of staff. */
const billWrites = { real: 0, review: 0 };
export async function recordBillsWhenQuiet(env: Env, session: Session): Promise<void> {
  if (!scmEngineConfigured(env)) return;
  const side = sideKey(env), mine = ++billWrites[side];
  await wait(QUIET_MS);
  if (mine !== billWrites[side]) return;
  const refused = await recordOwnerBills(env, session, Date.now() + BUDGET_MS);
  if (refused) await said('bills not recorded', refused);
}

/** `finalAt`: when these statements were made final. Of several made one after another, the last records the month. */
export async function recordAfterFinal(env: Env, session: Session, months: readonly string[], finalAt: string): Promise<void> {
  const due = [...new Set(months)].filter(m => m >= OWNERS_OWED_FROM);
  if (!due.length || !scmEngineConfigured(env)) return;
  await wait(QUIET_MS);
  const until = Date.now() + BUDGET_MS;
  const later = await all<{ month: string }>(env, 'SELECT DISTINCT substr(period_start, 1, 7) AS month FROM owner_statements WHERE finalised_at > ?', finalAt);
  for (const month of due.filter(m => !later.some(l => l.month === m))) {
    const r = await recordOwners(env, session, month, until);
    if (!r.ok) await said(`${month} not recorded`, r.res);
  }
}
