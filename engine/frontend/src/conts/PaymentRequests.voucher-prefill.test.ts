/* Make voucher on staff claims fills the New voucher form (chew, 16 Nov 2026). A claim handed in for someone else pays that
   person (chew, 16 Dec 2026: KENG hands claims in for others). */
import { describe, expect, test } from "vitest";
import { accountNote, voucherPrefill } from "./PaymentRequests";
import type { Receipt } from "./claimsQueries";

const claim = (receiptNo: string, over: Partial<Receipt> = {}): Receipt => ({
  id: receiptNo, receiptNo, submitterUserId: "u-keng", submitterName: "KENG", floatId: null, spendDate: "2026-12-14", amountSen: 135200, vendorName: "STAR LED",
  note: null, status: "HANDED_IN", rejectReason: null, checkedAt: null, checkedBy: null, topUpPvId: null, paybackPvId: null, replacesId: null, source: "property_os",
  lines: [{ department: "shared", unitId: null, maintenanceIssueId: null, projectId: null, accountCode: null, amountSen: 135200, description: "Lights" }], files: [],
  bank: { bankName: "Maybank", accountNo: "1234567890", accountName: "KENG", fromClaim: true, differsFromSaved: true }, payTo: "KENG", ...over,
});
const forAli = claim("CLM-2612-059", { payTo: "ALI BIN ABU", bank: { bankName: "CIMB Bank", accountNo: "8000111222", accountName: "ALI BIN ABU", fromClaim: true, differsFromSaved: true } });

const prefill = (...claims: Receipt[]) => voucherPrefill(claims.map((c) => ({ kind: "claim", id: c.id, c })));

describe("the voucher form filled in from claims", () => {
  test("one for someone else: the payee is the name on the account, and the note says who handed it in", () => {
    const v = prefill(forAli);
    expect(v.payeeName).toBe("ALI BIN ABU");
    expect(v.notes).toBe("CLM-2612-059 KENG — CIMB Bank 8000111222 (ALI BIN ABU)");
  });
  test("with the person's own: two payees, each line under who is paid", () => {
    const v = prefill(claim("CLM-2612-058"), forAli);
    expect(v.payeeName).toBe("Various (2)");
    expect(v.lines.map((l) => l.description)).toEqual(["KENG · Lights", "ALI BIN ABU · Lights"]);
    expect(v.lines.map((l) => [l.staffReceiptId, l.sourceNo])).toEqual([["CLM-2612-058", "CLM-2612-058"], ["CLM-2612-059", "CLM-2612-059"]]);
  });
  test("an engine that does not say yet: the person who handed it in", () => {
    expect(prefill(claim("CLM-2612-058", { payTo: undefined })).payeeName).toBe("KENG");
  });
});

test("beside the account: nothing for the person's own, whose it is when it is saved for a colleague, else a warning", () => {
  expect(accountNote(claim("CLM-2612-058", { bank: { ...forAli.bank!, differsFromSaved: false } }))).toBe("");
  expect(accountNote({ ...forAli, bankSavedFor: "William" })).toBe(" · William's saved account");
  expect(accountNote(forAli)).toBe(" · not the saved account");
});
