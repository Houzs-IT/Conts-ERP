import { describe, expect, it } from "vitest";
import { contractNotice, type ContractOutcome } from "./newContract";

const signed = (over: Partial<Extract<ContractOutcome, { signed: true }>> = {}): ContractOutcome => ({ signed: true, payments: { ok: true, payments: [] }, posting: { status: "posted" }, ...over });

describe("what is said after an order became a contract", () => {
  it("nothing when the order is no contract's business, or all of it is booked", () => {
    expect(contractNotice("SO-1", undefined)).toBeNull();
    expect(contractNotice("SO-1", signed())).toBeNull();
  });
  it("why it is still an ordinary order, and who finishes it", () => {
    const notice = contractNotice("SO-1", { signed: false, reason: "It is dated before go-live." });
    expect(notice?.title).toBe("SO-1 is saved, but it is not a contract yet");
    expect(notice?.body).toBe('It is dated before go-live. Finance can finish it with "Turn into contract" on the order.');
    expect(notice?.tone).toBeUndefined();
  });
  it("that its ledger entry or its payments are left", () => {
    expect(contractNotice("SO-1", signed({ posting: { status: "post_failed", reason: "The month is closed." } }))?.body).toContain("The month is closed.");
    expect(contractNotice("SO-1", signed({ payments: { ok: false, reason: "x" } }))?.body).toContain('"Finish payments"');
    const row = { paymentId: "p", amountSen: 100, jeNo: null };
    expect(contractNotice("SO-1", signed({ payments: { ok: true, payments: [{ ...row, status: "waiting" }] } }))).toBeNull();
    expect(contractNotice("SO-1", signed({ payments: { ok: true, payments: [{ ...row, status: "failed" }] } }))?.body).toContain('"Finish payments"');
  });
});
