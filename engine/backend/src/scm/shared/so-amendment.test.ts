import { describe, it, expect } from "vitest";
import { nextStatus, canTransition, receivedFloorViolation, type AmendStatus } from "./so-amendment";

describe("so-amendment state machine", () => {
  it("allows the happy path in order", () => {
    expect(canTransition("REQUESTED", "supplier-confirm")).toBe(true);
    expect(canTransition("SUPPLIER_PENDING", "approve-so")).toBe(true);
    expect(canTransition("SO_APPROVED", "approve-po")).toBe(true);
    expect(canTransition("PO_APPROVED", "send")).toBe(true);
  });
  it("blocks out-of-order transitions", () => {
    expect(canTransition("REQUESTED", "approve-po")).toBe(false);
    expect(canTransition("SENT", "reject")).toBe(false);
  });
  it("allows reject from any pre-approved gate", () => {
    for (const s of ["REQUESTED", "SUPPLIER_PENDING", "SO_APPROVED", "PO_APPROVED"] as AmendStatus[])
      expect(canTransition(s, "reject")).toBe(true);
  });
  it("nextStatus maps each action", () => {
    expect(nextStatus("REQUESTED", "supplier-confirm")).toBe("SUPPLIER_PENDING");
    expect(nextStatus("SUPPLIER_PENDING", "approve-so")).toBe("SO_APPROVED");
  });
  it("flags a line dropping below received qty", () => {
    expect(receivedFloorViolation({ newQty: 1 }, { receivedQty: 3 })).toBe(true);
    expect(receivedFloorViolation({ newQty: 5 }, { receivedQty: 3 })).toBe(false);
    expect(receivedFloorViolation({ newQty: null }, { receivedQty: 3 })).toBe(false);
  });
});

describe("withdraw", () => {
  it("closes a still-REQUESTED amendment", () => {
    expect(canTransition("REQUESTED", "withdraw")).toBe(true);
    expect(nextStatus("REQUESTED", "withdraw")).toBe("REJECTED");
  });

  it("lands on the SAME terminal state as reject, so the order is freed", () => {
    expect(nextStatus("REQUESTED", "withdraw")).toBe(nextStatus("REQUESTED", "reject"));
  });

  it("is refused once anyone has acted on the amendment", () => {
    for (const s of ["SUPPLIER_PENDING", "SO_APPROVED", "PO_APPROVED"] as AmendStatus[]) {
      expect(canTransition(s, "withdraw")).toBe(false);
      expect(nextStatus(s, "withdraw")).toBeNull();
    }
  });

  it("cannot reopen a closed amendment", () => {
    expect(canTransition("REJECTED", "withdraw")).toBe(false);
    expect(canTransition("SENT", "withdraw")).toBe(false);
  });

  it("leaves every pre-existing transition untouched", () => {
    expect(canTransition("REQUESTED", "supplier-confirm")).toBe(true);
    expect(canTransition("SUPPLIER_PENDING", "approve-so")).toBe(true);
    expect(canTransition("SO_APPROVED", "approve-po")).toBe(true);
    expect(canTransition("PO_APPROVED", "send")).toBe(true);
    expect(canTransition("REQUESTED", "reject")).toBe(true);
  });
});
