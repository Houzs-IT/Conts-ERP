import { describe, expect, test } from "vitest";
import { stateOf, whyNot, type RevisedRow } from "./revisedDocument";

const row = (description: string, oldSen: number, newSen: number, accountCode: string | null = null): RevisedRow => ({ description, oldSen, newSen, accountCode });
const KITCHEN = row("Kitchen", 1_000_000, 1_000_000);

describe("why a revised document cannot be accepted yet", () => {
  test("nothing is in the way once the lines add up and each change has an account", () => {
    expect(whyNot([KITCHEN, row("Wardrobe", 0, 200_000, "610")], 1_000_000, 1_200_000)).toBeNull();
  });
  test("each reason in words", () => {
    expect(whyNot([KITCHEN, row("Wardrobe", 0, 200_000)], 1_000_000, 1_200_000)).toBe("Choose the account for 1 line.");
    expect(whyNot([KITCHEN, row(" ", 0, 200_000, "610")], 1_000_000, 1_200_000)).toContain("description");
    expect(whyNot([KITCHEN], 1_000_000, 1_200_000)).toContain("new lines do not add up");
    expect(whyNot([row("Wardrobe", 0, 1_200_000, "610")], 1_000_000, 1_200_000)).toContain("old lines do not add up");
    expect(whyNot([KITCHEN], 1_000_000, 1_000_000)).toContain("nothing to change");
    expect(whyNot([KITCHEN], 1_000_000, 0)).toContain("Enter the new total");
  });
});

test("what happened to an item", () => {
  expect([row("a", 1, 1), row("a", 0, 1), row("a", 1, 0), row("a", 1, 2)].map(stateOf)).toEqual(["Same", "Added", "Removed", "Changed"]);
});
