/* A deposit's quotation is booked at the whole quotation (finance, 7 Dec 2026: three GL Glass quotations were booked at
 * the 50% deposit alone, so their balance could not be asked for). The total is in the note the request form writes. */
import { describe, expect, test } from "vitest";
import { depositQuoteAmounts, quoteTotalOfNote } from "./ApInvoices";

const line = (amountSen: number) => ({ description: null, amountSen, department: "supply", projectId: 7, unitId: null });

describe("a deposit's quotation", () => {
  test("reads the total from the note", () => {
    expect(quoteTotalOfNote("Deposit 50% of RM 1,580.00 · Supply & install")).toBe(158_000);
    expect(quoteTotalOfNote("Deposit of RM 2,650.00")).toBe(265_000);
    expect(quoteTotalOfNote("Supply & install")).toBeNull();
  });
  test("spreads the deposit's lines up to the total in whole sen, adding up exactly", () => {
    expect(depositQuoteAmounts({ type: "DEPOSIT", note: "Deposit 50% of RM 1,580.00", lines: [line(79_000)] })).toEqual({ totalSen: 158_000, amounts: [158_000] });
    const two = depositQuoteAmounts({ type: "DEPOSIT", note: "Deposit 30% of RM 1,000.01", lines: [line(10_000), line(20_000)] })!;
    expect(two.amounts.reduce((n, a) => n + a, 0)).toBe(100_001);
    expect(two.amounts[0]).toBe(33_333);
  });
  test("nothing to change: a payment, no total named, or a total no bigger than the deposit", () => {
    expect(depositQuoteAmounts({ type: "PAYMENT", note: "Deposit 50% of RM 1,580.00", lines: [line(79_000)] })).toBeNull();
    expect(depositQuoteAmounts({ type: "DEPOSIT", note: "Glass", lines: [line(79_000)] })).toBeNull();
    expect(depositQuoteAmounts({ type: "DEPOSIT", note: "Deposit of RM 790.00", lines: [line(79_000)] })).toBeNull();
  });
});
