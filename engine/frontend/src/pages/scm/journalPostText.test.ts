/* A manual journal's Post asks once and says what goes into the books; nothing typed yet is not "not balanced" (walk W6-14). */
import { describe, expect, test } from "vitest";
import { journalBalanceWord, journalPostQuestion } from "./journalPostText";

describe("the question Post asks", () => {
  const je = { je_no: "JE-2612-0006", entry_date: "2026-12-26", total_debit_sen: 100_000 };
  const names = new Map([["900-S100", "GROSS SALARY"], ["410-0010", "SALARY PAYABLE"]]);

  test("names the entry, each line with its account, the total and the date", () => {
    const q = journalPostQuestion(je, [
      { account_code: "900-S100", debit_sen: 100_000, credit_sen: 0 },
      { account_code: "410-0010", debit_sen: 0, credit_sen: 100_000 },
    ], names);
    expect(q.title).toBe("Post JE-2612-0006 to the books?");
    expect(q.lines).toEqual(["Dr RM 1,000.00 · 900-S100 GROSS SALARY", "Cr RM 1,000.00 · 410-0010 SALARY PAYABLE"]);
    expect(q.after).toContain("RM 1,000.00");
    expect(q.after).toContain("Reverse");
  });

  test("a long entry shows six lines and counts the rest", () => {
    const lines = Array.from({ length: 9 }, (_, i) => ({ account_code: `A${i}`, debit_sen: i % 2 ? 0 : 100, credit_sen: i % 2 ? 100 : 0 }));
    const q = journalPostQuestion(je, lines, new Map());
    expect(q.lines).toHaveLength(7);
    expect(q.lines[6]).toBe("and 3 more lines");
  });
});

describe("the word beside the totals", () => {
  test("nothing typed yet asks for amounts, quietly", () => {
    expect(journalBalanceWord({ dr: 0, cr: 0, bad: false })).toEqual({ word: "enter amounts", tone: "quiet" });
  });
  test("equal amounts balance, unequal ones do not, a bad figure says so", () => {
    expect(journalBalanceWord({ dr: 500, cr: 500, bad: false }).tone).toBe("good");
    expect(journalBalanceWord({ dr: 500, cr: 0, bad: false })).toEqual({ word: "not balanced", tone: "bad" });
    expect(journalBalanceWord({ dr: 0, cr: 0, bad: true })).toEqual({ word: "invalid amounts", tone: "bad" });
  });
});
