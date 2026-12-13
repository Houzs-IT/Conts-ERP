// Conts only (Dream Crafter AI Connector), PDF option (c): the engine's door to the printed-PDF copies (./pdf-copies.ts).
//
//   POST /api/doc-pdfs?number=<doc number>[&cost=1]   body: the PDF the screen just printed / saved / previewed. Kept as
//        that document's latest copy when the signed-in person may open the document through its own route. The
//        screen sends it in the background and ignores the answer (frontend src/lib/printedPdfArchive.ts).
//   GET  /api/doc-pdfs/file?number=<doc number>         the latest copy, for a person who may open the document now,
//        in a company they hold, and (when the copy may show cost) who sees cost. Meta in x-doc-pdf-meta.
//
// Storage: the row in public.mcp_doc_pdf_copies (migrations-pg/0476) and the bytes in the POD_BUCKET R2 bucket under
// doc-pdfs/<kind>/<number>.pdf, overwritten by each print, so only the latest copy is kept.
import { Hono, type Context } from "hono";
import type { Env } from "../../types";
import type { AuthUser } from "../../services/auth";
import { isFinanceViewer, isProductCostViewer } from "../../services/pmsAccess";
import { openForPdf, type GetDocumentDeps } from "./documents";
import { sameCaller } from "./inprocess";
import { acceptPdfCopy, servePdfCopy, PDF_COPY_MAX_BYTES, type PdfCopyMeta, type PdfCopyStore } from "./pdf-copies";
import { readThrough } from "./routes";
import { MCP_TOKEN_PREFIX } from "./store";

type HonoEnv = { Bindings: Env; Variables: { user: AuthUser; companyId?: number; allowedCompanyIds?: number[] } };
const app = new Hono<HonoEnv>();

const keyOf = (m: Pick<PdfCopyMeta, "docKind" | "docNumber">): string => `doc-pdfs/${m.docKind}/${m.docNumber}.pdf`;

export function engineStore(env: Env): PdfCopyStore {
  return {
    async put(meta, bytes) {
      await env.POD_BUCKET.put(keyOf(meta), bytes, { httpMetadata: { contentType: "application/pdf" } });
      await env.DB.prepare(
        `INSERT INTO mcp_doc_pdf_copies (doc_kind, doc_number, company_id, doc_version, printed_by, printed_by_name, printed_at, size_bytes, shows_cost, r2_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (doc_kind, doc_number) DO UPDATE SET company_id = excluded.company_id, doc_version = excluded.doc_version,
           printed_by = excluded.printed_by, printed_by_name = excluded.printed_by_name, printed_at = excluded.printed_at,
           size_bytes = excluded.size_bytes, shows_cost = excluded.shows_cost, r2_key = excluded.r2_key`,
      )
        .bind(meta.docKind, meta.docNumber, meta.companyId, meta.docVersion, meta.printedById, meta.printedByName, meta.printedAt, meta.sizeBytes, meta.showsCost ? 1 : 0, keyOf(meta))
        .run();
    },
    async meta(docKind, docNumber) {
      const r = await env.DB.prepare(
        `SELECT doc_kind, doc_number, company_id, doc_version, printed_by, printed_by_name, printed_at, size_bytes, shows_cost FROM mcp_doc_pdf_copies WHERE doc_kind = ? AND doc_number = ?`,
      )
        .bind(docKind, docNumber)
        .first<Record<string, unknown>>();
      if (!r) return null;
      return {
        docKind: String(r.doc_kind),
        docNumber: String(r.doc_number),
        companyId: r.company_id === null || r.company_id === undefined ? null : Number(r.company_id),
        docVersion: r.doc_version === null || r.doc_version === undefined ? null : String(r.doc_version),
        printedById: Number(r.printed_by),
        printedByName: String(r.printed_by_name ?? ""),
        printedAt: String(r.printed_at),
        sizeBytes: Number(r.size_bytes) || 0,
        showsCost: r.shows_cost === true || Number(r.shows_cost) === 1,
      };
    },
    async bytes(meta) {
      const o = await env.POD_BUCKET.get(keyOf(meta));
      return o ? new Uint8Array(await o.arrayBuffer()) : null;
    },
  };
}

/** The document by number, opened through its own route as this same person (their headers carried over). */
function opener(c: Context<HonoEnv>): (number: string) => ReturnType<typeof openForPdf> {
  const call = sameCaller(c as unknown as Context<{ Bindings: Env }>);
  const user = c.get("user");
  const deps: GetDocumentDeps = {
    link: (p) => p,
    read: async (path, query) => {
      const v = await readThrough((target) => call("GET", target, null), async () => user, path, query);
      return v.ok ? { ok: true, status: v.status, value: v.value } : { ok: false, status: v.status, message: v.message, note: v.note };
    },
    readRaw: async () => ({ status: 404, value: null }),
    printout: async () => ({ status: 404, contentType: "", body: new Uint8Array() }),
    fetchFile: async () => ({ status: 404, contentType: "", body: new Uint8Array() }),
  };
  return (number) => openForPdf(deps, number);
}

app.post("/", async (c) => {
  // Only the screen keeps copies: a connector token may never plant a PDF.
  if ((c.req.header("authorization") ?? "").toLowerCase().startsWith(`bearer ${MCP_TOKEN_PREFIX}`)) return c.json({ error: "Not through the AI connector." }, 403);
  const number = c.req.query("number") ?? "";
  const len = Number(c.req.header("content-length") ?? "0");
  if (len > PDF_COPY_MAX_BYTES) return c.json({ error: "The PDF is over 15 MB." }, 413);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const user = c.get("user");
  const r = await acceptPdfCopy({
    store: engineStore(c.env),
    open: opener(c),
    number,
    bytes,
    person: { id: user.id, name: user.name || user.email },
    companyId: c.get("companyId") ?? null,
    showsCost: c.req.query("cost") === "1",
    now: new Date(),
  });
  return r.ok ? c.json({ kept: true, number: r.meta.docNumber }, 201) : c.json({ error: r.reason }, r.status as 400);
});

app.get("/file", async (c) => {
  const user = c.get("user");
  const r = await servePdfCopy({
    store: engineStore(c.env),
    open: opener(c),
    number: c.req.query("number") ?? "",
    sight: { finance: isFinanceViewer(user), productCost: isProductCostViewer(user) },
    allowedCompanyIds: c.get("allowedCompanyIds") ?? null,
  });
  if (!r.ok) return c.json({ error: r.reason, none: !!r.none }, r.status as 404);
  const meta = { number: r.meta.docNumber, kind: r.meta.docKind, printedAt: r.meta.printedAt, printedBy: r.meta.printedByName, current: r.current, notice: r.notice };
  return new Response(r.bytes, {
    status: 200,
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${r.meta.docNumber}.pdf"`, "x-doc-pdf-meta": encodeURIComponent(JSON.stringify(meta)), "cache-control": "no-store" },
  });
});

export default app;
