// "Upload payroll" on Journal entries (UploadPayroll.tsx): the files chosen fill the manual journal; the person saves it.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DREAM_CRAFTER, excelFile, payrollGrid, payrollRow, THE_CONTS } from "./payroll.fixture";

const { asked, create } = vi.hoisted(() => ({ asked: vi.fn(), create: vi.fn() }));
vi.mock("../vendor/scm/lib/authed-fetch", async (orig) => ({ ...(await orig<Record<string, unknown>>()), authedFetch: asked }));
vi.mock("./Pickers", () => ({ ProjectPicker: () => null, UnitPicker: () => null }));
vi.mock("../vendor/scm/lib/accounting-queries", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useCreateJournalEntry: () => ({ mutate: create, isPending: false }),
}));

import { JournalTab } from "../pages/scm/JournalEntries";
import { ConfirmProvider } from "../vendor/scm/components/ConfirmDialog";

const ACCOUNTS = ["606-0010", "606-0020", "670-0030", "901-S001", "904-S001", "905-S001", "906-S001", "911-S001", "913-S001", "914-S001", "360-0020", "410-0010", "410-0020", "410-0030", "410-0040", "410-0080", "410-0090"];
const TEAMS = [
  { id: "cleaning", department: "rental", name: "Cleaning", fixedKey: null }, { id: "inhouse", department: "supply", name: "In-house Reno", fixedKey: "theconts" },
  { id: "dc", department: "supply", name: "Renovation (Dream Crafter)", fixedKey: "dreamcrafter" }, { id: "company", department: "shared", name: "Company", fixedKey: "company" },
].map((t) => ({ ...t, staffDepartmentId: null, active: true, sort: 1, renoReview: false }));
/* What the books have of the month: net pay on 410-0010, posted and in a draft, and Dream Crafter's pay. */
let posted: Array<{ jeNo: string; date: string; debitSen?: number; creditSen: number }> = [];
let itsPosted: typeof posted = [];
let drafts: unknown[] = [];
const SAVED = {
  id: "je-9", je_no: "JE-9", entry_date: "2026-11-30", source_type: "MANUAL", source_doc_no: null, narration: "Salaries", total_debit_sen: 100, total_credit_sen: 100,
  posted: false, posted_at: null, reversed: false, created_at: "",
};

beforeEach(() => {
  posted = [];
  itsPosted = [];
  drafts = [];
  create.mockReset();
  asked.mockImplementation(async (path: string) => {
    if (path.startsWith("/accounting/accounts")) return { accounts: ACCOUNTS.map((c) => ({ account_code: c, account_name: `ACCOUNT ${c}`, account_type: "EXPENSE", parent_code: null, is_active: true, acc_money: false })) };
    if (path.startsWith("/accounting/sub-departments")) return { subDepartments: TEAMS };
    if (path.startsWith("/accounting/gl/ledger")) return { blocks: [{ code: "410-0010", lines: posted }, { code: "606-0020", lines: itsPosted }] };
    if (path === "/accounting/journal-entries/je-9") return { journalEntry: SAVED, lines: [] };
    return { journalEntries: path.includes("posted=false") ? drafts : [], total: 0 };
  });
});
afterEach(cleanup);

const conts = () => excelFile("conts.xlsx", payrollGrid(THE_CONTS, [
  ["October 2026", [payrollRow("CLEANING - CLEANING WORKERS", 500, { bare: true, hrdf: 0 })]],
  ["November 2026", [payrollRow("SALES - SALES", 1_000), payrollRow("CLEANING - CLEANING WORKERS", 2_000, { bare: true, hrdf: 0 })]],
]));
const crafter = () => excelFile("dc.xlsx", payrollGrid(DREAM_CRAFTER, [["November 2026", [payrollRow("SALES DEPARTMENT", 3_000, { hrdf: 0 })]]]));
const page = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ConfirmProvider><JournalTab /></ConfirmProvider></MemoryRouter></QueryClientProvider>,
);
const upload = (...files: File[]) => fireEvent.change(screen.getByLabelText("Payroll files"), { target: { files } });
const note = (n: number) => (screen.getByLabelText(`Line ${n} note`) as HTMLInputElement).value;

test("both companies' files fill the newest month's journal, and Save draft sends it", async () => {
  page();
  upload(crafter(), conts());
  await screen.findByText(/from the payroll file — check the figures before saving/);
  expect((screen.getByLabelText("Payroll month") as HTMLSelectElement).value).toBe("2026-11");
  expect(screen.getByText("The Conts: NettWgs 2,873.00, TTL CTC 3,162.00")).toBeTruthy();
  expect(screen.getByDisplayValue("Salaries, November 2026: The Conts, Dream Crafter")).toBeTruthy();
  expect(note(1)).toBe("Gross pay: SALES");
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByText("Save draft"));
  const body = create.mock.calls[0]![0] as { entryDate: string; lines: Array<Record<string, unknown>> };
  expect(body.entryDate).toBe("2026-11-30");
  expect(body.lines[0]).toEqual({ accountCode: "913-S001", debitSen: 100_000, creditSen: 0, notes: "Gross pay: SALES", department: "supply", subDepartmentId: "inhouse" });
  expect(body.lines).toContainEqual({ accountCode: "670-0030", debitSen: 200_000, creditSen: 0, notes: "Gross pay: CLEANING WORKERS", department: "rental", subDepartmentId: "cleaning" });
  expect(body.lines).toContainEqual({ accountCode: "914-S001", debitSen: 300_000, creditSen: 0, notes: "Gross pay: SALES", department: "supply", subDepartmentId: "dc" });
  expect(body.lines).toContainEqual({ accountCode: "360-0020", debitSen: 0, creditSen: 345_600, notes: "Owed to Dream Crafter, which pays its own staff", department: "supply", subDepartmentId: "dc" });
});

test("the draft just saved opens with Post on it, though it is not in the list, which shows this month", async () => {
  create.mockImplementation((_: unknown, then: { onSuccess: (r: unknown) => void }) => then.onSuccess({ journalEntry: SAVED, lineCount: 0 }));
  page();
  upload(conts());
  fireEvent.click(await screen.findByText("Save draft"));
  expect(await screen.findByText("JE-9")).toBeTruthy();
  expect(screen.getByText("Post")).toBeTruthy();
  expect(screen.queryByText("Salary journal")).toBeNull();
  expect(screen.queryByText("Save draft")).toBeNull();
});

test("another month of the file; a month whose net pay is recorded already is said, a draft too", async () => {
  posted = [{ jeNo: "JE-1", date: "2026-10-31", creditSen: 30_000 }, { jeNo: "JE-1", date: "2026-10-31", creditSen: 20_000 }, { jeNo: "PV-1", date: "2026-10-05", creditSen: 0 }];
  drafts = [{ je_no: "JE-2", entry_date: "2026-10-31", lines: [{ account_code: "410-0010", credit_sen: 100 }, { account_code: "410-0020", credit_sen: 900 }] }];
  page();
  upload(conts());
  fireEvent.change(await screen.findByLabelText("Payroll month"), { target: { value: "2026-10" } });
  expect(screen.getByDisplayValue("Salaries, October 2026: The Conts")).toBeTruthy();
  expect(note(1)).toBe("Gross pay: CLEANING WORKERS");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Net pay of October 2026 is recorded already: JE-1 on 31/10/2026, RM 500.00, posted."));
  expect(screen.getAllByRole("listitem").map((x) => x.textContent)).toHaveLength(2);
  expect(screen.getByRole("alert").textContent).toContain("JE-2 on 31/10/2026, RM 1.00, draft.");
});

test("each company's pay is looked for by itself, and only where its file is here", async () => {
  posted = [{ jeNo: "JE-1", date: "2026-11-30", debitSen: 0, creditSen: 50_000 }];
  itsPosted = [{ jeNo: "JE-3", date: "2026-11-30", debitSen: 40_000, creditSen: 0 }];
  drafts = [{ je_no: "JE-4", entry_date: "2026-11-30", lines: [{ account_code: "914-S001", debit_sen: 700, credit_sen: 0 }, { account_code: "360-0020", debit_sen: 0, credit_sen: 700 }] }];
  page();
  upload(crafter());
  const said = await screen.findByRole("alert");
  expect(said.textContent).toContain("Dream Crafter's pay of November 2026 is recorded already: JE-3 on 30/11/2026, RM 400.00, posted.");
  expect(said.textContent).toContain("JE-4 on 30/11/2026, RM 7.00, draft.");
  expect(said.textContent).not.toContain("JE-1");
  upload(conts());
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Net pay of November 2026 is recorded already: JE-1 on 30/11/2026, RM 500.00, posted."));
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});

test("a file it cannot use says why and opens no form; the blank form and the payroll do not stand together", async () => {
  page();
  fireEvent.click(screen.getByText("New manual journal"));
  expect(screen.getByText("Close journal form")).toBeTruthy();
  upload(excelFile("claims.xlsx", [["Claims"]]));
  expect((await screen.findByRole("alert")).textContent).toContain("claims.xlsx has no payroll table");
  expect(screen.queryByText("Save draft")).toBeNull();
  fireEvent.click(screen.getByText("New manual journal"));
  expect(screen.queryByText("Salary journal")).toBeNull();
  expect(screen.getByText("Save draft")).toBeTruthy();
});
