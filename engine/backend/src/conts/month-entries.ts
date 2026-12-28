// ----------------------------------------------------------------------------
// Conts only: what a month's final statements book besides what owners are owed (owner-invoices.ts). It owes nobody
// anything, so it is an entry on the month's last day and no bill:
//   R2R   the rent of the units we rent to let on (RTR), income in the month it is for (chew agreed, 22 Dec 2026):
//           Dr 471-0000 / Cr 550-0060   as each contract lets its unit, the amount the Unit report counts
//         What the tenants pay waits on 471-0000 RENTAL RECEIVED IN ADVANCE, whichever day it comes in (scm/shared/
//         unit-money.ts). What a unit then has left there is rent for months to come; below zero, rent its tenant has not
//         paid, or a contract that says another amount than the tenant pays;
//   LM    a unit we only manage: what is ours of the money we hold for its owner on 405-0004, where its rent, the bills
//         paid back and what the owner is paid all are. Only the fee is income (chew agreed, 22 Dec 2026):
//           Dr 405-0004 / Cr 550-0100   our fee
//           Dr 405-0004 / Cr 650-00xx   each bill we paid for it: the owner's, off what they are paid; the tenant's, and
//                                       every one when the owner collects the rent, paid back to us
//         and its O2 on the accounts it belongs to (owner-o2.ts). The owner is paid by a voucher when the rent comes in, so
//         no bill says what they are owed: what a unit has left there does. Below zero, somebody has not paid us.
// They come in the same call as the owners' two bills and follow the Unit report as they do: what already says the same is
// left alone, what changed is taken back on its own day and booked again, and a unit whose statement waits keeps its lines.
// ----------------------------------------------------------------------------
import { monthEnd } from '../acc/dashboard';
import type { RuleLine } from '../acc/rules';
import { FOR_OWNERS, RENT, RENT_AHEAD } from '../scm/shared/unit-money';
import { movedO2, refOf, unitNames, type Standing } from './owner-invoices';
import { FEE_ACCOUNT, sortO2, type O2Item } from './owner-o2';
import { bookedEntries, bringInLine, saysTheSame, type BookedEntry, type PlannedEntry } from './planned-entries';
import { RENT_SOURCE } from './receipt-rents';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
export const MANAGED_SOURCE = 'OWM';
/** A unit's rent for the month, as its contract lets it. */
export type MonthRent = { unitId: string; amountSen: number };
/** A unit we only manage: our fee for the month, and what else comes off the money we hold for its owner, or goes onto it:
 *  its bills, each a charge, and its O2. */
export type ManagedUnit = { unitId: string; feeSen: number; items: O2Item[] };
type EntryKind = Exclude<Standing['kind'], 'PS' | 'LT'>;
/** A kind's entry, as it stands and as the month says. */
export type EntryPlan = { kind: EntryKind; ref: string; day: string; docNo: string; had: BookedEntry[]; want: PlannedEntry | null };

/** `income`: the account whose credits are the entry's total. */
const KINDS: Record<EntryKind, { source: string; income: string; what: (month: string) => string }> = {
  LM: { source: MANAGED_SOURCE, income: FEE_ACCOUNT, what: (month) => `Our fee for ${month} on the units we only manage, and the bills we paid for them` },
  R2R: { source: RENT_SOURCE, income: RENT, what: (month) => `Tenants' rent for ${month} of the units we rent to let on` },
};

/** How a kind's entry stands, and what the month says it should be: `lines` of the units sent (`sent`), and what the units
 *  that wait already have. Reads only. */
async function planEntry(db: any, companyId: number, month: string, kind: EntryKind, sent: readonly string[], lines: RuleLine[], waitingUnits: readonly string[]): Promise<EntryPlan> {
  const { source, what } = KINDS[kind], day = monthEnd(month), docNo = `${source}-${month}`;
  const had = await bookedEntries(db, companyId, source, docNo);
  const kept = had.flatMap((e) => e.lines).filter((l) => l.unitId && waitingUnits.includes(l.unitId) && !sent.includes(l.unitId));
  const all = [...lines, ...kept];
  return { kind, ref: refOf(kind, day), day, docNo, had, want: all.length ? { docNo, entryDate: day, narration: what(month), lines: all } : null };
}

/** The month's rents of the units we rent to let on. */
export const planRents = (db: any, companyId: number, month: string, rents: readonly MonthRent[], waitingUnits: readonly string[]): Promise<EntryPlan> =>
  planEntry(db, companyId, month, 'R2R', rents.map((r) => r.unitId), rents.filter((r) => r.amountSen > 0).flatMap(({ unitId, amountSen }): RuleLine[] => [
    { accountCode: RENT_AHEAD, debitSen: amountSen, creditSen: 0, department: 'rental', unitId }, { accountCode: RENT, debitSen: 0, creditSen: amountSen, department: 'rental', unitId },
  ]), waitingUnits);

/** The month of the units we only manage. */
export async function planManaged(db: any, companyId: number, month: string, units: readonly ManagedUnit[], waitingUnits: readonly string[]): Promise<EntryPlan> {
  const items = units.flatMap((u) => u.items), { parts, chart } = await sortO2(db, companyId, items);
  const partsOf = new Map(items.map((item, i) => [item, parts[i]!]));
  const lines = units.flatMap(({ unitId, feeSen, items: own }): RuleLine[] => [
    ...(feeSen > 0 ? [{ accountCode: FOR_OWNERS, debitSen: feeSen, creditSen: 0, department: 'rental' as const, unitId }, { accountCode: FEE_ACCOUNT, debitSen: 0, creditSen: feeSen, department: 'rental' as const, unitId }] : []),
    ...movedO2(FOR_OWNERS, unitId, own.map((item) => ({ item, parts: partsOf.get(item)! })), chart, 'Bills and O2'),
  ]);
  return planEntry(db, companyId, month, 'LM', units.map((u) => u.unitId), lines, waitingUnits);
}

const stateOf = (p: EntryPlan): Standing['state'] => {
  if (p.had.length === 0) return p.want ? 'missing' : 'none';
  return p.want && p.had.length === 1 && saysTheSame(p.want, p.had[0]!) ? 'recorded' : 'changed';
};

/** Writes what a plan says is missing or changed, each line naming its unit, and leaves the plan as it then stands. `tx` is
 *  a transaction; throws, so that nothing of it stays, when the ledger refuses it. */
export async function saveEntry(tx: any, companyId: number, p: EntryPlan): Promise<void> {
  const state = stateOf(p), { source } = KINDS[p.kind];
  if (state === 'recorded' || state === 'none') return;
  const lines = p.want?.lines ?? [], names = await unitNames(tx, lines.flatMap((l) => l.unitId ?? []));
  const want = p.want && { ...p.want, lines: lines.map((l) => ({ ...l, notes: l.notes ?? `${names.get(l.unitId!)}, ${p.ref}` })) };
  await bringInLine(tx, companyId, source, p.had, want ? [want] : [], `${p.ref} changed`);
  p.had = await bookedEntries(tx, companyId, source, p.docNo);
}

export function entryStanding(p: EntryPlan): Standing {
  const income = (p.want?.lines ?? []).filter((l) => l.accountCode === KINDS[p.kind].income);
  return { kind: p.kind, ref: p.ref, day: p.day, state: stateOf(p), invoice: null, units: new Set(income.map((l) => l.unitId)).size, totalSen: income.reduce((n, l) => n + l.creditSen - l.debitSen, 0), message: null };
}
