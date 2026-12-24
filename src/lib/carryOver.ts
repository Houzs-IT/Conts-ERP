/** No unit on an owner's final statement is paid less than nothing (chew, 21 Dec 2026: there should be no negative ones),
 *  whatever took it there: an owner charge, or the cleaning, bills and fee of a month that earned less than it cost. What a
 *  unit is short comes first off the same owner's other units on the statement, and the rest is deducted next month
 *  (chew's rule for owner charges, 24 Nov 2026).
 *
 *  Each is a line of its own on the statement, under O2, so the month's own figures stay as they are and add up:
 *    carried      on the unit that is short, "Balance carried to December 2026". Making the statement final writes the
 *                 other half, a charge on that month: "Balance carried from November 2026" (functions/_lib/carryOver.ts);
 *    other_unit   "Deducted from MAPLE A-02 instead" on the unit that is short, "Deducted for MAPLE A-01" on the other.
 *
 *  The rules only, with no database and no imports, so node --test can load this file. Amounts in sen. */

/** October 2026 and before were paid outside the system. */
export const CARRY_FROM = '2026-11';

/** A statement line's categories under O2: the owner's credits and charges, and the two above. */
export const O2_CATEGORIES: readonly string[] = ['owner_credit', 'owner_charge', 'carried', 'other_unit'];
export const isO2Line = (l: { type: string; category: string | null }): boolean => l.type === 'adjustment' && O2_CATEGORIES.includes(l.category ?? '');
export const isCarryLine = (l: { type: string; category: string | null }): boolean => l.type === 'adjustment' && (l.category === 'carried' || l.category === 'other_unit');

/** The reference of a charge that came from an earlier month, by which the next Make final of that month finds it. */
const CARRY_REF = 'carry:';
export const carryRef = (month: string, unitId: string): string => `${CARRY_REF}${month}:${unitId}`;
export const isCarryRef = (reference: string | null | undefined): boolean => !!reference?.startsWith(CARRY_REF);

/** Until the statement is final the month is not known: the next one may be closed by then. */
export const carriedText = (to: string | null): string => `Balance carried to ${to ?? 'the next month'}`;
export const carriedFromText = (from: string): string => `Balance carried from ${from}`;
export const otherUnitText = (unit: string, side: 'short' | 'pays'): string => (side === 'short' ? `Deducted from ${unit} instead` : `Deducted for ${unit}`);

/** A unit on one owner's statement: what it would be paid, and whether another unit's shortfall may come off it. */
export interface Payee { unitId: string; pay: number; lends: boolean }
/** Where a part of a unit's shortfall goes: to another unit (`from`), or to a later month (null). */
export interface Move { unitId: string; amount: number; from: string | null }

/** How one owner's units come out with none below zero. The one furthest below goes first, and the one paid the most bears
 *  it first, so the statement has as few lines as it can; the order the units come in does not matter. */
export function settleShort(units: readonly Payee[]): Move[] {
  const byId = (a: Payee, b: Payee) => (a.unitId < b.unitId ? -1 : 1);
  const able = units.filter(u => u.lends && u.pay > 0).sort((a, b) => b.pay - a.pay || byId(a, b)).map(u => ({ unitId: u.unitId, left: u.pay }));
  return units.filter(u => u.pay < 0).sort((a, b) => a.pay - b.pay || byId(a, b)).flatMap(u => {
    const moves: Move[] = [];
    let short = -u.pay;
    for (const o of able) {
      const amount = Math.min(short, o.left);
      if (!amount) continue;
      o.left -= amount;
      short -= amount;
      moves.push({ unitId: u.unitId, amount, from: o.unitId });
    }
    return short ? [...moves, { unitId: u.unitId, amount: short, from: null }] : moves;
  });
}

/** A charge a month has already carried on. `movable`: it can still be taken back (no final statement or O2 lock has it, and
 *  it was not settled another way). */
export interface Carried { id: string; amount: number; movable: boolean }

/** What to write when a month is made final, for a unit `short` by that much, so that what it has carried on comes to
 *  exactly that: nothing when it does already; else what can be taken back is, and `amount` is the one charge to write
 *  (below zero; above it when a statement already deducted too much; 0 for none). */
export function planCarry(short: number, carried: readonly Carried[]): { remove: string[]; amount: number } {
  const sum = (list: readonly Carried[]) => list.reduce((n, c) => n + c.amount, 0);
  if (sum(carried) + short === 0) return { remove: [], amount: 0 };
  return { remove: carried.filter(c => c.movable).map(c => c.id), amount: 0 - short - sum(carried.filter(c => !c.movable)) };
}
