import { beforeEach, describe, expect, it } from "vitest";
import { TRANSIENT_OWNER_KEY, claimTransientStorage } from "./transientOwner";
import { LIST_MEMORY_KEY } from "../hooks/useListMemory";

describe("claimTransientStorage", () => {
  beforeEach(() => sessionStorage.clear());

  it("keeps one person's lists when the same person signs in again", () => {
    claimTransientStorage(7);
    sessionStorage.setItem(LIST_MEMORY_KEY, JSON.stringify({ "packages.q": "tower" }));
    claimTransientStorage(7);
    expect(sessionStorage.getItem(LIST_MEMORY_KEY)).toContain("tower");
  });

  it("drops the last person's searches and filters when someone else signs in on the same tab", () => {
    claimTransientStorage(7);
    sessionStorage.setItem(LIST_MEMORY_KEY, JSON.stringify({ "packages.q": "tower" }));
    sessionStorage.setItem("renovation-quotations.list-view", JSON.stringify({ q: "demo", status: "DRAFT" }));
    sessionStorage.setItem("houzs.assrListFilter.v1", "{}");
    claimTransientStorage(8);
    expect(sessionStorage.getItem(LIST_MEMORY_KEY)).toBeNull();
    expect(sessionStorage.getItem("renovation-quotations.list-view")).toBeNull();
    expect(sessionStorage.getItem("houzs.assrListFilter.v1")).toBeNull();
    expect(sessionStorage.getItem(TRANSIENT_OWNER_KEY)).toBe("8");
  });

  it("leaves keys that are not TRANSIENT alone", () => {
    sessionStorage.setItem("not-a-registered-key", "kept");
    claimTransientStorage(9);
    expect(sessionStorage.getItem("not-a-registered-key")).toBe("kept");
  });
});
