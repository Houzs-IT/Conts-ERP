// "Turn into contract" on a renovation job entered as an ordinary sales order (owner, 19 Dec 2026), through the real
// queries against a small stand-in for the server. Pinned: who sees the button and on which orders; AutoCount's accounts
// for the unit are chosen on opening, so a job AutoCount booked is never posted whole by a press; nothing is sent until
// the check of what is chosen is clean and confirmed; what did not go through is said, and can be finished later.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnPayment, TurnPreview, TurnResult } from "./turnOrderApi";

const DOC = "TC-SO-2611-900";
const { serve, confirmFn, auth } = vi.hoisted(() => ({
  serve: vi.fn<(path: string, body: Record<string, unknown> | null) => unknown>(),
  confirmFn: vi.fn<(opts: { title: string }) => Promise<boolean>>(),
  auth: { finance: true },
}));
vi.mock("../vendor/scm/lib/authed-fetch", async (orig) => ({
  ...(await orig<typeof import("../vendor/scm/lib/authed-fetch")>()),
  authedFetch: async (path: string, init?: RequestInit) => serve(path, typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null),
}));
vi.mock("../vendor/scm/lib/dialog-service", async (orig) => ({ ...(await orig<typeof import("../vendor/scm/lib/dialog-service")>()), serviceConfirm: confirmFn }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ can: (p: string) => auth.finance && p === "scm.payment_voucher.post" }) }));

import { postsSentence, TurnOrderButton } from "./TurnOrderIntoContract";

const pay = (over: Partial<TurnPayment> = {}): TurnPayment => ({
  id: "pay-1", paidOn: "2026-11-19", amountSen: 300_000, receiptNo: "OR-1", jeNo: null, partyCode: null, partyName: null, bankMatched: false, step: "book", ...over,
});
const base: TurnPreview = {
  soDocNo: DOC, version: 4, soDate: "2026-11-30", turned: false, customerName: "MR LIMA", building: "VISTA", unitNo: "B-2-2", projectName: "VISTA B-2-2", brand: "The Conts",
  control: "302-0000", advanceParent: "481-0000", contractSen: 2_100_000, areas: [{ heading: "KITCHEN", lines: 3 }, { heading: "Hall", lines: 1 }],
  instalments: [{ label: "Deposit", pctBp: 1_000 }, { label: "Balance", pctBp: 9_000 }], account: null,
  customer: { code: null, name: "MR LIMA (VISTA B-2-2)" }, advance: { code: null, name: "VISTA B-2-2" }, suggestions: { customers: [], advances: [] },
  recordedReceivedSen: null, autocount: null, posts: { how: "signed", amountSen: 2_100_000, date: "2026-11-30" }, payments: [], problems: [],
};
/** What the stand-in server knows; each test sets what it needs. */
let world: { project: { id: number } | null; preview: (body: Record<string, unknown>) => TurnPreview; turn: () => TurnResult };
const checks = (): Array<Record<string, unknown>> => serve.mock.calls.filter(([path, body]) => path.endsWith("/turn-into-contract") && body?.dryRun === true).map(([, body]) => body!);
const turns = (): Array<Record<string, unknown>> => serve.mock.calls.filter(([path, body]) => path.endsWith("/turn-into-contract") && body?.dryRun !== true).map(([, body]) => body!);

beforeEach(() => {
  auth.finance = true;
  confirmFn.mockReset().mockResolvedValue(true);
  world = { project: { id: 900 }, preview: () => base, turn: () => ({ ok: true, soDocNo: DOC, payments: { ok: true, payments: [] }, posting: { ok: true, status: "posted" } }) };
  serve.mockReset().mockImplementation((path, body) => {
    if (path === `/renovation-so-info/so/${DOC}`) return { project: world.project, info: {}, roomSections: [], itemRooms: {} };
    if (path === "/accounting/debtors") return { controls: [{ code: "302-0000", name: "The Conts", debtors: [{ code: "302-M900", name: "MR LIMA (VISTA B-2-2)", is_active: true }, { code: "302-X900", name: "Left", is_active: false }] }, { code: "301-0000", name: "Dream Crafter", debtors: [{ code: "301-D900", name: "Other brand", is_active: true }] }] };
    if (path === "/accounting/accounts") return { accounts: [{ account_code: "481-0000", account_name: "ADVANCES", parent_code: null, is_active: true }, { account_code: "481-V900", account_name: "VISTA B-2-2", parent_code: "481-0000", is_active: true }, { account_code: "480-D900", account_name: "ORCHARD", parent_code: "480-0000", is_active: true }] };
    if (path === `/renovation/sales-orders/${DOC}/turn-into-contract`) return body?.dryRun ? { ok: true, preview: world.preview(body) } : world.turn();
    throw new Error(`not served: ${path}`);
  });
});
afterEach(cleanup);

const show = (over: Partial<Parameters<typeof TurnOrderButton>[0]> = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TurnOrderButton docNo={DOC} soKind="STANDARD" status="CONFIRMED" turned={false} {...over} />
  </QueryClientProvider>,
);
const openDialog = async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Turn into contract" }));
  return screen.findByRole("dialog");
};
const goButton = (dialog: HTMLElement) => within(dialog).getByRole<HTMLButtonElement>("button", { name: "Turn into contract" });

describe("who is offered it", () => {
  it("finance, on a confirmed ordinary order of a renovation project", async () => {
    show();
    expect(await screen.findByRole("button", { name: "Turn into contract" })).toBeTruthy();
  });

  it("nobody else, and no other order", async () => {
    auth.finance = false;
    show();
    auth.finance = true;
    show({ status: "DRAFT" });
    show({ soKind: "RENOVATION", status: "RENO_CONFIRMED" });
    expect(serve).not.toHaveBeenCalled();
    world.project = null;
    show();
    await waitFor(() => { expect(serve).toHaveBeenCalled(); });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("again on a contract turned here, only while a payment is left", async () => {
    world.preview = () => ({ ...base, turned: true, posts: null, payments: [pay({ step: "kept" }), pay({ id: "p2", step: "waiting" })] });
    show({ soKind: "RENOVATION", status: "RENO_CONFIRMED", turned: true });
    await waitFor(() => { expect(checks()).toHaveLength(1); });
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    world.preview = () => ({ ...base, turned: true, posts: null, payments: [pay({ step: "move", partyCode: "302-L900", partyName: "MR LIM" })] });
    show({ soKind: "RENOVATION", status: "RENO_CONFIRMED", turned: true });
    fireEvent.click(await screen.findByRole("button", { name: "Finish payments" }));
    const dialog = await screen.findByRole("dialog", { name: `Payments of ${DOC}` });
    expect(within(dialog).getByText("Moves to this customer from 302-L900 MR LIM")).toBeTruthy();
    const finish = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Finish payments" });
    await waitFor(() => { expect(finish.disabled).toBe(false); });
    fireEvent.click(finish);
    await waitFor(() => { expect(turns()).toHaveLength(1); });
    expect(confirmFn).not.toHaveBeenCalled();
  });
});

describe("a job AutoCount never had", () => {
  it("opens new accounts, shows what posts and what happens to each payment, and turns it once confirmed", async () => {
    world.preview = () => ({ ...base, account: { code: "302-L900", name: "MR LIM (VISTA C-3-3)" },
      payments: [pay({ step: "move", partyCode: "302-L900", partyName: "MR LIM (VISTA C-3-3)", bankMatched: true }), pay({ id: "p2", amountSen: 50_000, paidOn: "2026-12-04", step: "waiting" })] });
    world.turn = () => ({ ok: true, soDocNo: DOC, posting: { ok: true, status: "posted" },
      payments: { ok: true, payments: [{ paymentId: "pay-1", amountSen: 300_000, status: "moved", jeNo: "JE-2" }, { paymentId: "p2", amountSen: 50_000, status: "waiting", jeNo: null }] } });
    const dialog = await openDialog();
    expect(await within(dialog).findByText("The whole contract posts: RM 21,000.00 on 30/11/2026.")).toBeTruthy();
    expect(within(dialog).getByText('Opens "MR LIMA (VISTA B-2-2)"')).toBeTruthy();
    expect(within(dialog).getByText("KITCHEN (3), Hall (1)")).toBeTruthy();
    expect(within(dialog).getByText("10% / 90%")).toBeTruthy();
    expect(within(dialog).getByText(/302-L900 MR LIM \(VISTA C-3-3\): it comes off this order/)).toBeTruthy();
    const rows = within(within(dialog).getByRole("table", { name: "Payments" })).getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getAllByRole("cell")[3]!.textContent)).toEqual([
      "Moves to this customer from 302-L900 MR LIM (VISTA C-3-3), its bank match with it", "Waits for finance to confirm, as now",
    ]);
    await waitFor(() => { expect(goButton(dialog).disabled).toBe(false); });
    fireEvent.click(goButton(dialog));
    await waitFor(() => { expect(turns()).toEqual([{ customerCode: null, advanceAccountCode: null, receivedSen: null, version: 4 }]); });
    const done = await within(dialog).findByRole("list", { name: "Payments done" });
    expect(within(done).getAllByRole("listitem").map((x) => x.textContent)).toEqual([
      "RM 3,000.00 (19/11/2026): moved to this customer (JE-2)", "RM 500.00 (04/12/2026): waits for finance to confirm",
    ]);
  });

  it("sends nothing when the confirm is answered no", async () => {
    confirmFn.mockResolvedValue(false);
    const dialog = await openDialog();
    await waitFor(() => { expect(goButton(dialog).disabled).toBe(false); });
    fireEvent.click(goButton(dialog));
    await waitFor(() => { expect(confirmFn).toHaveBeenCalled(); });
    expect(turns()).toEqual([]);
  });
});

describe("a job AutoCount booked", () => {
  const suggestions = { customers: [{ code: "302-M900", name: "MR LIMA (VISTA B-2-2)" }], advances: [{ code: "481-V900", name: "VISTA B-2-2" }] };
  const booked = (body: Record<string, unknown>): TurnPreview => (body.customerCode === "302-M900" && body.advanceAccountCode === "481-V900"
    ? { ...base, suggestions, recordedReceivedSen: 200_000, customer: { code: "302-M900", name: "MR LIMA (VISTA B-2-2)" }, advance: { code: "481-V900", name: "VISTA B-2-2" },
      autocount: { receivedSen: 200_000, owedSen: 1_800_000, bookedSen: 2_000_000, advanceSen: 1_800_000, incomeSen: 200_000 }, posts: { how: "difference", amountSen: 100_000, date: "2026-11-30" } }
    : { ...base, suggestions, recordedReceivedSen: 200_000, problems: ["AutoCount collected RM 2,000.00 on this job: choose the customer account it is under."] });

  it("its two accounts are chosen on opening, and only the difference posts", async () => {
    world.preview = booked;
    const dialog = await openDialog();
    expect(await within(dialog).findByText("AutoCount booked RM 20,000.00. Only the difference posts: RM 1,000.00 on 30/11/2026.")).toBeTruthy();
    expect(checks().at(-1)).toEqual({ customerCode: "302-M900", advanceAccountCode: "481-V900", receivedSen: null, dryRun: true });
    expect(within(dialog).getByRole<HTMLInputElement>("combobox", { name: "Customer account" }).value).toBe("302-M900 · MR LIMA (VISTA B-2-2)");
    expect(within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Collected in AutoCount (RM)" }).value).toBe("2000");
    expect(within(dialog).queryByText(/carries this unit/)).toBeNull();
    await waitFor(() => { expect(goButton(dialog).disabled).toBe(false); });
  });

  it("left on a new account it is pointed out, and a problem holds the button", async () => {
    world.preview = booked;
    const dialog = await openDialog();
    await within(dialog).findByText(/Only the difference posts/);
    const customer = within(dialog).getByRole("combobox", { name: "Customer account" });
    fireEvent.focus(customer);
    const list = await screen.findByRole("listbox");
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["New account", "302-M900 · MR LIMA (VISTA B-2-2)"]);
    fireEvent.mouseDown(within(list).getByText("New account"));
    expect(await within(dialog).findByText(/choose the customer account it is under/)).toBeTruthy();
    expect(goButton(dialog).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Use 302-M900" }));
    expect(await within(dialog).findByText(/Only the difference posts/)).toBeTruthy();
  });

  it("opened again, the accounts are chosen from a new check, not from the answer kept from before", async () => {
    const dialog = await openDialog();
    await waitFor(() => { expect(goButton(dialog).disabled).toBe(false); });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    /* Finance opened the two accounts in between. */
    world.preview = booked;
    fireEvent.click(screen.getByRole("button", { name: "Turn into contract" }));
    const again = await screen.findByRole("dialog");
    expect(goButton(again).disabled).toBe(true);
    expect(await within(again).findByText(/Only the difference posts/)).toBeTruthy();
    expect(checks().at(-1)).toMatchObject({ customerCode: "302-M900", advanceAccountCode: "481-V900" });
  });

  it("what stops it is said above the figures", async () => {
    world.preview = () => ({ ...base, problems: ["Set the payment terms on the order first."] });
    const dialog = await openDialog();
    const problems = await within(dialog).findByRole("list", { name: "Problems" });
    const figures = within(dialog).getByText("Payment schedule");
    expect(problems.compareDocumentPosition(figures) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(goButton(dialog).disabled).toBe(true);
  });

  it("what AutoCount collected, typed in, is checked again before anything can be pressed", async () => {
    const ahead = "Customer 302-M900 had paid RM 1,800.00 ahead at go-live: fill in what AutoCount collected on this job.";
    world.preview = (body) => ({ ...base, suggestions, customer: { code: "302-M900", name: "MR LIMA (VISTA B-2-2)" }, problems: body.receivedSen === 3_330_000 ? [] : [ahead] });
    const dialog = await openDialog();
    expect(await within(dialog).findByText(ahead)).toBeTruthy();
    const collected = within(dialog).getByRole("textbox", { name: "Collected in AutoCount (RM)" });
    fireEvent.change(collected, { target: { value: "33,300.00" } });
    fireEvent.blur(collected);
    await waitFor(() => { expect(goButton(dialog).disabled).toBe(false); });
    expect(checks().at(-1)).toMatchObject({ receivedSen: 3_330_000 });
    expect(within(dialog).queryByText(ahead)).toBeNull();
  });
});

describe("what did not go through", () => {
  it("a refusal is shown, and the order is checked again", async () => {
    world.turn = () => { throw Object.assign(new Error("409"), { body: JSON.stringify({ error: "stale_version", message: "Someone else saved this order first. Check again to see their changes." }) }); };
    const dialog = await openDialog();
    await waitFor(() => { expect(goButton(dialog).disabled).toBe(false); });
    const before = checks().length;
    fireEvent.click(goButton(dialog));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("Someone else saved this order first");
    await waitFor(() => { expect(checks().length).toBeGreaterThan(before); });
  });

  it("a payment or the contract that could not be booked is said, and the payment can be finished", async () => {
    world.turn = () => {
      world.preview = () => ({ ...base, turned: true, posts: null, payments: [pay({ step: "book" })] });
      return { ok: true, soDocNo: DOC, payments: { ok: true, payments: [{ paymentId: "pay-1", amountSen: 300_000, status: "failed", jeNo: null, reason: "the bank is closed" }] }, posting: { ok: false, status: "refused", reason: "no account" } };
    };
    const dialog = await openDialog();
    await waitFor(() => { expect(goButton(dialog).disabled).toBe(false); });
    fireEvent.click(goButton(dialog));
    expect(await within(dialog).findByText(/not done: the bank is closed/)).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toContain("not posted: no account");
    await waitFor(() => { expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Finish payments" }).disabled).toBe(false); });
  });
});

it("says in one sentence what posts for the contract", () => {
  const autocount = { receivedSen: 0, owedSen: 0, bookedSen: 2_100_000, advanceSen: 0, incomeSen: 0 };
  expect(postsSentence({ autocount: null, posts: { how: "difference", amountSen: 1_200_000, date: "2026-11-17" } })).toBe("The whole contract posts: RM 12,000.00 on 17/11/2026, the first day after go-live. The order is older than that.");
  expect(postsSentence({ autocount, posts: { how: "nothing", amountSen: 0, date: "2026-11-30" } })).toBe("AutoCount booked all of it. Nothing more posts.");
  expect(postsSentence({ autocount: null, posts: null })).toBe("");
});
