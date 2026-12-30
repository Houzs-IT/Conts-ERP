// ----------------------------------------------------------------------------
// A bill an owner paid for us (an O2 credit), owed to that owner from the day it is entered (chew, 22 Dec 2026:
// "单录进的时候就当我欠业主"), in the month the bill is for:
//   Dr its cost (650-00xx; a penalty 900-P006) / Cr 405-0005 BILLS PAID BY OWNERS
// with its unit. The month's invoice clears 405-0005 (owner-invoices.ts), and paying that invoice pays the owner back.
//
// Property OS sends every one of them from November 2026 on, whole, each time one may have changed
// (functions/_lib/ownerLedger.ts); October's are in AutoCount. One entry per credit, its document a hash of the credit's
// id, so sending the list again books nothing twice: one that changed, or is gone, is taken back on its own day.
//
// Not booked here: a credit for a rent or a fee of ours, and one whose words name no kind (owner-o2.ts); both wait for the
// month's invoice. One typed ahead for a coming month waits for that month.
// ----------------------------------------------------------------------------
import type { RuleLine } from '../acc/rules';
import { onUsersTeams } from './own-use';
import { bookedAtEntry, sortO2, type O2Item, type SortedO2 } from './owner-o2';
import { book, bookedEntries, saysTheSame, takeBack, type PlannedEntry } from './planned-entries';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
export const OWNER_BILL_SOURCE = 'OWB';
export const OWED_FOR_BILLS = '405-0005';
/** An owner credit, with the day its cost belongs to: its bill's, or its own. */
export type OwnerCredit = O2Item & { id: string; on: string };
/** Changes made in one call: the caller asks again while some are left, so each part is saved on its own. */
export const BILLS_PER_CALL = 10;

const docNoOf = async (c: OwnerCredit): Promise<string> => {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(c.id));
  return `${OWNER_BILL_SOURCE}-${c.on.slice(2, 4)}${c.on.slice(5, 7)}-${[...new Uint8Array(hash)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
};

/** The entries those credits should hold. `today` and `ledgerStart`: YYYY-MM-DD. */
export async function planOwnerBills(credits: readonly OwnerCredit[], sorted: SortedO2, today: string, ledgerStart: string | null): Promise<PlannedEntry[]> {
  const out: PlannedEntry[] = [];
  for (const [i, c] of credits.entries()) {
    const part = sorted.parts[i].at(0);
    if (!part || !bookedAtEntry(part, sorted.chart) || c.on.slice(0, 7) > today.slice(0, 7)) continue;
    const tags = { department: 'rental' as const, unitId: c.unitId, notes: c.text ?? null };
    const lines: RuleLine[] = [
      { accountCode: part.code, debitSen: c.amount, creditSen: 0, ...tags, subDepartmentId: part.subId },
      { accountCode: OWED_FOR_BILLS, debitSen: 0, creditSen: c.amount, ...tags },
    ];
    out.push({ docNo: await docNoOf(c), entryDate: ledgerStart && c.on < ledgerStart ? ledgerStart : c.on, narration: `Paid by the owner for us: ${c.text ?? 'a bill'}`.slice(0, 200), lines });
  }
  return out;
}

export type BillsSaved = { booked: number; takenBack: number; left: number };

/** Brings the entries in line with the credits, about `limit` of them at a time. `tx` is a transaction: a changed one is
 *  taken back and booked again in one go. */
export async function saveOwnerBills(tx: any, companyId: number, planned: readonly PlannedEntry[], limit = BILLS_PER_CALL): Promise<BillsSaved> {
  const had = new Map((await bookedEntries(tx, companyId, OWNER_BILL_SOURCE)).map((b) => [b.docNo, b]));
  const wanted = new Set(planned.map((p) => p.docNo));
  const work = [
    ...[...had.values()].filter((b) => !wanted.has(b.docNo)).map((old) => ({ old, plan: null })),
    ...planned.flatMap((plan) => { const old = had.get(plan.docNo) ?? null; return old && saysTheSame(plan, old) ? [] : [{ old, plan }]; }),
  ];
  const out: BillsSaved = { booked: 0, takenBack: 0, left: 0 };
  for (const { old, plan } of work) {
    if (out.booked + out.takenBack >= limit) { out.left += 1; continue; }
    if (old) { await takeBack(tx, companyId, OWNER_BILL_SOURCE, old, plan ? 'the bill changed' : 'not owed to the owner any more'); out.takenBack += 1; }
    if (plan) { await book(tx, companyId, OWNER_BILL_SOURCE, plan); out.booked += 1; }
  }
  return out;
}

/** The credits sorted and planned; reads only. */
export const plannedBills = async (sb: any, companyId: number, credits: readonly OwnerCredit[], today: string, ledgerStart: string | null): Promise<PlannedEntry[]> =>
  onUsersTeams(sb, companyId, await planOwnerBills(credits, await sortO2(sb, companyId, credits), today, ledgerStart));
