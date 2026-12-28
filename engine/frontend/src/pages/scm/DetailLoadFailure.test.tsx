/* Regression: detail pages showed "X not found" when the request merely failed
   (timeout, 500, offline), so operators re-keyed documents that existed. Only a
   real 404 or an empty answer says "not found"; anything else says it could not
   load, shows the reason and offers Retry. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyLoadFailure, isNotFoundError } from "../../lib/loadFailure";

const { forgetMissingWorkspacePage, tellMissing } = vi.hoisted(() => ({ forgetMissingWorkspacePage: vi.fn(), tellMissing: vi.fn() }));
vi.mock("../../lib/workspaceTabs", () => ({ forgetMissingWorkspacePage }));
vi.mock("../../conts/embed", () => ({ tellMissing }));

import { DetailLoadFailure } from "./DetailLoadFailure";

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

afterEach(cleanup);

describe("classifyLoadFailure", () => {
  it("a 404 is not found", () => {
    expect(isNotFoundError(httpError(404, "gone"))).toBe(true);
    expect(classifyLoadFailure(httpError(404, "This order was deleted."))).toEqual({ kind: "not-found", reason: "This order was deleted." });
  });

  it("a successful answer with no record is not found", () => {
    expect(classifyLoadFailure(null)).toEqual({ kind: "not-found", reason: null });
  });

  it("a 500, a 503, a 403 or a network failure is a load failure, never not found", () => {
    for (const e of [httpError(500, "Server error"), httpError(503, "Busy"), httpError(403, "No access"), new TypeError("Failed to fetch")]) {
      expect(classifyLoadFailure(e).kind).toBe("load-failed");
    }
    expect(classifyLoadFailure(new Error(""))).toEqual({ kind: "load-failed", reason: "The request did not finish." });
  });
});

describe("DetailLoadFailure", () => {
  it("says not found on a 404 and offers no Retry", () => {
    render(<DetailLoadFailure noun="Purchase order" error={httpError(404, "That item could no longer be found. Please refresh.")} onRetry={vi.fn()} retrying={false} />);
    expect(screen.getByText("This purchase order was not found.")).toBeTruthy();
    expect(screen.getByText("It may have been deleted.")).toBeTruthy();
    /* Refreshing cannot bring it back (experience walk W8-42). */
    expect(screen.queryByText(/refresh/i)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a record not found is forgotten by its tab and by Property OS; a failed load is not", () => {
    forgetMissingWorkspacePage.mockClear();
    tellMissing.mockClear();
    window.history.replaceState(null, "", "/scm/sales-orders/999999");
    render(<DetailLoadFailure noun="Sales order" error={httpError(404, "")} onRetry={vi.fn()} retrying={false} />);
    expect(forgetMissingWorkspacePage).toHaveBeenCalledWith("/scm/sales-orders/999999");
    expect(tellMissing).toHaveBeenCalledTimes(1);
    cleanup();
    forgetMissingWorkspacePage.mockClear();
    tellMissing.mockClear();
    render(<DetailLoadFailure noun="Sales order" error={httpError(500, "Server error")} onRetry={vi.fn()} retrying={false} />);
    expect(forgetMissingWorkspacePage).not.toHaveBeenCalled();
    expect(tellMissing).not.toHaveBeenCalled();
  });

  it("on a timeout says it could not load, shows the reason, and Retry refetches", () => {
    const onRetry = vi.fn();
    render(<DetailLoadFailure noun="Purchase order" error={httpError(504, "The server took too long to answer.")} onRetry={onRetry} retrying={false} />);
    expect(screen.queryByText(/not found/i)).toBeNull();
    expect(screen.getByText("Could not load this purchase order.")).toBeTruthy();
    expect(screen.getByText("The server took too long to answer.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("disables Retry while the refetch runs", () => {
    render(<DetailLoadFailure noun="Consignment note" error={new TypeError("Failed to fetch")} onRetry={vi.fn()} retrying />);
    expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  });
});
