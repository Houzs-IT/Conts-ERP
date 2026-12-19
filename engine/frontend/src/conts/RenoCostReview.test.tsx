import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// Needs review (SOP 4.2.1). Pinned: the page says when the alerts were last checked, in Malaysian time: an empty list
// looked the same whether nothing was over or the check had never run (production until 19 Dec 2026).
type Alerts = { data?: { checkedAt: string | null; alerts: unknown[] }; isLoading: boolean; isError: boolean };
let asked: Alerts;
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ can: () => false }) }));
vi.mock("../components/DataTable", () => ({ DataTable: ({ emptyLabel }: { emptyLabel: string }) => <div>{emptyLabel}</div> }));
vi.mock("./renoCostReviewQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./renoCostReviewQueries")>()),
  useCostAlerts: () => asked,
}));

import { NeedsReview } from "./RenoCostReview";
afterEach(cleanup);

describe("when the alerts were last checked", () => {
  it("shows the day and time in Malaysia", () => {
    asked = { data: { checkedAt: "2026-12-19T23:05:00Z", alerts: [] }, isLoading: false, isError: false };
    render(<NeedsReview rows={[]} />);
    expect(screen.getByText(/^Last checked 20\/12\/2026 07:05\. Opening this page .+ old\. A line alert/)).toBeTruthy();
  });

  it("claims no check while the list has not loaded", () => {
    asked = { isLoading: true, isError: false };
    render(<NeedsReview rows={[]} />);
    expect(screen.queryByText(/Last checked/)).toBeNull();
  });
});
