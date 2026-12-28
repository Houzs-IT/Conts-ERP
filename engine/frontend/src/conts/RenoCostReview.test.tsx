import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CostAlert } from "./renoCostReviewQueries";
import type { RenoProjectRow } from "./renoProjectsQueries";

// Needs review (SOP 4.2.1). Pinned: the page says when the alerts were last checked, in Malaysian time: an empty list
// looked the same whether nothing was over or the check had never run (production until 19 Dec 2026). An alert opens from
// its row, and the one dialog changes the expected cost or keeps it, each with a reason.
type Alerts = { data?: { checkedAt: string | null; alerts: CostAlert[] }; isLoading: boolean; isError: boolean };
let asked: Alerts;
let allowed = false;
let narrow = false;
const keep = vi.fn(() => Promise.resolve());
const change = vi.fn(() => Promise.resolve());
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ can: () => allowed }) }));
vi.mock("./renoCostReviewQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./renoCostReviewQueries")>()),
  useCostAlerts: () => asked,
  useKeepAlert: () => ({ mutateAsync: keep, isPending: false }),
  useChangeExpectedCost: () => ({ mutateAsync: change, isPending: false }),
}));

import { NeedsReview } from "./RenoCostReview";

const ALERT: CostAlert = {
  id: "a1", so_doc_no: "SO-1", kind: "LINE_OVER", so_item_id: "i1", budget_sen: 20_000, committed_sen: 99_140, gap_sen: 79_140,
  status: "OPEN", raised_at: "2026-12-19T06:00:00Z", project_name: "TROFI A-3-1", line_description: "CURTAIN",
  what: "Line over budget: CURTAIN", po_numbers: ["PO-1"],
};
const ROWS = [{ soDocNo: "SO-1", projectName: "TROFI A-3-1", expectedCostSen: 100_000, costSpentSen: 40_000, orderedNotBilledSen: 99_140 }] as RenoProjectRow[];

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  allowed = false;
  narrow = false;
  asked = { data: { checkedAt: "2026-12-19T23:05:00Z", alerts: [] }, isLoading: false, isError: false };
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (media: string) => ({ matches: narrow, media, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
});
afterEach(cleanup);

describe("when the alerts were last checked", () => {
  it("shows the day and time in Malaysia", () => {
    render(<NeedsReview rows={[]} />);
    expect(screen.getByText(/^Last checked 20\/12\/2026 07:05\. Opening this page .+ old\. A line alert/)).toBeTruthy();
  });

  it("claims no check while the list has not loaded", () => {
    asked = { isLoading: true, isError: false };
    render(<NeedsReview rows={[]} />);
    expect(screen.queryByText(/Last checked/)).toBeNull();
  });
});

describe("answering an alert", () => {
  const list = () => {
    asked.data!.alerts = [ALERT];
    render(<NeedsReview rows={ROWS} />);
    return screen.getByText("TROFI A-3-1");
  };
  const type = (label: string, value: string) => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };

  it("a double-click opens it; keeping the cost needs a reason", async () => {
    allowed = true;
    fireEvent.doubleClick(list());
    expect(screen.getByRole("dialog", { name: "Review expected cost" }).textContent).toContain("Line over budget: CURTAIN (PO-1)");
    fireEvent.click(screen.getByText("Keep as it is"));
    expect(screen.getByRole("alert").textContent).toBe("Say why the expected cost stays.");
    expect(keep).not.toHaveBeenCalled();
    type("Reason", " Price agreed ");
    fireEvent.click(screen.getByText("Keep as it is"));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(keep).toHaveBeenCalledWith({ id: "a1", note: "Price agreed" });
    expect(change).not.toHaveBeenCalled();
  });

  it("a tap opens it on a phone; the new cost is saved against the one shown", async () => {
    allowed = true;
    narrow = true;
    fireEvent.click(list());
    type("New expected cost (RM)", "1,800.00");
    type("Reason", "Curtains added");
    fireEvent.click(screen.getByRole("button", { name: "Change expected cost" }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(change).toHaveBeenCalledWith({ soDocNo: "SO-1", newExpectedSen: 180_000, expectedOldSen: 100_000, reason: "Curtains added" });
    expect(keep).not.toHaveBeenCalled();
  });

  it("stays shut for someone who may not decide", () => {
    fireEvent.doubleClick(list());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/Click an alert/)).toBeNull();
  });
});
