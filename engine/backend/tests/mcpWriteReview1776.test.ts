// Independent review of #1776 (MUST-FIX 1-8): wrapped handlers that delete, personal ID and bank numbers, whole lists
// and whole settings, data that leaves the company, grants in create bodies, and a read that needs a query value.
// Synthetic data only (ZZTEST*).
import { describe, expect, test } from "vitest";
import { PERSONAL_ID_KEY, redactSecrets } from "../src/conts/mcp/access";
import { contsWriteAdapter, personalIdKeyIn, writeReplyForModel } from "../src/conts/mcp/write-conts/adapter";
import { WRITE_CATALOG } from "../src/conts/mcp/write-conts/catalog.generated";
import { CONTS_BODY_DROP, CONTS_READ_QUERY } from "../src/conts/mcp/write-conts/rules";
import { offered, readRecord } from "../src/conts/mcp/write/flow";
import type { CatalogEntry, WriteAdapter, WritePerson } from "../src/conts/mcp/write/types";

const entry = (k: string): CatalogEntry => {
  const e = WRITE_CATALOG.find((x) => `${x.method} ${x.path}` === k);
  if (!e) throw new Error(`no catalog entry ${k}`);
  return e;
};

describe("MUST-FIX 1: a delete inside a wrapped handler is found", () => {
  test("the two routes named in the review delete their lines and are excluded", () => {
    const tpl = entry("PUT /api/beta/handover-templates/:id");
    expect(tpl.tier).toBe("excluded");
    expect(tpl.deletesRows?.tables).toContain("handover_checklist_template_items");
    const terms = entry("PUT /api/scm/renovation/terms/:id");
    expect(terms.tier).toBe("excluded");
    expect(terms.deletesRows?.tables).toContain("scm.reno_term_template_lines");
  });
  test("every other route the wider scan found is excluded, or deletes only in an allowed place", () => {
    for (const k of [
      "PUT /api/renovation/:id/procurement/:group/:sub",
      "POST /api/renovation/:id/unlink-so",
      "PUT /api/scm/renovation/quotations/:id",
      "PUT /api/scm/renovation/templates/:id",
      "PUT /api/scm/renovation/packages/:id",
      "POST /api/scm/renovation/terms",
      "PUT /api/scm/renovation/variation-orders/:id",
      "POST /api/scm/renovation/po-instalments/:id/payments",
    ]) expect(entry(k).tier, k).toBe("excluded");
    for (const e of WRITE_CATALOG) if (e.deletesRows && e.tier !== "excluded") expect(e.deletesRows.allowed, e.id).toBeTruthy();
  });
});

describe("MUST-FIX 2 and 7: personal ID and bank numbers never reach the AI app", () => {
  test("the key test: bank account, IC / NRIC / MyKad, passport and ID numbers; not codes or ordinary words", () => {
    for (const k of ["accountNo", "account_no", "payee_account_no", "bank_account_no", "account_number", "ic_number", "icNumber", "ic_no", "ic", "nric", "my_kad", "passport", "passport_no", "id_number", "idNumber", "identity_no"]) {
      expect(PERSONAL_ID_KEY.test(k), k).toBe(true);
    }
    for (const k of ["account_code", "accountCode", "code", "id", "is_public", "topic", "magic", "controlAccount", "id_type", "idType", "account_name", "bank_name"]) {
      expect(PERSONAL_ID_KEY.test(k), k).toBe(false);
    }
  });
  test("every reader strips them at any depth (the petty-cash receipts list: the employee's bank account)", () => {
    const read = { rows: [{ id: 1, payee: { bankName: "ZZTEST Bank", accountNo: "1234567890", accountName: "ZZTEST" } }], drivers: [{ id: 2, name: "ZZTEST", ic_number: "900101145678" }] };
    const { value, removed } = redactSecrets(read);
    expect(JSON.stringify(value)).not.toContain("1234567890");
    expect(JSON.stringify(value)).not.toContain("900101145678");
    expect([...removed].sort()).toEqual(["accountNo", "ic_number"]);
    expect((value as typeof read).rows[0].payee.bankName).toBe("ZZTEST Bank");
  });
  test("a write's reply is stripped too (the supplier create reply's bank_account_no)", () => {
    const reply = writeReplyForModel(201, { id: 7, code: "ZZ-SUP", bank_account_no: "5644 1861 0346" }, "/api/scm/suppliers");
    expect(reply).toEqual({ id: 7, code: "ZZ-SUP" });
  });
  test("a body carrying one is refused, nested included", () => {
    expect(personalIdKeyIn({ name: "ZZTEST", icNumber: "900101145678" })).toBe("icNumber");
    expect(personalIdKeyIn({ lines: [{ payee: { accountNo: "1" } }] })).toBe("accountNo");
    expect(personalIdKeyIn({ name: "ZZTEST", accountCode: "310-0010" })).toBeNull();
    const ad = contsWriteAdapter({ env: { DB: {} } as never, read: async () => ({ ok: false, status: 500, message: "x" }), write: async () => new Response("{}") });
    expect(ad.bodyRefusal?.(entry("POST /api/scm/drivers"), { name: "ZZTEST", icNumber: "900101145678" })).toMatch(/personal ID/);
    expect(ad.bodyRefusal?.(entry("POST /api/scm/accounting/debtors"), { name: "ZZTEST", idType: "NRIC", idNumber: "900101145678" })).toMatch(/ID number/);
    expect(ad.bodyRefusal?.(entry("POST /api/scm/drivers"), { name: "ZZTEST" })).toBeNull();
  });
  test("no offered entry advertises such a field", () => {
    for (const e of WRITE_CATALOG) if (e.tier !== "excluded") for (const k of e.body.keys) expect(PERSONAL_ID_KEY.test(k), `${e.id} ${k}`).toBe(false);
    expect(entry("POST /api/scm/drivers").body.keys).not.toContain("icNumber");
    expect(entry("PATCH /api/scm/helpers/:id").body.keys).not.toContain("icNumber");
  });
});

describe("MUST-FIX 3-5: whole lists, whole settings and data that leaves the company are closed", () => {
  test("excluded with a reason", () => {
    const want: Record<string, RegExp> = {
      "PUT /api/scm/model-free-gifts": /dropped/,
      "PATCH /api/scm/quotes/:id": /dropped/,
      "PUT /api/scm/pos-cart": /dropped/,
      "PUT /api/scm/accounting/reports/layout": /dropped/,
      "PUT /api/scm/sofa-combos/:id": /master cost/,
      "PUT /api/scm/pos-pools/sofa-combos/:id": /master cost/,
      "PUT /api/scm/accounting/einvoice/settings": /reset/,
      "PUT /api/scm/accounting/everyday-expense": /reset/,
      "PUT /api/scm/accounting/daily-close": /reset/,
      "PUT /api/scm/delivery-fees/special": /reset/,
      "PUT /api/scm/accounting/reno-alert-settings": /leaves the company/,
      "PATCH /api/projects/contractors/:id": /leaves the company/,
      "POST /api/scm/autocount-outbox/:id/send-now": /leaves the company/,
      "POST /api/scm/autocount-outbox/:id/requeue": /leaves the company/,
      "POST /api/assr/:id/track-link": /leaves the company/,
      "POST /api/assr/:id/sales-link": /leaves the company/,
      "POST /api/assr/:id/supplier-link": /leaves the company/,
      "POST /api/assr/:id/survey-token": /leaves the company/,
      "POST /api/scm/mfg-purchase-orders/:id/send-to-supplier": /leaves the company/,
      "POST /api/scm/mfg-products": /Venture Portal/,
      "POST /api/scm/product-models": /Venture Portal/,
      "POST /api/scm/special-addons": /Venture Portal/,
      "POST /api/scm/commission/schemes": /open months/,
    };
    for (const [k, why] of Object.entries(want)) {
      const e = entry(k);
      expect(e.tier, k).toBe("excluded");
      expect(offered(e), k).toBe(false);
      expect(e.reason, k).toMatch(why);
    }
  });
});

describe("MUST-FIX 6: grants in a create body are refused", () => {
  const ad = contsWriteAdapter({ env: { DB: {} } as never, read: async () => ({ ok: false, status: 500, message: "x" }), write: async () => new Response("{}") });
  test("renovation people userId, petty-cash float keeperUserId", () => {
    expect(ad.bodyRefusal?.(entry("POST /api/renovation/people"), { name: "ZZTEST", userId: 5 })).toMatch(/userId/);
    expect(ad.bodyRefusal?.(entry("POST /api/scm/accounting/petty-cash/floats"), { accountCode: "ZZ", keeperUserId: "u" })).toMatch(/keeperUserId/);
    expect(ad.bodyRefusal?.(entry("POST /api/renovation/people"), { name: "ZZTEST" })).toBeNull();
    for (const [k, keys] of Object.entries(CONTS_BODY_DROP)) for (const x of keys) expect(entry(k).body.keys, k).not.toContain(x);
  });
});

describe("MUST-FIX 8: a read that needs a query value from the body", () => {
  const person: WritePerson = { id: 1, name: "ZZTEST", email: "zztest@example.invalid" };
  const seen: { path: string; query?: Readonly<Record<string, string>> }[] = [];
  const ad = { readAs: async (_p: WritePerson, path: string, query?: Readonly<Record<string, string>>) => (seen.push({ path, query }), { ok: true as const, status: 200, value: { leadTimes: { sofa: 7 } } }) } as unknown as WriteAdapter<WritePerson>;
  test("the lead-time PUT reads its supplier's overrides by ?supplierId", async () => {
    const e = entry("PUT /api/scm/mrp-supplier-lead-times");
    expect(e.readQuery).toEqual(CONTS_READ_QUERY["PUT /api/scm/mrp-supplier-lead-times"]);
    const r = await readRecord(ad, person, e, [], { supplierId: "00000000-0000-4000-8000-000000000001", category: "sofa", leadDays: 9 });
    expect(r?.ok).toBe(true);
    expect(seen.at(-1)).toEqual({ path: "/api/scm/mrp-supplier-lead-times", query: { supplierId: "00000000-0000-4000-8000-000000000001" } });
  });
  test("without the value nothing is read and nothing is proposed", async () => {
    const n = seen.length;
    const r = await readRecord(ad, person, entry("PUT /api/scm/mrp-supplier-lead-times"), [], { category: "sofa" });
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(seen.length).toBe(n);
  });
});

// Second review of #1776.
import { deletesIn, CANCEL_ROUTE } from "../scripts/mcp-delete-scan";
import { sessionRead } from "../src/conts/mcp/write-conts/approvals-route";
import { isPersonalIdKey } from "../src/conts/mcp/access";

describe("second review, item 1: a handler passed by name, or made by a wrapper, is followed", () => {
  test("the refund route reaches the payment voucher code that deletes rows, and is excluded", () => {
    const e = entry("POST /api/scm/mfg-sales-orders/:docNo/money/refund");
    expect(e.tier).toBe("excluded");
    expect(e.deletesRows?.tables).toContain("payment_vouchers");
  });
  test("handlers declared as `export const x = guard(async ...)` are read (bank and settlement undo, match, release)", () => {
    for (const k of [
      "POST /api/scm/accounting/bank/lines/:id/undo",
      "POST /api/scm/accounting/bank/lines/:id/match",
      "POST /api/scm/accounting/bank/lines/match-group",
      "POST /api/scm/accounting/settlement/receipts/:id/undo",
      "POST /api/scm/accounting/settlement/rows/:id/unconfirm",
      "POST /api/scm/accounting/settlement/rows/:id/release",
    ]) {
      expect(entry(k).tier, k).toBe("excluded");
      expect(entry(k).deletesRows, k).toBeTruthy();
    }
  });
});

describe("second review (#1779 item 3): switching a whole record off, or voiding it, is a soft delete", () => {
  test("active / is_active false, in SQL or an update", () => {
    expect(deletesIn("async () => { const q = `UPDATE z SET is_active = false WHERE id = $1`; }", null).soft).toBe(true);
    expect(deletesIn("async () => { await sb.from('z').update({ active: false }).eq('id', 1); }", null).soft).toBe(true);
    expect(deletesIn("async () => { const q = `UPDATE z SET is_active = true WHERE id = $1`; }", null).soft).toBe(false);
  });
  test("status void counts, except on an explicit cancel or void route", () => {
    const t = "async () => { const q = `UPDATE z SET status = 'void' WHERE id = $1`; }";
    expect(deletesIn(t, null).soft).toBe(true);
    expect(deletesIn(t, null, { voidAllowed: true }).soft).toBe(false);
    expect(CANCEL_ROUTE.test("/api/scm/receipts/:id/void")).toBe(true);
    expect(CANCEL_ROUTE.test("/api/scm/grns/:id/cancel")).toBe(true);
    expect(CANCEL_ROUTE.test("/api/scm/grns/:id/post")).toBe(false);
  });
});

describe("second review, item 2: grants on edits, and the sweep", () => {
  const ad = contsWriteAdapter({ env: { DB: {} } as never, read: async () => ({ ok: false, status: 500, message: "x" }), write: async () => new Response("{}") });
  test("refused on the routes found", () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ["PATCH /api/scm/accounting/petty-cash/floats/:id", { warnPct: 20, keeperUserId: "u" }, "keeperUserId"],
      ["PATCH /api/renovation/people/:personId", { phone: "0", userId: 5 }, "userId"],
      ["POST /api/projects/:id/team", { user_id: 5, role: "pm" }, "user_id"],
      ["POST /api/scm/hr/profiles", { staffId: "s" }, "staffId"],
      ["POST /api/projects/:id/checklist", { title: "ZZTEST", required_perm: "x" }, "required_perm"],
    ];
    for (const [k, body, key] of cases) expect(ad.bodyRefusal?.(entry(k), body), k).toMatch(key);
    expect(ad.bodyRefusal?.(entry("PATCH /api/scm/accounting/petty-cash/floats/:id"), { warnPct: 20 })).toBeNull();
  });
  test("the product-models SKU generation (new products pushed to the Venture Portal) is excluded", () => {
    expect(entry("POST /api/scm/product-models/:id/generate-skus").tier).toBe("excluded");
  });
});

describe("carried onto main, 25 Dec 2026", () => {
  test("confirming a receipt against a bank movement stays closed: the card cannot show the receipt", () => {
    const e = entry("POST /api/scm/accounting/bank/lines/:id/confirm-receipt");
    expect(e.tier).toBe("excluded");
    expect(offered(e)).toBe(false);
  });
});

describe("second review, item 3: the approval reads with the proposal's query", () => {
  test("sessionRead sends ?supplierId through", async () => {
    const seen: string[] = [];
    const get = async (target: string) => {
      seen.push(target);
      return new Response(JSON.stringify({ leadTimes: { sofa: 7 } }), { headers: { "content-type": "application/json" } });
    };
    const read = sessionRead(get, { id: 1, email: "zztest@example.invalid", role: "staff", permissions: [] } as never);
    const r = await read("/api/scm/mrp-supplier-lead-times", { supplierId: "00000000-0000-4000-8000-000000000001" });
    expect(r.ok).toBe(true);
    expect(seen).toEqual(["/api/scm/mrp-supplier-lead-times?supplierId=00000000-0000-4000-8000-000000000001"]);
  });
});

describe("second review, item 4: personal ID keys in any spelling", () => {
  test("bank account, acctNo, accNo, IBAN, kebab case, prefixed forms", () => {
    for (const k of ["bank_account", "bankAccount", "acctNo", "acct_no", "accNo", "acc-no", "iban", "IBAN", "payee_iban", "account-no", "bank-account-number", "ownerIc", "owner_ic", "owner-ic", "OWNER_IC", "ownerBankAccount", "owner_nric", "ACCOUNT_NO", "spouseIcNo"]) {
      expect(isPersonalIdKey(k), k).toBe(true);
    }
    for (const k of ["public", "is_public", "topic", "Topic", "magic", "ic_type", "account", "accountCode", "account_type", "accountName", "bank", "bank_name", "librarian", "id", "idType", "ribbon"]) {
      expect(isPersonalIdKey(k), k).toBe(false);
    }
  });
  test("stripped from a read by its prefixed name", () => {
    const { value } = redactSecrets({ ownerIc: "900101145678", owner_bank_account: "123", name: "ZZTEST" });
    expect(value).toEqual({ name: "ZZTEST" });
  });
});
