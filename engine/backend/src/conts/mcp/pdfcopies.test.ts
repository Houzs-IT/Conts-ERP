// PDF option (c) (owner, 13 Dec 2026): the screen's printed PDF is kept as the document's latest copy and the connector
// returns it as the file, to a person who may open that document now, in their company, and who sees cost when the copy
// may show it. Synthetic data only (ZZTEST).
import { describe, expect, it } from "vitest";
import { runGetPdf, type DocRead, type GetDocumentDeps, type StoredPdfAnswer } from "./documents";
import { acceptPdfCopy, mentionsToken, pdfMentions, COPY_COMPANY_REFUSED, COPY_COST_REFUSED, mytTime, NO_COPY_YET, servePdfCopy, type Opened, type PdfCopyMeta, type PdfCopyStore } from "./pdf-copies";
import { portalLink } from "./shape";

/** A PDF-shaped byte string carrying `text` (jsPDF writes text uncompressed). */
const PDF = (text = "") => new TextEncoder().encode(`%PDF-1.3\n1 0 obj << >> endobj\nBT (${text}) Tj ET\n%%EOF\n`);

function memStore(): PdfCopyStore & { rows: Map<string, { meta: PdfCopyMeta; bytes: Uint8Array }> } {
  const rows = new Map<string, { meta: PdfCopyMeta; bytes: Uint8Array }>();
  return {
    rows,
    put: async (meta, bytes) => void rows.set(`${meta.docKind}/${meta.docNumber}`, { meta, bytes }),
    meta: async (k, n) => rows.get(`${k}/${n}`)?.meta ?? null,
    bytes: async (m) => rows.get(`${m.docKind}/${m.docNumber}`)?.bytes ?? null,
  };
}

/** The document routes as one person sees them: which numbers they may open, and each one's version now. */
const opens = (docs: Record<string, { kind: string; version: string }>) => async (number: string): Promise<Opened> => {
  const d = docs[number] as { kind: string; version: string } | undefined;
  return d ? { ok: true, kind: d.kind, number, version: d.version } : { ok: false, status: 404, reason: `Nothing numbered "${number}" that you can open.` };
};

const ALICE = { id: 1, name: "ZZTEST Alice" };
const SO = "TC-SO-2612-901";
const PO = "TC-PO-2612-902";
const V1 = "2026-12-13T07:00:00.000Z";
const V2 = "2026-12-13T09:00:00.000Z";
const docs = { [SO]: { kind: "sales_order", version: V1 }, [PO]: { kind: "purchase_order", version: V1 } };
const now = new Date("2026-12-13T08:05:00Z");
const plain = { finance: false, productCost: false };

const audited: PdfCopyMeta[] = [];
async function printed(store: PdfCopyStore, number: string, companyId = 1, over: Partial<Parameters<typeof acceptPdfCopy>[0]> = {}) {
  return acceptPdfCopy({
    store,
    open: opens(docs),
    mayPrint: () => true,
    number,
    bytes: PDF(`Sales order ${number}`),
    renderedVersion: V1,
    person: ALICE,
    companyId,
    now,
    audit: async (m) => void audited.push(m),
    ...over,
  });
}

describe("upload on print", () => {
  it("keeps the printed PDF as the document's latest copy, with version, printer, time, size and company", async () => {
    const store = memStore();
    const r = await printed(store, SO);
    expect(r.ok).toBe(true);
    expect(store.rows.get(`sales_order/${SO}`)!.meta).toMatchObject({ docVersion: V1, printedById: 1, printedByName: "ZZTEST Alice", companyId: 1, showsCost: false, printedAt: now.toISOString() });
    await printed(store, SO);
    expect(store.rows.size).toBe(1);
    expect(audited.at(-1)).toMatchObject({ docNumber: SO, printedById: 1 });
  });
  it("refuses a PDF for a document the person cannot open, and anything that is not a PDF", async () => {
    const store = memStore();
    expect((await printed(store, SO, 1, { open: opens({}) })).ok).toBe(false);
    expect((await printed(store, SO, 1, { bytes: new Uint8Array([1, 2, 3, 4, 5]) })).ok).toBe(false);
    expect(store.rows.size).toBe(0);
  });
  it("blocker 3: a view-only person cannot keep a PDF; a forged PDF without the number or from a future version is refused, and the previous copy stays", async () => {
    const store = memStore();
    expect((await printed(store, SO)).ok).toBe(true);
    const kept = store.rows.get(`sales_order/${SO}`)!;
    expect(await printed(store, SO, 1, { mayPrint: () => false })).toMatchObject({ ok: false, status: 403 });
    expect(await printed(store, SO, 1, { bytes: PDF("ZZTEST anything else") })).toMatchObject({ ok: false, status: 422 });
    expect(await printed(store, SO, 1, { renderedVersion: V2 })).toMatchObject({ ok: false, status: 409 });
    expect(store.rows.get(`sales_order/${SO}`)).toBe(kept);
  });
  it("the number is also found inside a compressed stream (a PDF merged with attachments)", async () => {
    const deflated = new Uint8Array(await new Response(new Blob([new TextEncoder().encode(`BT (${SO}) Tj ET`)]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    const head = new TextEncoder().encode("%PDF-1.7\n1 0 obj << /Filter /FlateDecode >> stream\n");
    const tail = new TextEncoder().encode("\nendstream endobj\n%%EOF\n");
    const bytes = new Uint8Array([...head, ...deflated, ...tail]);
    expect(await pdfMentions(bytes, SO)).toBe(true);
    expect(await pdfMentions(bytes, PO)).toBe(false);
  });
  it("a purchasing document's copy is always marked as showing cost", async () => {
    const store = memStore();
    await printed(store, PO);
    expect(store.rows.get(`purchase_order/${PO}`)!.meta.showsCost).toBe(true);
  });
});

describe("fetch", () => {
  it("a permitted person gets the copy, with who printed it and when", async () => {
    const store = memStore();
    await printed(store, SO);
    const r = await servePdfCopy({ store, open: opens(docs), number: SO, sight: plain, allowedCompanyIds: [1] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.bytes.byteLength).toBe(PDF(`Sales order ${SO}`).byteLength);
    expect(r.current).toBe(true);
    expect(r.notice).toBe(`Printed on ${mytTime(now.toISOString())} by ZZTEST Alice; the document has not changed since.`);
    expect(r.notice).toContain("4:05 pm MYT");
  });
  it("refused: another company, no permission for the document, no cost visibility", async () => {
    const store = memStore();
    await printed(store, SO, 2);
    await printed(store, PO, 1);
    expect(await servePdfCopy({ store, open: opens(docs), number: SO, sight: plain, allowedCompanyIds: [1] })).toMatchObject({ ok: false, status: 403, reason: COPY_COMPANY_REFUSED });
    expect(await servePdfCopy({ store, open: opens({}), number: SO, sight: plain, allowedCompanyIds: [1, 2] })).toMatchObject({ ok: false, status: 404 });
    expect(await servePdfCopy({ store, open: opens(docs), number: PO, sight: plain, allowedCompanyIds: [1] })).toMatchObject({ ok: false, status: 403, reason: COPY_COST_REFUSED });
    expect((await servePdfCopy({ store, open: opens(docs), number: PO, sight: { finance: false, productCost: true }, allowedCompanyIds: [1] })).ok).toBe(true);
  });
  it("stale: the document changed after the version the screen drew from -> still returned, and said plainly", async () => {
    const store = memStore();
    // The screen drew from V1 even though the server had moved on: the notice follows the version actually drawn.
    await printed(store, SO, 1, { open: opens({ [SO]: { kind: "sales_order", version: V2 } }), renderedVersion: V1 });
    expect(store.rows.get(`sales_order/${SO}`)!.meta.docVersion).toBe(V1);
    const r = await servePdfCopy({ store, open: opens({ [SO]: { kind: "sales_order", version: V2 } }), number: SO, sight: plain, allowedCompanyIds: null });
    expect(r.ok && r.current).toBe(false);
    expect(r.ok && r.notice).toBe(`Printed on ${mytTime(now.toISOString())} by ZZTEST Alice; the document was changed after that, print again for the current version.`);
  });
  it("none yet: said plainly, with how to make one", async () => {
    const r = await servePdfCopy({ store: memStore(), open: opens(docs), number: SO, sight: plain, allowedCompanyIds: [1] });
    expect(r).toMatchObject({ ok: false, status: 404, none: true, reason: NO_COPY_YET });
  });
});

describe("get_pdf returns the stored copy as the file itself", () => {
  const PORTAL = "https://erp.zztest.invalid";
  const ok = (value: unknown): DocRead => ({ ok: true, status: 200, value });
  const SOP = `/api/scm/mfg-sales-orders/${SO}`;
  const read: Record<string, DocRead> = {
    [`/api/record-search?${JSON.stringify({ q: SO, limit: 51 })}`]: ok({ hits: [{ kind: "sales_order", id: SO, label: SO }] }),
    [SOP]: ok({ doc_no: SO, updated_at: "v1" }),
    [`${SOP}/attachments`]: ok({ files: [{ id: "f1", name: "ZZTEST site photo.jpg", mime: "image/jpeg", size: 10 }], lines: [] }),
  };
  const deps = (stored: StoredPdfAnswer): GetDocumentDeps => ({
    link: (p) => portalLink(PORTAL, p),
    read: async (path, query) => read[query ? `${path}?${JSON.stringify(query)}` : path] ?? { ok: false, status: 404, message: "Not found", note: "" },
    readRaw: async () => ({ status: 404, value: null }),
    printout: async () => ({ status: 404, contentType: "", body: new Uint8Array() }),
    fetchFile: async () => ({ status: 200, contentType: "image/jpeg", body: new Uint8Array(10) }),
    storedPdf: async () => stored,
  });

  it("the PDF is attached as a PDF resource, with the printed / changed notice, then the other files", async () => {
    const r = await runGetPdf(deps({ status: 200, bytes: PDF(SO), fileName: `${SO}.pdf`, notice: "Printed on ... by ZZTEST Alice; the document was changed after that, print again for the current version.", current: false }), SO, undefined);
    expect(r.isError).toBe(false);
    expect(r.attached[0]).toMatchObject({ type: "resource", resource: { mimeType: "application/pdf" } });
    const out = JSON.parse(r.text) as { pdf: { returned: boolean; printed: string; changedSincePrinted?: boolean } };
    expect(out.pdf).toMatchObject({ returned: true, changedSincePrinted: true });
    expect(out.pdf.printed).toContain("print again for the current version");
    expect(r.attached).toHaveLength(2);
    expect(r.text).not.toMatch(/https?:\/\//);
  });
  it("none printed yet: says so, and the stored files still come as files", async () => {
    const r = await runGetPdf(deps({ status: 404, reason: NO_COPY_YET, none: true }), SO, undefined);
    const out = JSON.parse(r.text) as { pdf: { returned: boolean; why: string } };
    expect(out.pdf).toEqual({ returned: false, why: NO_COPY_YET });
    expect(r.attached).toHaveLength(1);
    expect(r.attached[0]).toMatchObject({ type: "image" });
  });
  it("withheld for cost: the reason is given, never the PDF", async () => {
    const r = await runGetPdf(deps({ status: 403, reason: COPY_COST_REFUSED, none: false }), SO, undefined);
    expect((JSON.parse(r.text) as { pdf: { why: string } }).pdf.why).toBe(COPY_COST_REFUSED);
    expect(r.attached.every((a) => a.type !== "resource" || (a as { resource: { mimeType: string } }).resource.mimeType !== "application/pdf")).toBe(true);
  });
});

describe("re-review of c86e7181: the number check", () => {
  it("matches the number as a whole token, not inside a longer number", () => {
    expect(mentionsToken("BT (TC-SO-2612-006) Tj", "TC-SO-2612-006")).toBe(true);
    expect(mentionsToken("/Subject (TC-SO-2612-006)", "TC-SO-2612-006")).toBe(true);
    expect(mentionsToken("BT (TC-SO-2612-0061) Tj", "TC-SO-2612-006")).toBe(false);
    expect(mentionsToken("BT (XTC-SO-2612-006) Tj", "TC-SO-2612-006")).toBe(false);
  });
  it("a decompression bomb stops at the budget: a tiny stream inflating far past it is not read to the end", async () => {
    // 64 MB of zeros deflates to about 64 KB; the number sits after the zeros, so only a full inflate would find it.
    const zeros = new Uint8Array(64 * 1024 * 1024);
    const body = new Blob([zeros, new TextEncoder().encode(` (${SO}) `)]);
    const deflated = new Uint8Array(await new Response(body.stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    expect(deflated.byteLength).toBeLessThan(1024 * 1024);
    const head = new TextEncoder().encode("%PDF-1.7\n1 0 obj << /Filter /FlateDecode >> stream\n");
    const tail = new TextEncoder().encode("\nendstream endobj\n%%EOF\n");
    const bytes = new Uint8Array([...head, ...deflated, ...tail]);
    const t = Date.now();
    expect(await pdfMentions(bytes, SO, 1024 * 1024)).toBe(false);
    expect(Date.now() - t).toBeLessThan(5000);
    // With room for all of it the same stream does carry the number: the budget is what stopped it.
    expect(await pdfMentions(bytes, SO, 80 * 1024 * 1024)).toBe(true);
  });
});
