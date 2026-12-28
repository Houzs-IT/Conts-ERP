/* The Check column of the Formal invoices tab (finance, 28 Dec 2026; FormalInvoiceCheck.tsx). */
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mutate = vi.fn(async (_: unknown) => ({}));
const fetched = vi.fn();
const go = vi.fn();
vi.mock("./claimsQueries", () => ({ requestsPath: "/r", pettyPath: "/p", useFinanceAction: () => ({ mutateAsync: mutate, isPending: false }) }));
vi.mock("../vendor/scm/lib/authed-fetch", () => ({ authedFetch: (...a: unknown[]) => fetched(...a) as unknown }));
vi.mock("../vendor/scm/components/PromptDialog", () => ({ usePrompt: () => async () => "Wrong month" }));
vi.mock("react-router-dom", () => ({ useNavigate: () => go }));
import { FormalCheckButtons, FormalReadCell, useFormalReads } from "./FormalInvoiceCheck";
import type { FormalRead, PaymentRequest } from "./claimsQueries";

const sent = { state: "RECEIVED" as const, note: null, at: "2026-12-28T01:00:00Z", by: "Fong", auto: false };
const good: FormalRead = { number: "INV-9", date: "2026-12-11", totalSen: 21_600, problem: null };
const bad: FormalRead = { ...good, problem: "Total is RM 1,390.00, not RM 1,309.00" };
const quotation = { id: "B1", invoiceNumber: "TC-API-1" };
const row = { kind: "request" as const, id: "Q1", no: "PRQ-1", formalInvoice: sent };
beforeEach(() => { mutate.mockClear(); fetched.mockReset(); go.mockClear(); });
afterEach(cleanup);

test("Check sends the number and date on screen", async () => {
  render(<FormalCheckButtons {...row} quotation={quotation} read={good} />);
  fireEvent.click(screen.getByText("Check"));
  await waitFor(() => expect(mutate).toHaveBeenCalledWith({ path: "/r/Q1/formal-invoice/replace", body: { invoiceNumber: "INV-9", invoiceDate: "2026-12-11" } }));
});
test("a difference opens the AP invoice instead, and says why", () => {
  render(<><FormalReadCell read={bad} /><FormalCheckButtons {...row} quotation={quotation} read={bad} /></>);
  expect(screen.queryByText("Check")).toBeNull();
  expect(screen.getByText(/Total is RM 1,390/)).toBeTruthy();
  fireEvent.click(screen.getByText("Open and fix"));
  expect(go).toHaveBeenCalledWith("/scm/ap-invoices?open=B1&edit=1");
});
test("no Check while the invoice is being read", () => {
  render(<FormalCheckButtons {...row} quotation={quotation} read="reading" />);
  expect(screen.getByText("Check").closest("button")!.disabled).toBe(true);
});
test("with no quotation behind it, Check accepts it; Ask again says what is wrong; nothing while still owed", async () => {
  const { rerender } = render(<FormalCheckButtons {...row} kind="receipt" quotation={null} read={undefined} />);
  fireEvent.click(screen.getByText("Check"));
  await waitFor(() => expect(mutate).toHaveBeenCalledWith({ path: "/p/receipts/Q1/formal-invoice", body: { action: "checked" } }));
  fireEvent.click(screen.getByText("Ask again"));
  await waitFor(() => expect(mutate).toHaveBeenCalledWith({ path: "/p/receipts/Q1/formal-invoice", body: { action: "owed", note: "Wrong month" } }));
  rerender(<FormalCheckButtons {...row} formalInvoice={{ ...sent, state: "OWED" }} quotation={quotation} read={undefined} />);
  expect(screen.queryByRole("button")).toBeNull();
});
test("only the sent quotations not read yet are read, each once, and never without the right to check", async () => {
  const q = (id: string, more: object = {}) => ({ id, formalInvoice: sent, apInvoice: { ...quotation, provisional: true }, formalRead: null, ...more }) as unknown as PaymentRequest;
  const list = [q("a"), q("b"), q("c"), q("kept", { formalRead: good }), q("plain", { apInvoice: null }), q("owed", { formalInvoice: { ...sent, state: "OWED" } })];
  fetched.mockImplementation(async (p: string) => { if (p.includes("/b/")) throw new Error("no"); return { read: good }; });
  const Probe = ({ edit, rows }: { edit: boolean; rows: PaymentRequest[] }) => <pre>{JSON.stringify(useFormalReads(rows, edit))}</pre>;
  const { rerender, container } = render(<Probe edit={false} rows={list} />);
  expect(fetched).not.toHaveBeenCalled();
  rerender(<Probe edit rows={list} />);
  await waitFor(() => expect(JSON.parse(container.textContent!)).toEqual({ a: good, b: "failed", c: good, kept: good }));
  rerender(<Probe edit rows={[...list]} />);
  expect(fetched.mock.calls.map((c) => c[0])).toEqual(["/r/a/formal-invoice/read", "/r/b/formal-invoice/read", "/r/c/formal-invoice/read"]);
});
