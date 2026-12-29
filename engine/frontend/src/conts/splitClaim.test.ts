import { describe, expect, it } from "vitest";
import type { ExtractedBill } from "../vendor/scm/lib/payment-voucher-queries";
import type { ClaimLine } from "./claimsQueries";
import { addedLine, linesAsSent, linesFromReads, linesToSend, totalOf, unfinished } from "./splitClaim";

// One claim, several receipts (finance, 29 Dec 2026): a line per receipt, nothing guessed that the claim or the paper
// does not say, and every page left out named.
const line = (over: Partial<ClaimLine> = {}): ClaimLine => ({ id: "L1", department: "supply", subDepartmentId: "S1", unitId: null, maintenanceIssueId: null, projectId: 7, accountCode: null, amountSen: 50000, description: "Shopee", ...over });
const read = (index: number, over: Record<string, unknown> = {}, account: string | null = null): ExtractedBill => ({
  index, ok: true, supplierMatch: null, memory: account ? { payeeName: null, debitAccountCode: account, purpose: null, timesSeen: 1 } : null,
  extraction: { vendorName: `Shop ${index + 1}`, vendorRegNo: null, documentKind: "receipt", invoiceNumber: null, invoiceDate: null, dueDate: null, currency: "MYR", totalSen: 10000, sstSen: null, lines: [], summary: "paint", ...over },
});
const known = new Set(["601-0050"]);
const none = () => null;

describe("linesFromReads", () => {
  it("gives a line per receipt, for the claim's project, with the vendor's last account when it may be used", () => {
    const { lines, notes } = linesFromReads([line()], [read(0, { totalSen: 30000 }, "601-0050"), read(1, { totalSen: 20000 }, "400-0000")], known);
    expect(lines.map((l) => [l.page, l.description, l.amountSen, l.accountCode, l.projectId])).toEqual([[1, "SHOP 1 - PAINT", 30000, "601-0050", 7], [2, "SHOP 2 - PAINT", 20000, "", 7]]);
    expect([totalOf(lines), unfinished(lines), notes]).toEqual([50000, 1, []]);
    expect(linesToSend(lines, none)[1]).toEqual({ id: "L1", department: "supply", subDepartmentId: "S1", unitId: null, projectId: 7, maintenanceIssueId: null, accountCode: "", amountSen: 20000, description: "SHOP 2 - PAINT" });
  });
  it("leaves out a payment slip, a repeated receipt, a page with no total and one not read, and says so", () => {
    const { lines, notes } = linesFromReads([line()], [read(0, { invoiceNumber: "A-1" }), read(1, { invoiceNumber: "a1" }), read(2, { documentKind: "payment_proof" }), read(3, { totalSen: null }), { index: 4, ok: false, reason: "x" }], known);
    expect(lines).toHaveLength(1);
    expect(notes).toEqual(["Page 2 is left out: it repeats page 1.", "Page 3 is left out: payment slip.", "Page 4 shows no total: add its line if it is a receipt.", "Page 5 could not be read."]);
  });
  it("gives a line per purchase on a page of several", () => {
    const { lines } = linesFromReads([line()], [read(0, { severalReceipts: true, lines: [{ description: "toll", amountSen: 500 }, { description: "parking", amountSen: 700 }, { description: "void", amountSen: 0 }] })], known);
    expect(lines.map((l) => [l.description, l.amountSen, l.page])).toEqual([["TOLL", 500, 1], ["PARKING", 700, 1]]);
  });
  it("on a claim of several lines, follows the line of the same amount and leaves the rest to choose", () => {
    const sent = [line({ id: "A", amountSen: 100, projectId: 1, accountCode: "905-0000" }), line({ id: "B", amountSen: 200, projectId: 2 })];
    const { lines } = linesFromReads(sent, [read(0, { totalSen: 200 }), read(1, { totalSen: 100 }), read(2, { totalSen: 300 })], known);
    expect(lines.map((l) => [l.from?.id ?? null, l.projectId, l.accountCode])).toEqual([["B", 2, ""], ["A", 1, "905-0000"], [null, null, ""]]);
    expect(linesToSend(lines, none)[2]).not.toHaveProperty("id");
    expect(unfinished([{ ...lines[2]!, accountCode: "905-0000" }])).toBe(1); // its department
  });
  it("keeps the claim's own lines when the pages say less, or nothing", () => {
    const sent = [line({ id: "A" }), line({ id: "B" })];
    expect(linesFromReads(sent, [read(0)], known).lines).toEqual(linesAsSent(sent));
    expect(linesFromReads(sent, [], known).lines).toEqual(linesAsSent(sent));
  });
});
it("a line added is for what the one above is for, and its number is never one already used", () => {
  const all = linesAsSent([line({ id: "A" }), line({ id: "B", projectId: 9 })]);
  const added = addedLine(all);
  expect([added.rid, added.projectId, added.from?.id, added.amountSen]).toEqual([3, 9, "B", 0]);
  const older = addedLine(linesAsSent([line({ subDepartmentId: null, department: "rental", unitId: "U1", projectId: null })]));
  expect(linesToSend([older], none)[0]).toMatchObject({ department: "rental", unitId: "U1" });
});
it("a job goes with its unit", () => {
  const [l] = linesAsSent([line({ department: "rental", unitId: "U1", projectId: null, maintenanceIssueId: "J1" })]);
  expect(linesToSend([l!], none)[0]!.maintenanceIssueId).toBe("J1");
  expect(linesToSend([{ ...l!, saved: undefined, unitId: "U2" }], none)[0]!.maintenanceIssueId).toBeNull();
});
