/* Is this in the books already? (chew, 21 Dec 2026) Pinned:
     · a new bill or voucher that looks like a paper already in is asked about, with what the two share, what to do with
       the paper already in and a link that opens it in a new tab; "Go back and check" does not save;
     · a voucher made from requests asks about the requests, one typed by hand about what it says;
     · a scanned bill goes as its size and SHA-256, never as the file;
     · nothing found, or a check that cannot be made, saves without a word. */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ConfirmDialog } from "../vendor/scm/components/ConfirmDialog";
import type { ConfirmOpts } from "../vendor/scm/lib/dialog-service";

const fetched = vi.fn(async (_path: string, _init?: RequestInit): Promise<unknown> => ({ matches: [] }));
vi.mock("../vendor/scm/lib/authed-fetch", () => ({ authedFetch: (path: string, init?: RequestInit) => fetched(path, init) }));
const answers = vi.fn();
/* The real dialog, drawn as the page would. */
vi.mock("../vendor/scm/lib/dialog-service", () => ({
  serviceConfirm: (o: ConfirmOpts) => new Promise<boolean>((resolve) => {
    answers(o.title);
    render(<ConfirmDialog {...o} onConfirm={() => resolve(true)} onCancel={() => resolve(false)} />);
  }),
}));

import { billIsNew, itemsOf, paymentIsNew, placesOf, type BookedMatch } from "./alreadyBooked";

const match = (over: Partial<BookedMatch> = {}): BookedMatch => ({
  source: "AP invoice", id: "a-1", docNo: "API-2612-004", date: "2026-12-02", amountSen: 97_000, party: "KAYU MAJU SDN BHD", status: "POSTED", billNo: "SO-0912",
  same: ["company", "project or unit"], todo: "Booked on the quotation. If this is its formal invoice, open it and press Replace with formal invoice.", ...over,
});
const sent = () => JSON.parse(String(fetched.mock.calls.at(-1)![1]!.body)) as Record<string, unknown>;
const found = (...matches: BookedMatch[]) => fetched.mockResolvedValueOnce({ matches });
beforeEach(() => { fetched.mockClear(); answers.mockClear(); document.body.innerHTML = ""; });

describe("a new AP invoice", () => {
  test("like one already in: what they share, what to do with it, and a link to it; the person decides", async () => {
    found(match());
    const saved = billIsNew({ amountSen: 100_000, supplierId: "s-1", invoiceNumber: "IV-40", projects: [7] });
    expect(await screen.findByText("Is this bill in the books already?")).toBeTruthy();
    expect(fetched.mock.calls[0]![0]).toBe("/ap-invoices/already-booked");
    expect(sent()).toEqual({ amountSen: 100_000, supplierId: "s-1", invoiceNumber: "IV-40", projects: [7] });
    const link = screen.getByRole("link", { name: "AP invoice API-2612-004" });
    expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual(["/scm/ap-invoices?open=a-1", "_blank"]);
    const said = screen.getByTestId("already-booked").textContent!;
    for (const x of ["02/12/2026", "RM 970.00", "POSTED", "KAYU MAJU SDN BHD", "SO-0912", "company, project or unit", "Replace with formal invoice"]) expect(said).toContain(x);
    fireEvent.click(screen.getByText("Go back and check"));
    expect(await saved).toBe(false);
  });

  test("one only AutoCount has is named without a link; Not the same saves", async () => {
    found(match({ source: "AutoCount purchase invoice", id: null, docNo: "PI-000301", todo: null }));
    const saved = billIsNew({ amountSen: 100_000 });
    expect(await screen.findByText("AutoCount purchase invoice PI-000301")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByText("Not the same, save it"));
    expect(await saved).toBe(true);
  });

  test("nothing like it, or no answer: saved without a question", async () => {
    expect(await billIsNew({ amountSen: 1 })).toBe(true);
    fetched.mockRejectedValueOnce(new Error("offline"));
    expect(await billIsNew({ amountSen: 1 })).toBe(true);
    expect(answers).not.toHaveBeenCalled();
  });
});

describe("the scanned bill to be attached", () => {
  const file = (content: string, name = "bill.pdf") => ({ name, mime: "application/pdf", dataBase64: btoa(content) });
  test("goes as its size and SHA-256, the same under any name; one that cannot be read is left out", async () => {
    await billIsNew({ amountSen: 100, files: [file("one"), file("one", "copy.pdf"), { ...file("x"), dataBase64: "%%%" }, file("two")] });
    const files = sent().files as Array<{ size: number; sha256: string }>;
    expect(files.map((f) => f.size)).toEqual([3, 3, 3]);
    expect(files[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(files[1]).toEqual(files[0]);
    expect(files[2]!.sha256).not.toBe(files[0]!.sha256);
    expect(JSON.stringify(sent())).not.toContain(btoa("one"));
  });

  test("found on another paper: said so", async () => {
    found(match({ same: ["photo or file", "amount"] }));
    void billIsNew({ amountSen: 100, files: [file("one")] });
    expect((await screen.findByTestId("already-booked")).textContent).toContain("Same: photo or file, amount");
  });
});

describe("a new payment voucher", () => {
  test("typed by hand: asked about as typed", async () => {
    await paymentIsNew({ amountSen: 20_000, name: "FAST NET", date: "2026-12-10" }, []);
    expect(sent()).toEqual({ amountSen: 20_000, name: "FAST NET", date: "2026-12-10", voucher: true });
  });

  test("made from requests and claims: those are asked about, each once, and named beside what they look like", async () => {
    found(match({ source: "Payment voucher", id: "v-1", docNo: "HPV-2611-290", paper: "PRQ-2611-056", todo: null }));
    const saved = paymentIsNew({ amountSen: 20_000 }, [{ paymentRequestId: "q-1", staffReceiptId: null }, { paymentRequestId: "q-1", staffReceiptId: null }, { paymentRequestId: null, staffReceiptId: "r-1" }]);
    expect(await screen.findByText("Has this been paid already?")).toBeTruthy();
    expect(sent()).toEqual({ requestIds: ["q-1"], receiptIds: ["r-1"] });
    expect(screen.getByText("PRQ-2611-056 looks like")).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toBe("/scm/payment-vouchers/v-1");
    fireEvent.click(screen.getByText("Save it anyway"));
    expect(await saved).toBe(true);
  });
});

test("what the lines are for, and their words", () => {
  const lines = [{ projectId: 7, unitId: null, description: " Wardrobe ", amountSen: 60 }, { projectId: 7, unitId: "u-1", amountSen: 30 }, { projectId: null, description: "", amountSen: 10 }];
  expect(placesOf(lines)).toEqual({ projects: [7], units: ["u-1"], lineSens: [60, 30, 10] });
  expect(placesOf(lines.slice(0, 1)).lineSens).toEqual([]);
  expect(itemsOf(lines)).toBe("Wardrobe");
  expect(itemsOf([])).toBeUndefined();
});
