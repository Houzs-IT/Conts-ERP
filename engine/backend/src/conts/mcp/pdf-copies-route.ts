// Conts only (Dream Crafter AI Connector), PDF option (c): the engine's door to the printed-PDF copies (./pdf-copies.ts).
//
//   POST /api/doc-pdfs?number=<doc number>&version=<updated_at drawn from>   body: the PDF the screen just printed /
//        saved / previewed. Kept as that document's latest copy when the signed-in person may open the document
//        through its own route AND edit it (the gate its Print button sits behind), the version is not newer than
//        the server's, and the PDF carries the number (./pdf-copies.ts). The screen sends it in the background and
//        ignores the answer (frontend src/lib/printedPdfArchive.ts). Each kept copy is audited.
//   GET  /api/doc-pdfs/file?number=<doc number>         the latest copy, for a person who may open the document now,
//        in a company they hold, and (when the copy may show cost) who sees cost. Meta in x-doc-pdf-meta.
//
// Storage: the row in public.mcp_doc_pdf_copies (migrations-pg/0476) and the bytes in the POD_BUCKET R2 bucket under
// doc-pdfs/<kind>/<number>/<printed at>.pdf. A new copy is written first, the row then points at it, and only then is
// the previous object deleted: a failed upload leaves the previous copy whole. Only the latest copy is kept.
import { Hono, type Context } from "hono";
import type { Env } from "../../types";
import type { AuthUser } from "../../services/auth";
import { isFinanceViewer, isProductCostViewer } from "../../services/pmsAccess";
import { writeAudit } from "../../services/audit";
import { contsPersonMay } from "./write-conts/adapter";
import { WRITE_CATALOG } from "./write-conts/catalog.generated";
import { openForPdf, type GetDocumentDeps } from "./documents";
import { sameCaller } from "./inprocess";
import { acceptPdfCopy, servePdfCopy, PDF_COPY_MAX_BYTES, type PdfCopyMeta, type PdfCopyStore } from "./pdf-copies";
import { readThrough } from "./routes";
import { MCP_TOKEN_PREFIX } from "./store";

type HonoEnv = { Bindings: Env; Variables: { user: AuthUser; companyId?: number; allowedCompanyIds?: number[] } };
const app = new Hono<HonoEnv>();

const keyOf = (m: Pick<PdfCopyMeta, "docKind" | "docNumber" | "printedAt">): string =>
  `doc-pdfs/${m.docKind}/${m.docNumber}/${m.printedAt.replace(/[^0-9TZ]/g, "")}.pdf`;

export function engineStore(env: Env): PdfCopyStore {
  const rowKeys = new Map<string, string>();
  return {
    async put(meta, bytes) {
      const before = await env.DB.prepare(`SELECT r2_key FROM mcp_doc_pdf_copies WHERE doc_kind = ? AND doc_number = ?`).bind(meta.docKind, meta.docNumber).first<{ r2_key: string }>();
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
      if (before?.r2_key && before.r2_key !== keyOf(meta)) await env.POD_BUCKET.delete(before.r2_key).catch(() => undefined);
    },
    async meta(docKind, docNumber) {
      const r = await env.DB.prepare(
        `SELECT doc_kind, doc_number, company_id, doc_version, printed_by, printed_by_name, printed_at, size_bytes, shows_cost, r2_key FROM mcp_doc_pdf_copies WHERE doc_kind = ? AND doc_number = ?`,
      )
        .bind(docKind, docNumber)
        .first<Record<string, unknown>>();
      if (!r) return null;
      const meta = {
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
      rowKeys.set(`${meta.docKind}/${meta.docNumber}`, String(r.r2_key));
      return meta;
    },
    async bytes(meta) {
      const key = rowKeys.get(`${meta.docKind}/${meta.docNumber}`) ?? keyOf(meta);
      const o = await env.POD_BUCKET.get(key);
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

/** The body, read up to `max` bytes; null when it is larger (a missing or false content-length cannot get past). */
export async function readCapped(req: Request, max: number): Promise<Uint8Array | null> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > max) return null;
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** The edit route of each kept document type: its gates are the ones the Print button sits behind on the screen. */
const EDIT_ROUTE: Readonly<Record<string, string>> = {
  sales_order: "PATCH /api/scm/mfg-sales-orders/:docNo",
  purchase_order: "PATCH /api/scm/mfg-purchase-orders/:id",
  sales_invoice: "PATCH /api/scm/sales-invoices/:id",
  delivery_order: "PATCH /api/scm/delivery-orders-mfg/:id",
  grn: "PATCH /api/scm/grns/:id",
  purchase_invoice: "PATCH /api/scm/purchase-invoices/:id",
};

export function mayPrintKind(user: AuthUser, kind: string): boolean {
  const key = EDIT_ROUTE[kind] as string | undefined;
  const e = key ? WRITE_CATALOG.find((x) => `${x.method} ${x.path}` === key) : undefined;
  return !!e && contsPersonMay(user, e.gates);
}

app.post("/", async (c) => {
  // Only the screen keeps copies: a connector token may never plant a PDF.
  if ((c.req.header("authorization") ?? "").toLowerCase().startsWith(`bearer ${MCP_TOKEN_PREFIX}`)) return c.json({ error: "Not through the AI connector." }, 403);
  const number = c.req.query("number") ?? "";
  const bytes = await readCapped(c.req.raw, PDF_COPY_MAX_BYTES);
  if (!bytes) return c.json({ error: "The PDF is over 15 MB." }, 413);
  const user = c.get("user");
  const version = (c.req.query("version") ?? "").trim();
  const r = await acceptPdfCopy({
    store: engineStore(c.env),
    open: opener(c),
    mayPrint: (kind) => mayPrintKind(user, kind),
    number,
    bytes,
    renderedVersion: version && !Number.isNaN(Date.parse(version)) ? version.slice(0, 40) : null,
    person: { id: user.id, name: user.name || user.email },
    companyId: c.get("companyId") ?? null,
    now: new Date(),
    audit: async (meta) => {
      await writeAudit(c.env, {
        action: "doc_pdf.kept",
        entityType: meta.docKind,
        entityId: meta.docNumber,
        summary: `Printed PDF of ${meta.docNumber} kept for the AI connector (${Math.max(1, Math.round(meta.sizeBytes / 1024))} KB)`,
        meta: { docVersion: meta.docVersion, companyId: meta.companyId, sizeBytes: meta.sizeBytes, showsCost: meta.showsCost },
        actorId: user.id,
        actorEmail: user.email,
      }).catch(() => undefined);
    },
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
