// Live-test fixes (owner, 13 Dec 2026). Item 1: a document opens by its number even when the record search does not
// list it, and a refusal says why. Item 13: a file list never gives a type or size as null without a reason, and
// erp_get names the requested fields it did not find. Synthetic data only (ZZTEST).
import { describe, expect, it } from "vitest";
import { fillFileFacts, mimeFromName, numberType, runGetDocument, runGetPdf, type DocRead, type FetchedFile, type FileRef, type GetDocumentDeps } from "./documents";
import type { ContsAccess } from "../access";
import { notSearchedKinds } from "./search-route";
import { fieldsNotFound, portalLink } from "./shape";

const PORTAL = "https://erp.zztest.invalid";
type Store = { read: Record<string, DocRead>; files?: Record<string, FetchedFile>; facts?: Record<string, { status: number; contentType: string; size: number | null }> };

function deps(s: Store, asked: string[] = []): GetDocumentDeps {
  return {
    link: (p) => portalLink(PORTAL, p),
    read: async (path, query) => {
      asked.push(query ? `${path}?${JSON.stringify(query)}` : path);
      return s.read[query ? `${path}?${JSON.stringify(query)}` : path] ?? { ok: false, status: 404, message: "Dream Crafter ERP answered: Not found", note: "" };
    },
    readRaw: async () => ({ status: 404, value: null }),
    printout: async () => ({ status: 404, contentType: "", body: new Uint8Array() }),
    fetchFile: async (path) => s.files?.[path] ?? { status: 404, contentType: "", body: new Uint8Array() },
    fileFacts: async (path) => s.facts?.[path] ?? { status: 404, contentType: "", size: null },
  };
}
const search = (q: string) => `/api/record-search?${JSON.stringify({ q, limit: 51 })}`;
const ok = (value: unknown): DocRead => ({ ok: true, status: 200, value });
const NOT_SEARCHED = (kind: string) => ok({ hits: [], degraded: [], notSearched: [{ kind, reason: "your role has no access level for Purchasing in Property OS's Permissions chart" }] });

describe("item 1: every engine document number is recognised", () => {
  it("reads the type from the number, with or without the company prefix and a revision", () => {
    expect(numberType("TC-SO-2612-006")).toMatchObject({ kind: "sales_order", base: "TC-SO-2612-006" });
    expect(numberType("tc-po-2612-068_R1")).toMatchObject({ kind: "purchase_order", base: "TC-PO-2612-068" });
    expect(numberType("TC-SI-2612-001")).toMatchObject({ kind: "sales_invoice" });
    expect(numberType("SO-2607-001")).toMatchObject({ kind: "sales_order" });
    expect(numberType("2990-GRN-2608-0012")).toMatchObject({ kind: "grn" });
    expect(numberType("ZZTEST project")).toBeNull();
  });

  it("a sales order the search does not list opens through its own route", async () => {
    const SO = "/api/scm/mfg-sales-orders/TC-SO-2612-006";
    const r = await runGetDocument(deps({ read: {
      [search("TC-SO-2612-006")]: ok({ hits: [] }),
      [SO]: ok({ doc_no: "TC-SO-2612-006", status: "CONFIRMED", customer_name: "ZZTEST Customer", items: [] }),
      [`${SO}/attachments`]: ok({ files: [], lines: [] }),
    } }), "TC-SO-2612-006", true, undefined);
    expect(r.isError).toBe(false);
    expect(r.note).toContain("opened by number");
    expect(JSON.parse(r.text)).toMatchObject({ document: "Sales order TC-SO-2612-006", party: "ZZTEST Customer" });
  });

  it("a purchase order opens by number, then by its id", async () => {
    const id = "0f6c2c1e-3d1b-4a51-9a0e-6c7f5f1f2a10";
    const r = await runGetDocument(deps({ read: {
      [search("TC-PO-2612-068")]: NOT_SEARCHED("purchase_order"),
      "/api/scm/mfg-purchase-orders/TC-PO-2612-068": ok({ id, po_number: "TC-PO-2612-068" }),
      [`/api/scm/mfg-purchase-orders/${id}`]: ok({ id, po_number: "TC-PO-2612-068", status: "SUBMITTED" }),
      [`/api/scm/mfg-purchase-orders/${id}/attachments`]: ok({ files: [], lines: [] }),
    } }), "TC-PO-2612-068", true, undefined);
    expect(r.isError).toBe(false);
    expect(r.target).toContain(`purchase_order:${id}`);
  });

  it("a sales invoice is found through its list's search, the exact number only", async () => {
    const r = await runGetDocument(deps({ read: {
      [search("TC-SI-2612-001")]: ok({ hits: [] }),
      [`/api/scm/sales-invoices?${JSON.stringify({ q: "TC-SI-2612-001", page: 1, pageSize: 20 })}`]: ok({ items: [{ id: "77", invoice_number: "TC-SI-2612-0010" }, { id: "76", invoice_number: "TC-SI-2612-001" }] }),
      "/api/scm/sales-invoices/76": ok({ invoice_number: "TC-SI-2612-001", status: "OPEN" }),
      "/api/scm/sales-invoices/76/attachments": ok({ files: [], lines: [] }),
    } }), "TC-SI-2612-001", false, undefined);
    expect(r.isError).toBe(false);
    expect(r.target).toContain("sales_invoice:76");
  });

  it("a person the route refuses is told why, never 'nothing numbered'", async () => {
    const r = await runGetDocument(deps({ read: {
      [search("TC-PO-2612-068")]: NOT_SEARCHED("purchase_order"),
      "/api/scm/mfg-purchase-orders/TC-PO-2612-068": { ok: false, status: 403, message: "Not available to your role", note: "no permission" },
    } }), "TC-PO-2612-068", true, undefined);
    expect(r).toMatchObject({ isError: true, status: 403 });
    expect(r.text).toContain("Purchasing");
    expect(r.text).not.toContain("Nothing numbered");
  });

  it("a kind that was not searched and is not found says which and why", async () => {
    const r = await runGetDocument(deps({ read: { [search("TC-PO-2612-099")]: NOT_SEARCHED("purchase_order") } }), "TC-PO-2612-099", true, undefined);
    expect(r).toMatchObject({ isError: true, status: 403, note: "kind not searched" });
    expect(r.text).toContain("no access level for Purchasing");
    const d = await runGetDocument(deps({ read: { [search("TC-DO-2612-001")]: ok({ hits: [], degraded: ["delivery_order"] }) } }), "TC-DO-2612-001", true, undefined);
    expect(d.text).toContain("could not be searched just now");
  });

  it("the search route names the kinds a role's levels leave out", () => {
    const none = notSearchedKinds({}, false);
    expect(none.length).toBeGreaterThan(20);
    expect(none[0].reason).toContain("no saved access levels");
    const levels: ContsAccess = { scSales: "view", projects: "none" };
    const sales = notSearchedKinds(levels, true);
    const po = sales.find((x) => x.kind === "purchase_order");
    expect(po?.reason).toContain("Purchasing");
    expect(sales.some((x) => x.kind === "sales_order")).toBe(false);
  });
});

describe("PDFs: said plainly, stored files sent as files", () => {
  const SO = "/api/scm/mfg-sales-orders/TC-SO-2612-006";
  const store = (): Store => ({
    read: {
      [search("TC-SO-2612-006")]: ok({ hits: [{ kind: "sales_order", id: "TC-SO-2612-006", label: "TC-SO-2612-006" }] }),
      [SO]: ok({ doc_no: "TC-SO-2612-006", items: [] }),
      [`${SO}/attachments`]: ok({ files: [{ id: "a1", name: "site photo.jpg", mime: "image/jpeg", size: 2048 }, { id: "a2", name: "signed quotation.pdf", mime: "application/pdf", size: 4096 }], lines: [] }),
    },
    files: {
      [`${SO}/attachments/a1`]: { status: 200, contentType: "image/jpeg", body: new Uint8Array(2048) },
      [`${SO}/attachments/a2`]: { status: 200, contentType: "application/pdf", body: new Uint8Array(4096) },
    },
  });

  it("get_pdf says the browser draws it and attaches the stored files themselves, PDFs first, no link", async () => {
    const r = await runGetPdf(deps(store()), "TC-SO-2612-006", undefined);
    expect(r.isError).toBe(false);
    const out = JSON.parse(r.text) as { pdf: { returned: boolean; why: string }; storedFilesAttached: { name: string }[] };
    expect(out.pdf.returned).toBe(false);
    expect(out.pdf.why).toContain("no printed copy of it is kept");
    expect(out.storedFilesAttached.map((f) => f.name)).toEqual(["signed quotation.pdf", "site photo.jpg"]);
    expect(r.attached).toHaveLength(2);
    expect(r.attached[0]).toMatchObject({ type: "resource", resource: { mimeType: "application/pdf" } });
    expect(r.text).not.toMatch(/https?:\/\//);
  });
});

describe("item 13: no null type or size in a file list", () => {
  const ref = (over: Partial<FileRef>): FileRef => ({ key: "k", name: "ZZTEST.jpg", on: null, mimeType: null, size: null, path: "/api/zz/file", ...over });

  it("fills them from the file's own route", async () => {
    const [f] = await fillFileFacts(deps({ read: {}, facts: { "/api/zz/file": { status: 200, contentType: "image/png", size: 5120 } } }), [ref({ name: "photo" })]);
    expect(f).toMatchObject({ mimeType: "image/png", size: 5120 });
  });

  it("a size stored as 0 is asked again; a type the route does not give comes from the name", async () => {
    const [f] = await fillFileFacts(deps({ read: {}, facts: { "/api/zz/file": { status: 200, contentType: "application/octet-stream", size: 900 } } }), [ref({ size: 0 })]);
    expect(f).toMatchObject({ mimeType: "image/jpeg", size: 900 });
    expect(mimeFromName("ZZTEST plan.PDF")).toBe("application/pdf");
  });

  it("a row that already has both is not asked", async () => {
    const asked: string[] = [];
    const d = deps({ read: {} });
    const facts = d.fileFacts!;
    d.fileFacts = async (p) => (asked.push(p), facts(p));
    await fillFileFacts(d, [ref({ mimeType: "image/jpeg", size: 10 })]);
    expect(asked).toHaveLength(0);
  });

  it("get_document lists the filled values", async () => {
    const SO = "/api/scm/mfg-sales-orders/TC-SO-2612-006";
    const r = await runGetDocument(deps({
      read: {
        [search("TC-SO-2612-006")]: ok({ hits: [{ kind: "sales_order", id: "TC-SO-2612-006", label: "TC-SO-2612-006" }] }),
        [SO]: ok({ doc_no: "TC-SO-2612-006" }),
        [`${SO}/attachments`]: ok({ files: [{ id: "p1", name: "Proof of delivery photo", mime: "", size: 0 }], lines: [] }),
      },
      facts: { [`${SO}/attachments/p1`]: { status: 200, contentType: "image/jpeg", size: 300_000 } },
    }), "TC-SO-2612-006", true, undefined);
    expect((JSON.parse(r.text) as { files: unknown[] }).files[0]).toMatchObject({ mimeType: "image/jpeg", sizeKB: 293 });
  });
});

describe("item 13: requested fields that are not there are named", () => {
  it("finds keys at any depth and names the rest", () => {
    const v = { rows: [{ doc_no: "ZZTEST-1", total_sen: 100, customer: { name: "ZZTEST" } }] };
    expect(fieldsNotFound(v, ["doc_no", "name", "grand_total", "status"])).toEqual(["grand_total", "status"]);
    expect(fieldsNotFound(v, [])).toEqual([]);
  });
});
