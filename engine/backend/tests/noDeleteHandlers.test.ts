/* Second review of #1768 (15 Dec 2026): handler-level guards behind "nothing is deleted through the AI connector".
 * Pure functions only; no database, no real data. */
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { stripFreeItem } from "../src/scm/routes/mfg-sales-orders";
import { buildLines } from "../src/scm/routes/ap-invoices";
import { diffFreeGiftLines } from "../src/scm/shared/free-gift";

const src = (f: string) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

describe("SO lines: a client-sent variants.freeGift is never kept", () => {
  test("stripFreeItem drops freeGift as well as freeItem", () => {
    expect(stripFreeItem({ freeGift: { giftProductId: "ZZ" }, freeItem: { campaignId: "ZZ" }, seatHeight: 1 })).toEqual({ seatHeight: 1 });
    expect(stripFreeItem({ seatHeight: 1 })).toEqual({ seatHeight: 1 });
  });
  test("the line PATCH grafts the stored freeGift back (an ordinary line cannot be made a gift line)", () => {
    const so = src("scm/routes/mfg-sales-orders.ts");
    expect(so).toContain("const prevFreeGift = (prev.variants as Record<string, unknown> | null | undefined)?.freeGift;");
    expect(so).toContain("...(prevFreeGift !== undefined ? { freeGift: prevFreeGift } : {}),");
  });
});

describe("free-gift reconcile: a quantity change keeps the line's id", () => {
  const d = (qty: number) => [{ key: "k", triggerKey: "t", giftProductId: "ZZ-G", qty, campaignName: null }];
  test("one line, new quantity -> updated in place, nothing deleted", () => {
    expect(diffFreeGiftLines(d(3), [{ id: "ZZ-L1", giftProductId: "ZZ-G", campaignName: null, qty: 2 }]))
      .toEqual({ toInsert: [], toDeleteIds: [], toUpdate: [{ id: "ZZ-L1", qty: 3 }] });
  });
  test("a gift no longer granted is still removed; two lines in one bucket are redrawn as before", () => {
    expect(diffFreeGiftLines([], [{ id: "ZZ-L1", giftProductId: "ZZ-G", campaignName: null, qty: 2 }]).toDeleteIds).toEqual(["ZZ-L1"]);
    const two = diffFreeGiftLines(d(5), [{ id: "ZZ-L1", giftProductId: "ZZ-G", campaignName: null, qty: 2 }, { id: "ZZ-L2", giftProductId: "ZZ-G", campaignName: null, qty: 1 }]);
    expect(two.toDeleteIds).toEqual(["ZZ-L1", "ZZ-L2"]);
    expect(two.toUpdate).toEqual([]);
  });
});

describe("AP invoice lines: a line sent back as read keeps its request link", () => {
  test("source_request_line_id is read as well as sourceRequestLineId", () => {
    const id = "0f6c2d1e-1111-4222-8333-944455556666";
    const r = buildLines([{ debitAccountCode: "ZZ-6000", amountSen: 100, source_request_line_id: id }]);
    expect("lines" in r && r.lines[0].sourceRequestLineId).toBe(id);
    const r2 = buildLines([{ debitAccountCode: "ZZ-6000", amountSen: 100, sourceRequestLineId: id }]);
    expect("lines" in r2 && r2.lines[0].sourceRequestLineId).toBe(id);
  });
});

describe("delete-then-insert runs in one transaction", () => {
  test("credit notes, payment vouchers, stock transfers and production workers", () => {
    expect(src("scm/routes/credit-notes.ts")).toContain("replaceRowsInOneTransaction(c, 'acc_credit_note_lines'");
    const pv = src("scm/routes/payment-vouchers.ts");
    expect(pv).toContain("replaceRowsInOneTransaction(c, 'payment_voucher_lines'");
    expect(pv).toContain("replaceRowsInOneTransaction(c, 'pv_allocations'");
    expect(pv).not.toMatch(/await sb\.from\('pv_allocations'\)\.delete\(\)\.eq\('pv_id', id\);/);
    expect(src("scm/routes/stock-transfers.ts")).toContain("replaceRowsInOneTransaction(c, 'stock_transfer_lines'");
    // A header from before company ids (mig 0061): the lines take the active company, never null.
    expect(src("scm/routes/stock-transfers.ts")).toContain("company_id: before.company_id ?? activeCompanyId(c) ?? null");
    expect(src("scm/routes/production-orders.ts")).toMatch(/runScmPgCommand\(c, async \(tx\) => \{\s*const \{ error: delErr \} = await tx\.from\('production_order_workers'\)/);
  });
});
