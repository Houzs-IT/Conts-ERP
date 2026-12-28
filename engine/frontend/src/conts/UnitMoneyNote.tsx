// Conts only: what a line for a unit will do when it is saved, said under it beforehand (chew agreed, 22 Dec 2026): the
// account it is kept on when that is not the one chosen, and the month a long-term unit's rent is income in, by
// vendor/shared/unit-money.ts, the rule the server saves the line by; and the team a showroom's or a warehouse's line is
// counted under, by the server's own-use rule (backend acc/rules.ts usersTags).
import { useCallback } from "react";
import { BY_CONTRACT_FROM, contractKind, FOR_OWNERS, moneyIn, moneyOut, monthsNamed, OWNER_CLEANING, RENT, RENT_AHEAD, type UnitLine } from "../vendor/shared/unit-money";
import type { Account } from "../vendor/scm/lib/accounting-queries";
import type { Department } from "./department";
import { useUnitOptions } from "./projectLimitQueries";
import { useSubDepartments } from "./subDepartmentQueries";
import css from "./VoucherLine.module.css";

const inWords = (month: string): string => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
/** The month after a day's, written the way a line's words are read: DEC26. */
const nextWritten = (day: string): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 1))
  .toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }).replace(" ", "").toUpperCase();

/** `side`: money that came in, or money paid out. `nameOf`: an account as the lists show it. Null: booked as it is typed. */
export function unitMoneyWords(side: "in" | "out", l: UnitLine, nameOf: (code: string) => string): string | null {
  const month = l.day.slice(0, 7), kind = contractKind(l);
  if (month < BY_CONTRACT_FROM) return null;
  if (side === "out") {
    const from = moneyOut(l);
    return from === l.account ? null : `Taken from ${nameOf(from)}: ${from === FOR_OWNERS ? "we only manage this unit" : "a tenant's rent given back"}.`;
  }
  const { account, months } = moneyIn(l), kept = account !== l.account;
  const say = (why: string): string => (kept ? `Kept on ${nameOf(account)}: ${why}` : why.charAt(0).toUpperCase() + why.slice(1));
  if (kind === "let" && account === RENT) {
    return say(monthsNamed(l.words, month).length > 0 ? `income in ${inWords(month)}.`
      : `income in ${inWords(month)}, the month it came in. If it is for another month, write that in the description, e.g. ${nextWritten(l.day)}.`);
  }
  if (kind === "let" && account === RENT_AHEAD) {
    return say(months.length > 0 ? `income in ${months.map(inWords).join(", ")}.` : `write the month it is for in the description, e.g. ${nextWritten(l.day)}: it is income in that month.`);
  }
  if (!kept) return null;
  return say(account === FOR_OWNERS ? "we only manage this unit." : account === OWNER_CLEANING ? "cleaning an owner pays for, the Cleaning team's." : "income when its month is recorded on the Unit report.");
}

type NotedLine = { account: string; words: string; unitId: string | null; department: Department | ""; subDepartmentId?: string | null };
/** What to say under a line, by who uses the unit and by its contracts; null for a line without a unit, and until both are loaded. */
export function useUnitMoneyNote(side: "in" | "out", accounts: readonly Account[]): (line: NotedLine, day: string) => string | null {
  const units = useUnitOptions().data?.units;
  const teams = useSubDepartments().data?.subDepartments;
  return useCallback((line, day) => {
    const unit = line.unitId && line.account && day ? units?.find((u) => u.id === line.unitId) : undefined;
    if (!unit) return null;
    const team = unit.team && line.department === "rental" ? teams?.find((t) => t.id === unit.team) : undefined;
    if (team && (!line.subDepartmentId || teams?.find((t) => t.id === line.subDepartmentId)?.fixedKey === "rental_general")) return `Counted under ${team.name}, which uses this unit.`;
    const nameOf = (code: string) => [code, accounts.find((a) => a.account_code === code)?.account_name].filter(Boolean).join(" ");
    return unitMoneyWords(side, { ...line, day, contracts: unit.contracts ?? [] }, nameOf);
  }, [side, accounts, units, teams]);
}

/** The words, under the line's account. */
export const LineNote = ({ words }: { words: string | null }) => (words ? <span role="note" className={css.note}>{words}</span> : null);
