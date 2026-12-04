import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

// Maintenance spend (chew, 4 Dec 2026: "我想要一个list 可以看到maintenance task 时spend的价钱"): a month's receipt
// lines for maintenance jobs or on Maintenance, each with its unit, job, what, shop, receipt, status, who and amount.
const SPEND = {
  month: "2026-11", from: "2026-11-01", to: "2026-11-30", maintenance: "Maintenance",
  rows: [
    { receiptId: "r9", receiptNo: "CLM-2611-003", lineId: "l9", spendDate: "2026-11-20", unitId: "u-b3302", unitLabel: "CONTINEW B-33-02",
      jobId: "job-lock", jobTitle: "Smartlock low battery", what: "Change smartlock battery", shop: "99 SPEED MART SDN. BHD.", amountSen: 1290,
      status: "HANDED_IN", handedInBy: "Amin", files: [{ id: "f9", fileName: "IMG_4585.png", mime: "image/png" }] },
    { receiptId: "r2", receiptNo: "CLM-2611-076", lineId: "l2", spendDate: "2026-11-27", unitId: "u-a3105", unitLabel: "ASTRUM AMPANG A-31-05",
      jobId: null, jobTitle: null, what: null, shop: null, amountSen: 1120, status: "TOPPED_UP", handedInBy: "", files: [] },
  ],
  totals: { lines: 2, amountSen: 2410, onJob: { lines: 1, amountSen: 1290 }, noJob: { lines: 1, amountSen: 1120 } },
};
let answer: unknown = SPEND;
const fetched: string[] = [];
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string) => { fetched.push(url); return answer; }),
}));

import { MaintenanceSpend, lineCount, statusLabel } from "./MaintenanceSpend";

const draw = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><MaintenanceSpend /></MemoryRouter>
  </QueryClientProvider>,
);

describe("maintenance spend", () => {
  it("counts lines and names statuses as Petty cash does", () => {
    expect(lineCount(1)).toBe("1 receipt line");
    expect(lineCount(8)).toBe("8 receipt lines");
    expect(statusLabel("HANDED_IN")).toBe("Waiting for a check");
    expect(statusLabel("SOMETHING_NEW")).toBe("SOMETHING_NEW");
  });

  it("lists each receipt line with its unit, job, shop, receipt and amount, and the totals", async () => {
    answer = SPEND;
    draw();
    const table = await screen.findByRole("table", { name: "Maintenance spend" });
    const lock = within(table).getByText("CLM-2611-003").closest("tr")!;
    expect(lock.textContent).toContain("2026-11-20");
    expect(lock.textContent).toContain("CONTINEW B-33-02");
    expect(lock.textContent).toContain("Smartlock low battery");
    expect(lock.textContent).toContain("99 SPEED MART SDN. BHD.");
    expect(lock.textContent).toContain("Waiting for a check");
    expect(lock.textContent).toContain("Amin");
    expect(lock.textContent).toContain("12.90");
    expect(within(lock).getByRole("button", { name: /Photo/ })).toBeTruthy();
    const socket = within(table).getByText("CLM-2611-076").closest("tr")!;
    expect(socket.textContent).toContain("No job named");
    expect(socket.textContent).toContain("Topped up");
    expect(within(table).getByText(/^Total/).closest("tr")!.textContent).toContain("24.10");
    expect(within(screen.getByRole("group", { name: "For a job" })).getByText("12.90")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "No job named" })).getByText("11.20")).toBeTruthy();
    expect(screen.getByText(/kept on a job only as a photo/)).toBeTruthy();
  });

  it("reads the month asked for, and says when there is nothing", async () => {
    answer = { ...SPEND, month: "2026-10", rows: [], totals: { lines: 0, amountSen: 0, onJob: { lines: 0, amountSen: 0 }, noJob: { lines: 0, amountSen: 0 } } };
    draw();
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-10" } });
    await waitFor(() => expect(fetched).toContain("/accounting/reports/maintenance-spend?month=2026-10"));
    expect(await screen.findByText(/No maintenance receipts for/)).toBeTruthy();
  });

  it("says when no department is set as Maintenance", async () => {
    answer = { ...SPEND, maintenance: null };
    draw();
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByText(/only receipts for a job are listed/)).toBeTruthy();
  });
});
