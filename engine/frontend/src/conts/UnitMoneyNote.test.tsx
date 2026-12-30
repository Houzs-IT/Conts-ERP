// What a unit's line will do when it is saved, said under it (UnitMoneyNote.tsx). Where it goes is the shared rule's
// (vendor/shared/unit-money.ts, tested in engine/backend) and, for a unit a renovation team uses, the server's
// (conts/own-use.test.ts there); here, that each case is said in words a person can follow.
import { render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import type { Account } from "../vendor/scm/lib/accounting-queries";
import type { UnitContract } from "../vendor/shared/unit-money";
import type { Department } from "./department";
import type { PickUnit } from "./pickerRows";
import type { SubDepartment } from "./subDepartmentQueries";

const list = vi.hoisted(() => ({ units: undefined as PickUnit[] | undefined, teams: undefined as Array<Pick<SubDepartment, "id" | "name" | "fixedKey">> | undefined }));
vi.mock("./projectLimitQueries", () => ({ useUnitOptions: () => ({ data: list.units && { units: list.units } }) }));
vi.mock("./subDepartmentQueries", () => ({ useSubDepartments: () => ({ data: list.teams && { subDepartments: list.teams } }) }));

import { LineNote, unitMoneyWords, useUnitMoneyNote } from "./UnitMoneyNote";

const contract = (kind: UnitContract["kind"], over: Partial<UnitContract> = {}): UnitContract => ({ kind, startsOn: "2026-01-01", endsOn: null, current: true, ...over });
const NAMES: Record<string, string> = { "405-0004": "RENT COLLECTED FOR OWNERS", "471-0000": "RENTAL RECEIVED IN ADVANCE", "550-0060": "LONG TERM INCOME", "570-0010": "OWNER STAY CLEANING FEE" };
const say = (side: "in" | "out", kind: UnitContract["kind"], account: string, words = "", day = "2026-11-03") =>
  unitMoneyWords(side, { account, words, day, contracts: kind ? [contract(kind)] : [] }, (code) => `${code} ${NAMES[code] ?? ""}`.trim());

describe("money that came in", () => {
  test("for a unit we only manage: whose it is", () => {
    expect(say("in", "managed", "550-0060", "RENTAL NOV26")).toBe("Kept on 405-0004 RENT COLLECTED FOR OWNERS: we only manage this unit.");
    expect(say("in", "managed", "420-0010", "TNB NOV26")).toBe("Kept on 405-0004 RENT COLLECTED FOR OWNERS: we only manage this unit.");
    expect(say("in", "managed", "420-0010", "TNB OCT26")).toBeNull();
    expect(say("in", "managed", "405-0004", "RENTAL NOV26")).toBeNull();
  });

  test("from the tenant of a unit we rent to let on: when it is income", () => {
    expect(say("in", "lease", "550-0060", "RENTAL DEC26")).toBe("Kept on 471-0000 RENTAL RECEIVED IN ADVANCE: income when its month is recorded on the Unit report.");
    expect(say("in", "lease", "471-0000", "RENTAL DEC26")).toBeNull();
    expect(say("in", "lease", "440-0000", "DEPOSIT")).toBeNull();
  });

  test("from a long-term tenant: the month it is income in, whichever account was typed", () => {
    expect(say("in", "let", "550-0060", "ROOM 6 RENTAL NOV26")).toBe("Income in Nov 2026.");
    expect(say("in", "let", "550-0060", "RENTAL DEC26")).toBe("Kept on 471-0000 RENTAL RECEIVED IN ADVANCE: income in Dec 2026.");
    expect(say("in", "let", "550-0060", "RENTAL NOV & DEC 26")).toBe("Kept on 471-0000 RENTAL RECEIVED IN ADVANCE: income in Nov 2026, Dec 2026.");
    expect(say("in", "let", "471-0000", "RENTAL DEC26")).toBe("Income in Dec 2026.");
    expect(say("in", "let", "471-0000", "RENTAL NOV26")).toBe("Kept on 550-0060 LONG TERM INCOME: income in Nov 2026.");
  });

  test("a long-term rent that names no month: the month it came in, and how to say another", () => {
    expect(say("in", "let", "550-0060", "RENTAL")).toBe("Income in Nov 2026, the month it came in. If it is for another month, write that in the description, e.g. DEC26.");
    expect(say("in", "let", "550-0060", "RENTAL", "2026-12-31")).toBe("Income in Dec 2026, the month it came in. If it is for another month, write that in the description, e.g. JAN27.");
    expect(say("in", "let", "471-0000", "RENTAL")).toBe("Write the month it is for in the description, e.g. DEC26: it is income in that month.");
  });

  test("cleaning an owner pays for, on any unit; nothing for a share unit's other money, nor before November 2026", () => {
    expect(say("in", null, "570-0000", "CLEANING")).toBe("Kept on 570-0010 OWNER STAY CLEANING FEE: cleaning an owner pays for, the Cleaning team's.");
    expect(say("in", null, "550-0060", "RENTAL NOV26")).toBeNull();
    expect(say("in", "managed", "550-0060", "RENTAL OCT26", "2026-10-05")).toBeNull();
    expect(say("in", "let", "550-0060", "RENTAL OCT26", "2026-10-05")).toBeNull();
  });
});

describe("money paid out", () => {
  test("an owner's rent of a managed unit, and a tenant's given back; a bill stays where it is", () => {
    expect(say("out", "managed", "550-0060", "RENTAL DEC 2026", "2026-12-04")).toBe("Taken from 405-0004 RENT COLLECTED FOR OWNERS: we only manage this unit.");
    expect(say("out", "lease", "550-0060", "REFUND", "2026-12-04")).toBe("Taken from 471-0000 RENTAL RECEIVED IN ADVANCE: a tenant's rent given back.");
    expect(say("out", "managed", "420-0010", "TNB")).toBeNull();
    expect(say("out", "let", "550-0060", "REFUND")).toBeNull();
  });
});

describe("under a line", () => {
  const ACCOUNTS = [{ account_code: "405-0004", account_name: "RENT COLLECTED FOR OWNERS" }] as Account[];
  const Line = ({ unitId, account = "550-0060", day = "2026-11-03", department = "rental", team }: { unitId: string | null; account?: string; day?: string; department?: Department; team?: string }) => (
    <LineNote words={useUnitMoneyNote("in", ACCOUNTS)({ account, words: "RENTAL NOV26", unitId, department, subDepartmentId: team }, day)} />
  );

  test("it is said once the units are known, and only for a line with a unit, an account and a day", () => {
    list.units = undefined;
    const { rerender } = render(<Line unitId="u-1" />);
    expect(screen.queryByRole("note")).toBeNull();
    list.units = [{ id: "u-1", building: "MAPLE", unitNumber: "Z-12-03", contracts: [contract("managed")] }, { id: "u-2", building: "MAPLE", unitNumber: "Z-12-05" }];
    rerender(<Line unitId="u-1" day="2026-11-04" />);
    expect(screen.getByRole("note").textContent).toBe("Kept on 405-0004 RENT COLLECTED FOR OWNERS: we only manage this unit.");
    rerender(<Line unitId="u-2" />); // no contract that decides anything
    expect(screen.queryByRole("note")).toBeNull();
    for (const none of [<Line key="a" unitId={null} />, <Line key="b" unitId="u-1" account="" />, <Line key="c" unitId="u-1" day="" />]) {
      rerender(none);
      expect(screen.queryByRole("note")).toBeNull();
    }
  });

  test("a unit a renovation team uses: whose line it is, while it is Rental's; on a team somebody chose, nothing", () => {
    list.units = [{ id: "u-1", building: "MAPLE", unitNumber: "Z-12-03", team: "s-dc" }];
    list.teams = [{ id: "s-gen", name: "Rental (general)", fixedKey: "rental_general" }, { id: "s-mnt", name: "Maintenance", fixedKey: null }, { id: "s-dc", name: "Renovation (Dream Crafter)", fixedKey: "dreamcrafter" }];
    const { rerender } = render(<Line unitId="u-1" />);
    for (const said of [<Line key="a" unitId="u-1" />, <Line key="b" unitId="u-1" team="s-gen" day="2026-10-05" />]) {
      rerender(said);
      expect(screen.getByRole("note").textContent).toBe("Counted under Renovation (Dream Crafter), which uses this unit.");
    }
    for (const none of [<Line key="c" unitId="u-1" team="s-mnt" />, <Line key="d" unitId="u-1" department="shared" />]) {
      rerender(none);
      expect(screen.queryByRole("note")).toBeNull();
    }
  });
});
