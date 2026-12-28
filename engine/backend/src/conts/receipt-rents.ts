// ----------------------------------------------------------------------------
// Conts only: rent of a long-term unit received for another month than the one it comes in, income in the month it is for
// (chew agreed, 22 Dec 2026). The receipt keeps it on 471-0000 RENTAL RECEIVED IN ADVANCE (scm/shared/unit-money.ts, by
// the month its line names); beside it stands one entry for each of those months:
//   Dr 471-0000 / Cr 550-0060, naming the unit, document "<receipt>/<yyyy-mm>"
// on the month's 1st when it is still to come, its last day when it is past, and the receipt's day for its own. Rent of
// several months is shared evenly over them. The Unit report reads a long-term unit's income from 550-0060 by the entry's
// day (pos.ledger_unit_rent), so it is in that month there too.
// They follow the receipt: edited, they are taken back on their own days and booked again; void, they go.
// ----------------------------------------------------------------------------
import type { Department, RuleLine } from '../acc/rules';
import { incomeDay, overMonths, RENT, RENT_AHEAD } from '../scm/shared/unit-money';
import { bookedEntries, bringInLine, type PlannedEntry } from './planned-entries';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
export const RENT_SOURCE = 'RNT';

/** A receipt's line as it is kept (unit-money.ts keepReceived). */
export type RentLine = {
  amountSen: number; description: string | null; department: Department; subDepartmentId?: string | null; projectId: number | null; unitId: string | null; months: readonly string[];
};

/** The entries a receipt's rents should hold. */
export function plannedRents(receiptNo: string, day: string, lines: readonly RentLine[]): PlannedEntry[] {
  const parts = lines.flatMap((l) => (l.months.length ? overMonths(l.amountSen, l.months).filter((p) => p.sen > 0).map((p) => ({ ...p, line: l })) : []));
  return [...new Set(parts.map((p) => p.month))].sort().map((month) => ({
    docNo: `${receiptNo}/${month}`, entryDate: incomeDay(month, day), narration: `Rent for ${month}, received on ${receiptNo}`,
    lines: parts.filter((p) => p.month === month).flatMap(({ sen, line }): RuleLine[] => {
      const tags = { department: line.department, subDepartmentId: line.subDepartmentId ?? null, projectId: line.projectId, unitId: line.unitId, notes: line.description ?? receiptNo };
      return [{ accountCode: RENT_AHEAD, debitSen: sen, creditSen: 0, ...tags }, { accountCode: RENT, debitSen: 0, creditSen: sen, ...tags }];
    }),
  }));
}

/** Brings a receipt's entries in line with it: `planned` empty for a void one. `tx` is the receipt's own transaction;
 *  throws when the ledger refuses one, so the receipt is not saved without them. */
export async function saveRents(tx: any, companyId: number, receiptNo: string, planned: readonly PlannedEntry[]): Promise<void> {
  await bringInLine(tx, companyId, RENT_SOURCE, await bookedEntries(tx, companyId, RENT_SOURCE, { under: `${receiptNo}/` }), planned, `${receiptNo} changed`);
}
