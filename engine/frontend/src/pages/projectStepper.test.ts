import { describe, it, expect } from "vitest";
import { itemComplete } from "./projects/checklistDone";

describe("itemComplete — approved counts as done", () => {
  it("is complete when status is done", () => {
    expect(itemComplete({ status: "done", review_status: null })).toBe(true);
  });
  it("is complete when status is N/A", () => {
    expect(itemComplete({ status: "na", review_status: null })).toBe(true);
  });
  it("is complete when APPROVED even though status is still pending", () => {
    expect(itemComplete({ status: "pending", review_status: "approved" })).toBe(true);
  });
  it("is NOT complete while only submitted for review", () => {
    expect(itemComplete({ status: "pending", review_status: "pending_review" })).toBe(false);
  });
  it("is NOT complete when pending with no review", () => {
    expect(itemComplete({ status: "pending", review_status: null })).toBe(false);
  });
  it("is NOT complete when rejected", () => {
    expect(itemComplete({ status: "pending", review_status: "rejected" })).toBe(false);
  });
});
