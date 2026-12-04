import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

// Maintenance spend (chew, 4 Dec 2026: "我想要一个list 可以看到maintenance task 时spend的价钱"): a month's receipt
// lines for maintenance jobs or on Maintenance, each with its unit, job, what the owner pays, what, shop, receipt,
// status, who and amount, in Finance's table ("你可以套用finance 的table"). The job opens in Property OS ("从这里我也要可以
// 点开task"); a line with no job can be put on one of its unit's jobs ("就放在到时让他们选job").
const SPEND = {
  month: "2026-11", from: "2026-11-01", to: "2026-11-30", maintenance: "Maintenance", jobBilling: true, mayChooseJob: true,
  rows: [
    { receiptId: "r9", receiptNo: "CLM-2611-003", lineId: "l9", spendDate: "2026-11-20", unitId: "u-b3302", unitLabel: "CONTINEW B-33-02",
      jobId: "job-lock", jobTitle: "Smartlock low battery", what: "Change smartlock battery", shop: "99 SPEED MART SDN. BHD.", amountSen: 1290,
      status: "HANDED_IN", handedInBy: "Amin", files: [{ id: "f9", fileName: "IMG_4585.png", mime: "image/png" }],
      jobCharge: { stage: "done", chargeTo: "owner", quoteSen: null, finalSen: 3500, ownerChargedSen: 3500, billingDate: "2026-11-21" },
      recovery: null, canChooseJob: false },
    { receiptId: "r1", receiptNo: "CLM-2611-075", lineId: "l1", spendDate: "2026-11-28", unitId: "u-b1703a", unitLabel: "CONTINEW B-17-03A",
      jobId: "job-basin", jobTitle: "Master bathroom basin leaking", what: null, shop: null, amountSen: 550, status: "HANDED_IN", handedInBy: "Kim",
      files: [], jobCharge: { stage: "repaired", chargeTo: "owner", quoteSen: 4500, finalSen: null, ownerChargedSen: null, billingDate: null },
      recovery: null, canChooseJob: false },
    { receiptId: "r2", receiptNo: "CLM-2611-076", lineId: "l2", spendDate: "2026-11-27", unitId: "u-a3105", unitLabel: "ASTRUM AMPANG A-31-05",
      jobId: null, jobTitle: null, what: "Socket issue", shop: null, amountSen: 1120, status: "TOPPED_UP", handedInBy: "", files: [],
      jobCharge: null, recovery: null, canChooseJob: true },
    { receiptId: "r3", receiptNo: "CLM-2611-080", lineId: "l3", spendDate: "2026-11-28", unitId: "u-a3105", unitLabel: "ASTRUM AMPANG A-31-05",
      jobId: null, jobTitle: null, what: "Paint", shop: "ACE HARDWARE", amountSen: 3000, status: "CHECKED", handedInBy: "Kim", files: [],
      jobCharge: null, recovery: { amountSen: 1000, charged: true }, canChooseJob: false },
    { receiptId: "r4", receiptNo: "CLM-2611-077", lineId: "l4", spendDate: "2026-11-27", unitId: "u-c1710", unitLabel: "SV2 Tower C&D C-17-10",
      jobId: null, jobTitle: null, what: "Socket", shop: null, amountSen: 1120, status: "HANDED_IN", handedInBy: "", files: [],
      jobCharge: null, recovery: null, canChooseJob: true },
  ],
  totals: { lines: 5, amountSen: 7080, onJob: { lines: 2, amountSen: 1840 }, noJob: { lines: 3, amountSen: 5240 } },
  choices: { "u-a3105": [
    { id: "job-socket", title: "No power at the bedroom socket", reportedOn: "2026-11-26", stage: "open" },
    { id: "job-paint", title: "Repaint the living room wall", reportedOn: "2026-10-02", stage: "done" },
  ] },
};
let answer: unknown = SPEND;
const fetched: Array<{ url: string; init?: RequestInit }> = [];
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string, init?: RequestInit) => {
    fetched.push({ url, init });
    if (init?.method === "POST") return { ok: true, jobTitle: "No power at the bedroom socket" };
    return answer;
  }),
}));
const opened: string[] = [];
vi.mock("./embed", () => ({ CONTS_EMBEDDED: true, openInPropertyOs: (p: string) => { opened.push(p); return true; } }));
let picked: string | null = "job-socket";
const asked: Array<{ title: string; options: Array<{ value: string; label: string; detail?: string }> }> = [];
vi.mock("../vendor/scm/components/ChoiceDialog", () => ({
  useChoice: () => async (o: { title: string; options: Array<{ value: string; label: string; detail?: string }> }) => { asked.push(o); return picked; },
}));
/* Finance's table, drawn plainly: each column's cell, and its footer total. */
vi.mock("../components/DataTable", () => ({
  DataTable: ({ rows, columns, caption, emptyLabel }: {
    rows: Array<{ lineId: string }> | null; caption?: string; emptyLabel?: string;
    columns: Array<{ key: string; defaultHidden?: boolean; render: (r: unknown) => React.ReactNode; total?: (rs: unknown[]) => React.ReactNode }>;
  }) => (
    rows && rows.length === 0 ? <p>{emptyLabel}</p> : (
      <table aria-label={caption}>
        <tbody>
          {(rows ?? []).map((r) => <tr key={r.lineId}>{columns.filter((c) => !c.defaultHidden).map((c) => <td key={c.key} data-col={c.key}>{c.render(r)}</td>)}</tr>)}
          <tr data-row="total">{columns.filter((c) => !c.defaultHidden).map((c) => <td key={c.key}>{c.total?.(rows ?? [])}</td>)}</tr>
        </tbody>
      </table>
    )
  ),
}));

import { MaintenanceSpend, lineCount, ownerPays, statusLabel, type SpendRow } from "./MaintenanceSpend";

const draw = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><MaintenanceSpend /></MemoryRouter>
  </QueryClientProvider>,
);
const rowOf = async (receiptNo: string) => (await screen.findByText(receiptNo)).closest("tr")!;
const cell = (tr: HTMLElement, col: string) => tr.querySelector(`[data-col="${col}"]`)!;

describe("maintenance spend", () => {
  it("counts lines and names statuses as Petty cash does", () => {
    expect(lineCount(1)).toBe("1 receipt line");
    expect(lineCount(8)).toBe("8 receipt lines");
    expect(statusLabel("HANDED_IN")).toBe("Waiting for a check");
    expect(statusLabel("SOMETHING_NEW")).toBe("SOMETHING_NEW");
  });

  it("says what the owner pays, from the job or the claim", () => {
    const [lock, basin, socket, paint] = SPEND.rows as SpendRow[];
    expect(ownerPays(lock!)).toEqual({ sen: 3500, why: "Charged, billed 2026-11-21" });
    expect(ownerPays(basin!)).toEqual({ sen: null, why: "Not yet: repair finished, not Done · quote 45.00" });
    expect(ownerPays(socket!, 2)).toEqual({ sen: null, why: "Choose the job first" });
    /* No job on the unit to choose (C-17-10): nothing to choose first. */
    expect(ownerPays(socket!, 0)).toEqual({ sen: null, why: "No job" });
    expect(ownerPays(socket!)).toEqual({ sen: null, why: "No job" });
    expect(ownerPays(paint!)).toEqual({ sen: 1000, why: "Paid back on the claim (charged)" });
    expect(ownerPays({ ...basin!, jobCharge: { stage: "done", chargeTo: "the_conts", quoteSen: null, finalSen: 2000, ownerChargedSen: null, billingDate: null } }).why).toBe("Done · company pays");
    expect(ownerPays({ ...basin!, jobCharge: { stage: "open", chargeTo: null, quoteSen: null, finalSen: null, ownerChargedSen: null, billingDate: null } }).why).toBe("Not yet: job open");
    /* Before the jobs carry their billing: the job says. */
    expect(ownerPays({ ...basin!, jobCharge: null })).toEqual({ sen: null, why: "Set in the job" });
  });

  it("lists each receipt line with its unit, job, owner charge, shop, receipt and amount, and the totals", async () => {
    answer = SPEND;
    draw();
    const lock = await rowOf("CLM-2611-003");
    expect(lock.textContent).toContain("2026-11-20");
    expect(lock.textContent).toContain("CONTINEW B-33-02");
    expect(cell(lock, "job").textContent).toContain("Smartlock low battery");
    expect(cell(lock, "job").textContent).toContain("Done");
    expect(cell(lock, "owner").textContent).toContain("35.00");
    expect(lock.textContent).toContain("99 SPEED MART SDN. BHD.");
    expect(lock.textContent).toContain("Waiting for a check");
    expect(lock.textContent).toContain("Amin");
    expect(cell(lock, "amount").textContent).toBe("12.90");
    expect(within(lock).getByRole("button", { name: /Photo/ })).toBeTruthy();
    const socket = await rowOf("CLM-2611-076");
    expect(cell(socket, "job").textContent).toContain("No job named");
    expect(cell(socket, "owner").textContent).toContain("Choose the job first");
    /* A unit with no repair job: no Choose job, and the owner column does not ask for one. */
    const noJobs = await rowOf("CLM-2611-077");
    expect(cell(noJobs, "job").textContent).toContain("No repair job on this unit");
    expect(within(noJobs).queryByRole("button", { name: "Choose job" })).toBeNull();
    expect(cell(noJobs, "owner").textContent).toContain("No job");
    expect(cell(noJobs, "owner").textContent).not.toContain("Choose the job first");
    expect(socket.textContent).toContain("Topped up");
    /* The claim's owner recovery stands instead of a job, so its job is not chosen here. */
    const paint = await rowOf("CLM-2611-080");
    expect(cell(paint, "owner").textContent).toContain("10.00");
    expect(within(paint).queryByRole("button", { name: "Choose job" })).toBeNull();
    expect(screen.getByRole("table", { name: "Receipt lines" }).querySelector('[data-row="total"]')!.textContent).toContain("70.80");
    expect(within(screen.getByRole("group", { name: "For a job" })).getByText("18.40")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "No job named" })).getByText("52.40")).toBeTruthy();
    expect(screen.getByText(/kept on a job only as a photo/)).toBeTruthy();
  });

  it("opens the job in Property OS", async () => {
    answer = SPEND;
    draw();
    const basin = await rowOf("CLM-2611-075");
    fireEvent.click(within(basin).getByRole("button", { name: "Master bathroom basin leaking" }));
    expect(opened).toEqual(["/operations/maintenance?id=job-basin"]);
  });

  it("puts a no-job line on the job chosen from its unit's jobs", async () => {
    answer = SPEND;
    picked = "job-socket";
    draw();
    const socket = await rowOf("CLM-2611-076");
    fireEvent.click(within(socket).getByRole("button", { name: "Choose job" }));
    await waitFor(() => expect(fetched.some((f) => f.init?.method === "POST")).toBe(true));
    const post = fetched.find((f) => f.init?.method === "POST")!;
    expect(post.url).toBe("/accounting/reports/maintenance-spend/lines/l2/job");
    expect(JSON.parse(String(post.init!.body))).toEqual({ jobId: "job-socket" });
    expect(asked.at(-1)!.title).toBe("Which job is CLM-2611-076's RM 11.20 for?");
    expect(asked.at(-1)!.options).toEqual([
      { value: "job-socket", label: "No power at the bedroom socket", detail: "Reported 2026-11-26 · Open" },
      { value: "job-paint", label: "Repaint the living room wall", detail: "Reported 2026-10-02 · Done" },
    ]);
  });

  it("chooses nothing when the dialog is closed", async () => {
    fetched.length = 0;
    answer = SPEND;
    picked = null;
    draw();
    fireEvent.click(within(await rowOf("CLM-2611-076")).getByRole("button", { name: "Choose job" }));
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(fetched.some((f) => f.init?.method === "POST")).toBe(false);
  });

  it("a viewer sees no Choose job", async () => {
    answer = { ...SPEND, mayChooseJob: false };
    draw();
    expect(within(await rowOf("CLM-2611-076")).queryByRole("button", { name: "Choose job" })).toBeNull();
  });

  it("reads the month asked for, and says when there is nothing", async () => {
    answer = { ...SPEND, month: "2026-10", rows: [], totals: { lines: 0, amountSen: 0, onJob: { lines: 0, amountSen: 0 }, noJob: { lines: 0, amountSen: 0 } } };
    draw();
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-10" } });
    await waitFor(() => expect(fetched.map((f) => f.url)).toContain("/accounting/reports/maintenance-spend?month=2026-10"));
    expect(await screen.findByText(/No maintenance receipts for/)).toBeTruthy();
  });

  it("says when no department is set as Maintenance", async () => {
    answer = { ...SPEND, maintenance: null };
    draw();
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByText(/only receipts for a job are listed/)).toBeTruthy();
  });
});
