import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

// Maintenance spend (chew, 4 Dec 2026: "我想要一个list 可以看到maintenance task 时spend的价钱"): a month's receipt
// lines for maintenance jobs or on Maintenance, each with its unit, job, what the owner pays, what, shop, receipt,
// status, who and amount, in Finance's table ("你可以套用finance 的table"). The job opens in Property OS ("从这里我也要可以
// 点开task"); a line with no job can be put on one of its unit's jobs ("就放在到时让他们选job"). Below, what finance paid
// itself on 650-0120, where finance charges the owners ("2. 我这边直接做付款的", "或者说直接fully cover by owner",
// "每笔让财务自己选": O2 or Add. ded., O2 first). A payment opens with a double-click, its row one tidy line
// ("做好看整齐，要可以双击点开"), with the whole payment filled in ("那个amount 可以让他自动填吗，就是我点开时").
const FINANCE = {
  account: "650-0120", listedFrom: "2026-11", listed: true, ready: true,
  rows: [
    { lineId: "gl-1", date: "2026-11-04", source: "ACJ", docNo: "HPV-2611-082", jeNo: "JE-2611-0191", what: "SERVICE CHARGE NOV26",
      paidTo: "LAW HUI SHAN", unitId: "u-a4005", unitLabel: "SKYLINE KL A-40-05", amountSen: 38985, reversed: false, requestRecoveries: [],
      charges: [{ unitId: "u-a4005", unitLabel: "SKYLINE KL A-40-05", amountSen: 38985, placement: "o2", landsIn: "2026-11", setBy: "Fiona", setAt: "2026-12-04T03:00:00Z" }] },
    { lineId: "gl-2", date: "2026-11-04", source: "ACJ", docNo: "HPV-2611-083", jeNo: "JE-2611-0191", what: "SINKING FUND NOV26",
      paidTo: "LAW HUI SHAN", unitId: "u-a4005", unitLabel: "SKYLINE KL A-40-05", amountSen: 3899, reversed: false, requestRecoveries: [], charges: [] },
    { lineId: "gl-3", date: "2026-11-02", source: "ACJ", docNo: "HPV-2611-028", jeNo: "JE-2611-0125", what: "CHEMICAL SERVICING WORK - 5 UNIT",
      paidTo: "UP YOUR HOME SERVICES SDN BHD", unitId: "u-mk2716", unitLabel: "ARTE MONT KIARA MK2-27-16", amountSen: 60000, reversed: false, requestRecoveries: [], charges: [] },
    { lineId: "gl-4", date: "2026-11-30", source: "API", docNo: "TC-API-2611-111", jeNo: "JE-2611-0948", what: "TOP UP GAS",
      paidTo: "SP CRYSTAL COOL ENTERPRISE", unitId: "u-b2203", unitLabel: "M VERTICA B-22-03A", amountSen: 12000, reversed: false,
      requestRecoveries: [{ unitId: "u-b2203", unitLabel: "M VERTICA B-22-03A", amountSen: 12000, charged: true }], charges: [] },
    { lineId: "gl-5", date: "2026-11-15", source: "API", docNo: "TC-API-2611-150", jeNo: "JE-2611-0800", what: "SERVICE A/C",
      paidTo: null, unitId: "u-d1803", unitLabel: "M VERTICA D-18-03", amountSen: 12000, reversed: true, requestRecoveries: [],
      charges: [{ unitId: "u-d1803", unitLabel: "M VERTICA D-18-03", amountSen: 12000, placement: "deduction", landsIn: "2026-11" }] },
  ],
  totals: { lines: 4, amountSen: 114884, chargedSen: 50985 },
};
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
  finance: FINANCE, mayChargeOwner: true,
};
let answer: unknown = SPEND;
let refusal: string | null = null;
const fetched: Array<{ url: string; init?: RequestInit }> = [];
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string, init?: RequestInit) => {
    fetched.push({ url, init });
    if (init?.method === "POST") return { ok: true, jobTitle: "No power at the bedroom socket" };
    if (init?.method === "PUT") { if (refusal) throw new Error(refusal); return { ok: true, charges: [] }; }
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
/* The unit picker, drawn as a plain list. */
vi.mock("./Pickers", () => ({
  UnitPicker: ({ value, onChange, ariaLabel }: { value: string | null; onChange: (v: string | null) => void; ariaLabel?: string }) => (
    <select aria-label={ariaLabel} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">No unit</option>
      {["u-a4005", "u-mk2716", "u-b2203", "u-c1513", "u-d1803"].map((u) => <option key={u} value={u}>{u}</option>)}
    </select>
  ),
}));
/* Finance's table, drawn plainly: each column's cell, and its footer total; a row's double-click as the table has it. */
vi.mock("../components/DataTable", () => ({
  DataTable: ({ rows, columns, caption, emptyLabel, onRowDoubleClick }: {
    rows: Array<{ lineId: string }> | null; caption?: string; emptyLabel?: string; onRowDoubleClick?: (r: unknown) => void;
    columns: Array<{ key: string; defaultHidden?: boolean; render: (r: unknown) => React.ReactNode; total?: (rs: unknown[]) => React.ReactNode }>;
  }) => (
    rows && rows.length === 0 ? <p>{emptyLabel}</p> : (
      <table aria-label={caption}>
        <tbody>
          {(rows ?? []).map((r) => (
            <tr key={r.lineId} onDoubleClick={onRowDoubleClick ? () => onRowDoubleClick(r) : undefined}>
              {columns.filter((c) => !c.defaultHidden).map((c) => <td key={c.key} data-col={c.key}>{c.render(r)}</td>)}
            </tr>
          ))}
          <tr data-row="total">{columns.filter((c) => !c.defaultHidden).map((c) => <td key={c.key}>{c.total?.(rows ?? [])}</td>)}</tr>
        </tbody>
      </table>
    )
  ),
}));

import { MaintenanceSpend, lineCount, ownerPays, ownerPaysInFull, statusLabel, type JobCharge, type SpendRow } from "./MaintenanceSpend";
import { checkCharges, markupPercent, senOf } from "./ChargeOwnerDialog";
import { humaniseStatusKey } from "../vendor/scm/lib/status-pill";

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
    expect(statusLabel("SOMETHING_NEW")).toBe(humaniseStatusKey("SOMETHING_NEW"));
    expect(statusLabel("SOMETHING_NEW")).not.toBe("SOMETHING_NEW");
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

describe("paid by finance, and Charge owner", () => {
  /* Finance's payments are on a tab of their own ("在这边做tab， 别做在claim 表下面"). */
  const openFinance = async () => {
    const tab = await screen.findByRole("tab", { name: /^Paid by finance/ });
    if (tab.getAttribute("aria-selected") !== "true") fireEvent.click(tab);
  };
  const financeRow = async (docNo: string) => { await openFinance(); return (await screen.findByText(docNo)).closest("tr")!; };
  /* A payment opens with a double-click on its row. */
  const openPayment = async (docNo: string, name = "Charge owner") => {
    fireEvent.doubleClick(await financeRow(docNo));
    return screen.findByRole("dialog", { name });
  };
  const figure = (dialog: HTMLElement, name: string) => within(within(dialog).getByRole("group", { name })).getByText(/^RM /).textContent;
  const placement = (dialog: HTMLElement, line: number, name: string) =>
    within(within(dialog).getByRole("radiogroup", { name: `On the owner's statement, line ${line}` })).getByRole("radio", { name });
  const lastPut = () => fetched.filter((f) => f.init?.method === "PUT").at(-1);

  it("reads RM as typed, and checks the charges", () => {
    expect(senOf("389.85")).toBe(38985);
    expect(senOf("1,234.5")).toBe(123450);
    expect(senOf("RM 20")).toBe(2000);
    expect(senOf("0.29")).toBe(29);
    expect(senOf("1.234")).toBeNull();
    expect(senOf("abc")).toBeNull();
    const ok = checkCharges([{ unitId: "u-1", amount: "400", placement: "o2" }, { unitId: "u-2", amount: "200.00", placement: "deduction" }]);
    expect(ok).toEqual({ charges: [{ unitId: "u-1", amountSen: 40000, placement: "o2" }, { unitId: "u-2", amountSen: 20000, placement: "deduction" }], totalSen: 60000, problem: null });
    /* More than the payment is a markup, allowed ("这个我要可以markup"). */
    expect(checkCharges([{ unitId: "u-1", amount: "240", placement: "deduction" }]))
      .toEqual({ charges: [{ unitId: "u-1", amountSen: 24000, placement: "deduction" }], totalSen: 24000, problem: null });
    expect(markupPercent(8000, 16000)).toBe("+50%");
    expect(markupPercent(6015, 38985)).toBe("+15.4%");
    expect(checkCharges([{ unitId: null, amount: "1", placement: "o2" }]).problem).toBe("Choose the unit for each line.");
    expect(checkCharges([{ unitId: "u-1", amount: "0", placement: "o2" }]).problem).toContain("more than RM 0.00");
    expect(checkCharges([{ unitId: "u-1", amount: "1", placement: "o2" }, { unitId: "u-1", amount: "2", placement: "o2" }]).problem).toContain("Each unit once");
    expect(checkCharges([{ unitId: "u-2", amount: "1", placement: "o2" }], new Map([["u-2", "B-22-03A"]])).problem).toContain("B-22-03A's owner already pays");
    expect(checkCharges([])).toEqual({ charges: [], totalSen: 0, problem: null });
  });

  it("is a tab of its own: Staff claims first, Paid by finance beside it", async () => {
    answer = SPEND;
    draw();
    const claims = await screen.findByRole("tab", { name: /^Staff claims/ });
    const paid = screen.getByRole("tab", { name: /^Paid by finance/ });
    expect(claims.getAttribute("aria-selected")).toBe("true");
    expect(paid.getAttribute("aria-selected")).toBe("false");
    await waitFor(() => expect(paid.textContent).toContain("Paid by finance · 4"));
    expect(claims.textContent).toContain(`Staff claims · ${SPEND.totals.lines}`);
    expect(screen.getByRole("table", { name: "Receipt lines" })).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Finance's payments" })).toBeNull();
    expect(screen.getByRole("group", { name: "Spent" })).toBeTruthy();
    fireEvent.click(paid);
    expect(await screen.findByRole("table", { name: "Finance's payments" })).toBeTruthy();
    expect(paid.getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("table", { name: "Receipt lines" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Spent" })).toBeNull();
    expect(screen.getByText(/What finance paid itself on 650-0120, one line per ledger line/)).toBeTruthy();
    fireEvent.click(claims);
    expect(await screen.findByRole("table", { name: "Receipt lines" })).toBeTruthy();
  });

  it("lists finance's payments, one tidy line each: where it stands with the owners, and what they pay", async () => {
    answer = SPEND;
    draw();
    const service = await financeRow("HPV-2611-082");
    expect(service.textContent).toContain("AutoCount · JE-2611-0191");
    expect(cell(service, "paidTo").textContent).toBe("LAW HUI SHAN");
    expect(cell(service, "status").textContent).toBe("Charged");
    expect(cell(service, "owner").textContent).toBe("389.85O2 · Nov 2026");
    expect(cell(service, "owner").querySelector("[title]")!.getAttribute("title")).toBe("SKYLINE KL A-40-05 · 389.85 · O2 · November 2026");
    /* No button on a row: the payment opens with a double-click. */
    expect(within(service).queryByRole("button")).toBeNull();
    const sinking = await financeRow("HPV-2611-083");
    expect(cell(sinking, "status").textContent).toBe("Not charged");
    expect(cell(sinking, "owner").textContent).toBe("—");
    const gas = await financeRow("TC-API-2611-111");
    expect(cell(gas, "status").textContent).toBe("On the request");
    expect(cell(gas, "owner").textContent).toBe("—120.00 on the request");
    const reversed = await financeRow("TC-API-2611-150");
    expect(cell(reversed, "status").textContent).toBe("Reversed");
    expect(within(reversed).queryByRole("button")).toBeNull();
    const table = screen.getByRole("table", { name: "Finance's payments" });
    /* The total leaves out the reversed payment; what owners are charged counts every charge still there. */
    expect(table.querySelector('[data-row="total"]')!.textContent).toContain("1,148.84");
    expect(table.querySelector('[data-row="total"]')!.textContent).toContain("509.85");
    const paid = screen.getByRole("group", { name: "Paid by finance" });
    expect(within(paid).getByText("1,148.84")).toBeTruthy();
    expect(paid.textContent).toContain("4 payments");
    const charged = screen.getByRole("group", { name: "Charged to owners" });
    expect(within(charged).getByText("509.85")).toBeTruthy();
    expect(charged.textContent).toContain("2 payments");
    /* Not charged: neither charged here nor paid back on its payment request, and not reversed. */
    const notCharged = screen.getByRole("group", { name: "Not charged" });
    expect(within(notCharged).getByText("638.99")).toBeTruthy();
    expect(notCharged.textContent).toContain("2 payments");
  });

  it("opens with a double-click, laid out as the payment, who pays, and what each bears", async () => {
    answer = SPEND;
    draw();
    const dialog = await openPayment("HPV-2611-083");
    expect(dialog.textContent).toContain("Charge owner · HPV-2611-083AutoCount · JE-2611-0191");
    const payment = within(dialog).getByRole("region", { name: "Payment" });
    expect(payment.textContent).toContain("SINKING FUND NOV26");
    expect(payment.textContent).toContain("Not charged");
    expect(payment.textContent).toContain("RM 38.99");
    expect(payment.textContent).toContain("2026-11-04");
    expect(payment.textContent).toContain("LAW HUI SHAN");
    expect(payment.textContent).toContain("SKYLINE KL A-40-05");
    /* The whole payment filled in on its unit, as O2, the amount picked so a figure typed replaces it; ready to save. */
    expect((within(dialog).getByLabelText("Unit 1") as HTMLSelectElement).value).toBe("u-a4005");
    const amount = within(dialog).getByLabelText("Owner pays (RM), line 1") as HTMLInputElement;
    expect(amount.value).toBe("38.99");
    expect(document.activeElement).toBe(amount);
    expect([amount.selectionStart, amount.selectionEnd]).toEqual([0, 5]);
    expect(placement(dialog, 1, "O2").getAttribute("aria-checked")).toBe("true");
    expect(placement(dialog, 1, "Add. ded.").getAttribute("aria-checked")).toBe("false");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    expect(figure(dialog, "Payment")).toBe("RM 38.99");
    expect(figure(dialog, "Owners pay")).toBe("RM 38.99");
    expect(figure(dialog, "Company bears")).toBe("RM 0.00");
    expect(dialog.textContent).toContain("statement for November 2026");
    /* What the owner reads: O2 with what was paid for, Add. ded. without ("O2可以list， deduction 不要detail"). */
    expect(dialog.textContent).toContain("the statement lists what was paid for");
    expect(dialog.textContent).toContain('the statement shows only "Additional Deduction"');
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("Save charges the whole payment on its unit, as O2, as it opens; there is no Owner pays all", async () => {
    answer = SPEND;
    fetched.length = 0;
    draw();
    const dialog = await openPayment("HPV-2611-083");
    /* What it opens with is the whole payment, so the button that put it in is gone (chew: "拿掉"). */
    expect(within(dialog).queryByRole("button", { name: /Owner pays all/ })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Add a unit" })).toBeTruthy();
    expect(figure(dialog, "Owners pay")).toBe("RM 38.99");
    expect(figure(dialog, "Company bears")).toBe("RM 0.00");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(lastPut()).toBeTruthy());
    expect(lastPut()!.url).toBe("/accounting/reports/maintenance-spend/finance-lines/gl-2/charges");
    expect(JSON.parse(String(lastPut()!.init!.body))).toEqual({ charges: [{ unitId: "u-a4005", amountSen: 3899, placement: "o2" }] });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Charge owner" })).toBeNull());
  });

  it("takes a markup: the owners pay more than the payment, and the dialog says how much more", async () => {
    answer = SPEND;
    fetched.length = 0;
    draw();
    const dialog = await openPayment("HPV-2611-083");
    const amount = within(dialog).getByLabelText("Owner pays (RM), line 1") as HTMLInputElement;
    fireEvent.change(amount, { target: { value: "58.49" } });
    fireEvent.click(placement(dialog, 1, "Add. ded."));
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(figure(dialog, "Payment")).toBe("RM 38.99");
    expect(figure(dialog, "Owners pay")).toBe("RM 58.49");
    expect(within(dialog).queryByRole("group", { name: "Company bears" })).toBeNull();
    expect(figure(dialog, "Markup")).toBe("RM 19.50");
    expect(within(dialog).getByRole("group", { name: "Markup" }).textContent).toContain("+50%");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(lastPut()).toBeTruthy());
    expect(JSON.parse(String(lastPut()!.init!.body))).toEqual({ charges: [{ unitId: "u-a4005", amountSen: 5849, placement: "deduction" }] });
  });

  it("splits one payment between units, each O2 or Add. ded.; more than the payment is a markup", async () => {
    answer = SPEND;
    fetched.length = 0;
    draw();
    const dialog = await openPayment("HPV-2611-028");
    const first = within(dialog).getByLabelText("Owner pays (RM), line 1") as HTMLInputElement;
    fireEvent.change(first, { target: { value: "400" } });
    fireEvent.blur(first);
    expect(first.value).toBe("400.00");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a unit" }));
    fireEvent.change(within(dialog).getByLabelText("Unit 2"), { target: { value: "u-c1513" } });
    fireEvent.change(within(dialog).getByLabelText("Owner pays (RM), line 2"), { target: { value: "300.00" } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(figure(dialog, "Owners pay")).toBe("RM 700.00");
    expect(figure(dialog, "Markup")).toBe("RM 100.00");
    expect(within(dialog).getByRole("group", { name: "Markup" }).textContent).toContain("+16.7%");
    expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(within(dialog).getByLabelText("Owner pays (RM), line 2"), { target: { value: "150.50" } });
    fireEvent.click(placement(dialog, 2, "Add. ded."));
    expect(placement(dialog, 2, "Add. ded.").getAttribute("aria-checked")).toBe("true");
    expect(placement(dialog, 1, "O2").getAttribute("aria-checked")).toBe("true");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(figure(dialog, "Owners pay")).toBe("RM 550.50");
    expect(figure(dialog, "Company bears")).toBe("RM 49.50");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(lastPut()).toBeTruthy());
    expect(JSON.parse(String(lastPut()!.init!.body))).toEqual({ charges: [
      { unitId: "u-mk2716", amountSen: 40000, placement: "o2" }, { unitId: "u-c1513", amountSen: 15050, placement: "deduction" },
    ] });
  });

  it("does not charge an owner who pays the request back, and shows the database's refusal", async () => {
    answer = SPEND;
    fetched.length = 0;
    draw();
    let dialog = await openPayment("TC-API-2611-111");
    expect(dialog.textContent).toContain("already has M VERTICA B-22-03A (RM 120.00) pay it back");
    expect(within(dialog).getByRole("region", { name: "Payment" }).textContent).toContain("On the request");
    /* Its unit's owner pays the request back, so the first line starts with no unit and no amount. */
    expect((within(dialog).getByLabelText("Unit 1") as HTMLSelectElement).value).toBe("");
    expect((within(dialog).getByLabelText("Owner pays (RM), line 1") as HTMLInputElement).value).toBe("");
    fireEvent.change(within(dialog).getByLabelText("Unit 1"), { target: { value: "u-b2203" } });
    fireEvent.change(within(dialog).getByLabelText("Owner pays (RM), line 1"), { target: { value: "10" } });
    expect(within(dialog).getByRole("alert").textContent).toContain("M VERTICA B-22-03A's owner already pays this back");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    refusal = "The O2 charge is on a closed owner statement or kept by a lock, so it stays. Change it on the owner's statement.";
    dialog = await openPayment("HPV-2611-082");
    expect((within(dialog).getByLabelText("Owner pays (RM), line 1") as HTMLInputElement).value).toBe("389.85");
    expect(figure(dialog, "Owners pay")).toBe("RM 389.85");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove line 1" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove the charges" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe(refusal));
    expect(JSON.parse(String(lastPut()!.init!.body))).toEqual({ charges: [] });
    refusal = null;
  });

  it("a reversed payment's charge is removed", async () => {
    answer = SPEND;
    fetched.length = 0;
    draw();
    const dialog = await openPayment("TC-API-2611-150");
    expect(dialog.textContent).toContain("Remove charges · TC-API-2611-150");
    expect(dialog.textContent).toContain("reversed in the ledger");
    const charges = within(dialog).getByRole("table", { name: "Owners charged" });
    expect(charges.textContent).toContain("M VERTICA D-18-03");
    expect(charges.textContent).toContain("120.00");
    expect(charges.textContent).toContain("Add. ded.");
    expect(charges.textContent).toContain("November 2026");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove the charges" }));
    await waitFor(() => expect(lastPut()).toBeTruthy());
    expect(lastPut()!.url).toBe("/accounting/reports/maintenance-spend/finance-lines/gl-5/charges");
    expect(JSON.parse(String(lastPut()!.init!.body))).toEqual({ charges: [] });
  });

  it("a viewer, or before the database update, opens the payment and its charges, with nothing to change", async () => {
    answer = { ...SPEND, mayChargeOwner: false };
    const { unmount } = draw();
    let dialog = await openPayment("HPV-2611-082", "Payment");
    const charges = within(dialog).getByRole("table", { name: "Owners charged" });
    expect(charges.textContent).toContain("SKYLINE KL A-40-05");
    expect(charges.textContent).toContain("389.85");
    expect(charges.textContent).toContain("O2");
    expect(charges.textContent).toContain("November 2026");
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Save" })).toBeNull();
    expect(dialog.textContent).toContain("Charging owners needs the right to write payment vouchers.");
    /* The cross in its head, and Close at its foot. */
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    unmount();
    answer = { ...SPEND, finance: { ...FINANCE, ready: false } };
    draw();
    dialog = await openPayment("HPV-2611-083", "Payment");
    expect(dialog.textContent).toContain("No owner is charged for this payment.");
    expect(dialog.textContent).toContain("cannot be charged here yet");
    expect(screen.getAllByText(/cannot be charged here yet/)).toHaveLength(2);
  });

  it("before November 2026, says where those were settled", async () => {
    answer = { ...SPEND, finance: { ...FINANCE, listed: false, rows: [], totals: { lines: 0, amountSen: 0, chargedSen: 0 } } };
    draw();
    await openFinance();
    expect(await screen.findByText(/Listed from November 2026/)).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Finance's payments" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Paid by finance" })).toBeNull();
    expect(screen.getByRole("tab", { name: /^Paid by finance/ }).textContent).toBe("Paid by finance");
  });
});

describe("a staff claim's line, opened with a double-click", () => {
  /* A line opens with a double-click on its row ("这个staffclaim 也要可以双击点开"). */
  const openLine = async (receiptNo: string) => {
    fireEvent.doubleClick(await rowOf(receiptNo));
    return screen.findByRole("dialog", { name: "Receipt line" });
  };
  const part = (dialog: HTMLElement, name: string) => within(dialog).getByRole("region", { name });
  const shown = () => screen.getByRole("dialog", { name: "Receipt line" });

  it("says what the owner pays and why, in whole sentences", () => {
    const [lock, basin, socket, paint] = SPEND.rows as SpendRow[];
    expect(ownerPaysInFull(lock!)).toBe(
      "The owner is charged RM 35.00 through the job, billed 2026-11-21. This receipt is part of the job's cost, so it is not charged on its own.");
    expect(ownerPaysInFull(basin!)).toBe(
      "Not yet: the repair is finished but the job is not Done yet, and the owner is charged through the job only once it is marked Done. "
      + "The job's quote is RM 45.00. Set Who pays and the amount in the job, then mark it Done.");
    expect(ownerPaysInFull(socket!, 2)).toBe("Not yet: choose the job first, and the owner is then charged through the job.");
    expect(ownerPaysInFull(socket!, 0)).toBe("Nothing: this line is on no job, and its claim has no owner recovery for it.");
    expect(ownerPaysInFull(paint!)).toBe("The owner pays RM 10.00 back on the claim, as finance set it in Petty cash, and it is charged.");
    expect(ownerPaysInFull({ ...paint!, recovery: { amountSen: 1000, charged: false } })).toBe(
      "The owner pays RM 10.00 back on the claim, as finance set it in Petty cash, charged once the claim is checked.");
    const onJob = (j: Partial<JobCharge>): SpendRow => ({
      ...basin!, jobCharge: { stage: "open", chargeTo: null, quoteSen: null, finalSen: null, ownerChargedSen: null, billingDate: null, ...j },
    });
    expect(ownerPaysInFull(onJob({ stage: "done", chargeTo: "the_conts" }))).toBe("Nothing: the job is Done, and the company pays.");
    expect(ownerPaysInFull(onJob({ stage: "done", chargeTo: "owner" }))).toBe("Nothing: the job was marked Done with no charge to the owner.");
    expect(ownerPaysInFull(onJob({ stage: "repaired", chargeTo: "warranty", quoteSen: 4500 }))).toBe(
      "Nothing so far: the job says the warranty pays, and the repair is finished but the job is not Done yet.");
    expect(ownerPaysInFull(onJob({}))).toBe(
      "Not yet: the job is still open, and the owner is charged through the job only once it is marked Done. Set Who pays and the amount in the job, then mark it Done.");
    expect(ownerPaysInFull(onJob({ ownerChargedSen: 8000 }))).toBe(
      "The owner is charged RM 80.00 through the job. This receipt is part of the job's cost, so it is not charged on its own.");
    /* Before the jobs carry their billing: the job says. */
    expect(ownerPaysInFull({ ...basin!, jobCharge: null })).toBe("What the owner pays is set in the job, in Maintenance.");
  });

  it("opens a line on a job: the line, its receipt, its job and stage, and why the owner pays nothing yet", async () => {
    answer = SPEND;
    draw();
    const dialog = await openLine("CLM-2611-075");
    expect(dialog.textContent).toContain("CLM-2611-075Staff claim");
    const line = part(dialog, "Line");
    expect(line.textContent).toContain("Receipt line");
    expect(line.textContent).toContain("Waiting for a check");
    expect(line.textContent).toContain("RM 5.50");
    expect(line.textContent).toContain("2026-11-28");
    expect(line.textContent).toContain("CONTINEW B-17-03A");
    expect(line.textContent).toContain("Kim");
    expect(line.textContent).toContain("No photo or file came with this receipt.");
    const job = part(dialog, "Job");
    expect(job.textContent).toContain("Master bathroom basin leaking");
    expect(within(job).getByText("Repair finished")).toBeTruthy();
    expect(within(job).queryByRole("button", { name: "Choose job" })).toBeNull();
    expect(part(dialog, "What the owner pays").textContent).toBe(
      "What the owner paysNot yet: the repair is finished but the job is not Done yet, and the owner is charged through the job only once it is marked Done. "
      + "The job's quote is RM 45.00. Set Who pays and the amount in the job, then mark it Done.");
    fireEvent.click(within(job).getByRole("button", { name: "Open the job in Maintenance" }));
    expect(opened.at(-1)).toBe("/operations/maintenance?id=job-basin");
    /* The cross in its head, and Close at its foot. */
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("a row's job, Choose job and photo keep their own double-click; the line shows its photos and what the job charged", async () => {
    answer = SPEND;
    draw();
    const lock = await rowOf("CLM-2611-003");
    fireEvent.doubleClick(within(lock).getByRole("button", { name: "Smartlock low battery" }));
    fireEvent.doubleClick(within(lock).getByRole("button", { name: /Photo/ }));
    fireEvent.doubleClick(within(await rowOf("CLM-2611-076")).getByRole("button", { name: "Choose job" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const dialog = await openLine("CLM-2611-003");
    const line = part(dialog, "Line");
    expect(line.textContent).toContain("Change smartlock battery");
    expect(line.textContent).toContain("99 SPEED MART SDN. BHD.");
    expect(line.textContent).toContain("Amin");
    expect(within(line).getByRole("button", { name: /Photo/ })).toBeTruthy();
    expect(within(part(dialog, "Job")).getByText("Done")).toBeTruthy();
    const owner = part(dialog, "What the owner pays");
    expect(owner.textContent).toContain("RM 35.00");
    expect(owner.textContent).toContain("through the job, billed 2026-11-21");
  });

  it("puts a line with no job on its job from the dialog, and shows the job there at once", async () => {
    answer = SPEND;
    picked = "job-socket";
    fetched.length = 0;
    draw();
    const dialog = await openLine("CLM-2611-076");
    const job = part(dialog, "Job");
    expect(job.textContent).toContain("No job named. Choose one of ASTRUM AMPANG A-31-05's jobs");
    expect(part(dialog, "What the owner pays").textContent).toContain("Not yet: choose the job first");
    /* Once chosen, the list has the line on its job. */
    answer = { ...SPEND, rows: SPEND.rows.map((r) => (r.lineId !== "l2" ? r : {
      ...r, jobId: "job-socket", jobTitle: "No power at the bedroom socket", canChooseJob: false,
      jobCharge: { stage: "open", chargeTo: null, quoteSen: null, finalSen: null, ownerChargedSen: null, billingDate: null },
    })) };
    fireEvent.click(within(job).getByRole("button", { name: "Choose job" }));
    await waitFor(() => expect(fetched.some((f) => f.init?.method === "POST")).toBe(true));
    const post = fetched.find((f) => f.init?.method === "POST")!;
    expect(post.url).toBe("/accounting/reports/maintenance-spend/lines/l2/job");
    expect(JSON.parse(String(post.init!.body))).toEqual({ jobId: "job-socket" });
    expect(asked.at(-1)!.title).toBe("Which job is CLM-2611-076's RM 11.20 for?");
    await waitFor(() => expect(part(shown(), "Job").textContent).toContain("No power at the bedroom socket"));
    expect(within(part(shown(), "Job")).getByText("Open")).toBeTruthy();
    expect(within(shown()).queryByRole("button", { name: "Choose job" })).toBeNull();
    expect(part(shown(), "What the owner pays").textContent).toContain("the job is still open");
    answer = SPEND;
  });

  it("shows a refused choice in the dialog", async () => {
    answer = SPEND;
    picked = "job-socket";
    draw();
    const dialog = await openLine("CLM-2611-076");
    const { authedFetch } = await import("../vendor/scm/lib/authed-fetch");
    const refused = "On CLM-2611-076, the owner already pays this unit's part back (Petty cash). Clear that first, so the owner is not charged twice.";
    vi.mocked(authedFetch).mockRejectedValueOnce(new Error(refused));
    fireEvent.click(within(part(dialog, "Job")).getByRole("button", { name: "Choose job" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe(refused));
    expect(within(part(dialog, "Job")).getByRole("button", { name: "Choose job" })).toBeTruthy();
  });

  it("a viewer is told why the job cannot be chosen, with no Choose job", async () => {
    answer = { ...SPEND, mayChooseJob: false };
    draw();
    const dialog = await openLine("CLM-2611-076");
    expect(within(dialog).queryByRole("button", { name: "Choose job" })).toBeNull();
    expect(part(dialog, "Job").textContent).toContain("No job named. Choosing its job needs the right to write payment vouchers.");
  });

  it("says why a line has no job: the owner pays it back on the claim, or the unit has no repair job", async () => {
    answer = SPEND;
    draw();
    let dialog = await openLine("CLM-2611-080");
    expect(part(dialog, "Line").textContent).toContain("Checked");
    expect(part(dialog, "Line").textContent).toContain("ACE HARDWARE");
    expect(part(dialog, "Job").textContent).toContain("No job named. The owner pays it back on the claim instead, so it is not put on a job.");
    const owner = part(dialog, "What the owner pays");
    expect(owner.textContent).toContain("RM 10.00");
    expect(owner.textContent).toContain("The owner pays RM 10.00 back on the claim, as finance set it in Petty cash, and it is charged.");
    /* Esc closes it. */
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await openLine("CLM-2611-077");
    expect(part(dialog, "Job").textContent).toContain("No repair job on this unit.");
    expect(within(dialog).queryByRole("button", { name: "Choose job" })).toBeNull();
    expect(part(dialog, "What the owner pays").textContent).toContain("Nothing: this line is on no job");
  });
});
