import { Hono, type Context } from "hono";
import type { Env } from "../types";
import { requirePageAccess, requirePermission } from "../middleware/auth";
import { activeCompanySql } from "../scm/lib/companyScope";
import { todayMyt } from "../scm/lib/my-time";
import { hasPermission } from "../services/permissions";
import type { Db, DbStmt } from "../services/renovation/load";
import { cleanDesignNote } from "../services/renovation/records";
import {
  DESIGN_OVERRIDE_PERMISSION, amendmentNeedsApproval, amendmentState, cleanAmendmentDays, cleanReason, cleanRemark, designKindOf, remarkFileName, remarkStmt,
  type RemarkFileIn,
} from "../services/renovation/designAmendments";
import { tickShopDrawings } from "./renovationBeta";

type Ctx = Context<{ Bindings: Env }>;
const app = new Hono<{ Bindings: Env }>();

const db = (c: Ctx): Db => c.env.DB as unknown as Db;
const userId = (c: Ctx): number => Number(c.get("user").id);
const body = async (c: Ctx): Promise<Record<string, unknown>> => c.req.json<Record<string, unknown>>().catch(() => ({}));
const TS = (col: string): string => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

function parseId(raw: string | undefined | null): number | null {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function canOverride(c: Ctx): boolean {
  return hasPermission(c.get("user").permissions_set, DESIGN_OVERRIDE_PERMISSION);
}

async function projectCompany(c: Ctx, id: number): Promise<number | null> {
  const project = await db(c).prepare(`SELECT company_id::int AS company_id FROM projects WHERE id = ? AND project_kind = 'renovation'${activeCompanySql(c, "company_id")}`)
    .bind(id).first<{ company_id: number }>();
  return project ? Number(project.company_id) : null;
}

async function personMissing(c: Ctx, companyId: number, personId: number | null): Promise<boolean> {
  if (personId == null) return false;
  const person = await db(c).prepare(`SELECT 1 AS ok FROM project_people WHERE id = ? AND company_id = ?`).bind(personId, companyId).first<{ ok: number }>();
  return !person;
}

function activityStmt(c: Ctx, projectId: number, companyId: number, action: string, to: string | null, note: string | null): DbStmt {
  return db(c).prepare(`INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id) VALUES (?, ?, NULL, ?, ?, ?, ?)`)
    .bind(projectId, action, to, note, userId(c), companyId);
}

app.post("/projects/:id/amendments", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const input = await body(c);
  const cleaned = cleanDesignNote(input, todayMyt());
  if (!cleaned.ok) return c.json(cleaned, 400);
  const days = cleanAmendmentDays(input.days);
  if (!days.ok) return c.json({ error: days.error, message: days.message }, 400);
  const amendment = cleaned.value;
  const kind = designKindOf(amendment.kind);
  if (!kind) return c.json({ error: "kind_invalid", message: "An amendment belongs to the 3D or the 2D." }, 400);
  if (await personMissing(c, co, amendment.requestedByPersonId)) return c.json({ error: "person_not_found", message: "Pick the person from the list." }, 400);
  const state = await amendmentState(db(c), id, kind);
  const label = kind.toUpperCase();
  if (amendmentNeedsApproval(state.open, state.total) && !canOverride(c)) {
    const row = await db(c).prepare(
      `INSERT INTO project_design_amendment_requests (project_id, company_id, kind, noted_on, requested_by_person_id, requested_by_text, note, days, created_by)
       VALUES (?, ?, ?, ?::date, ?, ?, ?, ?, ?) RETURNING id::int AS id`,
    ).bind(id, co, kind, amendment.notedOn, amendment.requestedByPersonId, amendment.requestedByText, amendment.note, days.value, userId(c)).first<{ id: number }>();
    await db(c).batch!([
      activityStmt(c, id, co, "beta_amendment_requested", label, amendment.note),
      remarkStmt(db(c), id, co, kind, "request", `Amendment requested, waiting for approval: ${amendment.note}`, userId(c)),
    ]);
    return c.json({ status: "requested", requestId: row?.id }, 202);
  }
  const row = await db(c).prepare(
    `INSERT INTO project_design_notes (project_id, company_id, kind, noted_on, requested_by_person_id, requested_by_text, note, created_by)
     VALUES (?, ?, ?, ?::date, ?, ?, ?, ?) RETURNING id::int AS id`,
  ).bind(id, co, kind, amendment.notedOn, amendment.requestedByPersonId, amendment.requestedByText, amendment.note, userId(c)).first<{ id: number }>();
  await db(c).batch!([
    ...(row && days.value != null ? [db(c).prepare(`INSERT INTO project_beta_note_days (note_id, days) VALUES (?, ?)`).bind(row.id, days.value)] : []),
    activityStmt(c, id, co, "beta_amendment_opened", label, amendment.note),
    remarkStmt(db(c), id, co, kind, "amendment", `Amendment ${state.total + 1} opened: ${amendment.note}`, userId(c)),
  ]);
  return c.json({ status: "opened", noteId: row?.id }, 201);
});

app.get("/projects/:id/amendment-requests", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  if ((await projectCompany(c, id)) == null) return c.json({ error: "not_found" }, 404);
  const found = await db(c).prepare(
    `SELECT q.id::int AS id, q.kind, q.noted_on::text AS "notedOn", q.note, coalesce(pp.name, q.requested_by_text) AS "requestedBy",
            u.name AS "createdByName", ${TS("q.created_at")} AS "createdAt"
       FROM project_design_amendment_requests q
       LEFT JOIN project_people pp ON pp.id = q.requested_by_person_id LEFT JOIN users u ON u.id = q.created_by
      WHERE q.project_id = ? AND q.status = 'pending' ORDER BY q.created_at`,
  ).bind(id).all();
  return c.json({ requests: found.results ?? [] });
});

interface ClaimedRequest {
  id: number; project_id: number; company_id: number; kind: string; noted_on: string; requested_by_person_id: number | null;
  requested_by_text: string | null; note: string; days: number | null; created_by: number | null;
}

const CLAIM_SQL = (c: Ctx): string =>
  `UPDATE project_design_amendment_requests q SET status = ?, decision_reason = ?, decided_by = ?, decided_at = now()
     FROM projects p
    WHERE q.id = ? AND q.status = 'pending' AND p.id = q.project_id AND p.project_kind = 'renovation'${activeCompanySql(c, "p.company_id")}
    RETURNING q.id::int AS id, q.project_id::int AS project_id, q.company_id::int AS company_id, q.kind, q.noted_on::text AS noted_on,
              q.requested_by_person_id::int AS requested_by_person_id, q.requested_by_text, q.note, q.days::int AS days, q.created_by::int AS created_by`;

async function claimRequest(c: Ctx, requestId: number, status: "approved" | "rejected", reason: string | null): Promise<ClaimedRequest | null> {
  return db(c).prepare(CLAIM_SQL(c)).bind(status, reason, userId(c), requestId).first<ClaimedRequest>();
}

app.post("/amendment-requests/:requestId/approve", requirePermission(DESIGN_OVERRIDE_PERMISSION), async (c) => {
  const requestId = parseId(c.req.param("requestId"));
  if (!requestId) return c.json({ error: "invalid_id" }, 400);
  const approved = await db(c).prepare(
    `WITH r AS (${CLAIM_SQL(c)}),
          n AS (INSERT INTO project_design_notes (project_id, company_id, kind, noted_on, requested_by_person_id, requested_by_text, note, created_by)
                SELECT project_id, company_id, kind, noted_on::date, requested_by_person_id, requested_by_text, note, created_by FROM r
                RETURNING id::int AS note_id),
          d AS (INSERT INTO project_beta_note_days (note_id, days) SELECT n.note_id, r.days FROM n, r WHERE r.days IS NOT NULL)
     SELECT r.*, n.note_id FROM r, n`,
  ).bind("approved", null, userId(c), requestId).first<ClaimedRequest & { note_id: number }>();
  if (!approved) return c.json({ error: "not_pending", message: "This request was already decided, or is not on this company." }, 409);
  await db(c).batch!([
    db(c).prepare(`UPDATE project_design_amendment_requests SET note_id = ? WHERE id = ?`).bind(approved.note_id, approved.id),
    activityStmt(c, approved.project_id, approved.company_id, "beta_amendment_request_approved", approved.kind.toUpperCase(), approved.note),
    remarkStmt(db(c), approved.project_id, approved.company_id, approved.kind, "amendment", `Amendment request approved and opened: ${approved.note}`, userId(c)),
  ]);
  return c.json({ ok: true, noteId: approved.note_id });
});

app.post("/amendment-requests/:requestId/reject", requirePermission(DESIGN_OVERRIDE_PERMISSION), async (c) => {
  const requestId = parseId(c.req.param("requestId"));
  if (!requestId) return c.json({ error: "invalid_id" }, 400);
  const reason = cleanReason((await body(c)).reason);
  if (!reason.ok) return c.json({ error: reason.error, message: reason.message }, 400);
  const rejected = await claimRequest(c, requestId, "rejected", reason.value);
  if (!rejected) return c.json({ error: "not_pending", message: "This request was already decided, or is not on this company." }, 409);
  await db(c).batch!([
    activityStmt(c, rejected.project_id, rejected.company_id, "beta_amendment_request_rejected", rejected.kind.toUpperCase(), reason.value),
    remarkStmt(db(c), rejected.project_id, rejected.company_id, rejected.kind, "request", `Amendment request rejected. Reason: ${reason.value}`, userId(c)),
  ]);
  return c.json({ ok: true });
});

app.post("/projects/:id/design/:kind/skip", requirePermission(DESIGN_OVERRIDE_PERMISSION), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const kind = designKindOf(c.req.param("kind"));
  if (!kind) return c.json({ error: "kind_invalid", message: "Only the 3D or the 2D can be skipped." }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const reason = cleanReason((await body(c)).reason);
  if (!reason.ok) return c.json({ error: reason.error, message: reason.message }, 400);
  const today = todayMyt();
  // The tick runs first and repeats safely, so a failure leaves no skip behind (same order as Record approval).
  if (kind === "2d") await tickShopDrawings(c, id);
  const column = kind === "3d" ? "skipped_3d_on" : "skipped_2d_on";
  await db(c).batch!([
    db(c).prepare(
      `INSERT INTO project_beta_design (project_id, company_id, ${column}, updated_by, updated_at) VALUES (?, ?, ?::date, ?, now())
       ON CONFLICT (project_id) DO UPDATE SET ${column} = excluded.${column}, updated_by = excluded.updated_by, updated_at = now()`,
    ).bind(id, co, today, userId(c)),
    activityStmt(c, id, co, "beta_design_skipped", kind.toUpperCase(), reason.value),
    remarkStmt(db(c), id, co, kind, "skip", `${kind.toUpperCase()} marked done without the client. Reason: ${reason.value}`, userId(c)),
  ]);
  return c.json({ ok: true, skippedOn: today });
});

app.get("/projects/:id/design-remarks", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const kind = designKindOf(c.req.query("kind"));
  if (!kind) return c.json({ error: "kind_invalid", message: "Say 3d or 2d." }, 400);
  if ((await projectCompany(c, id)) == null) return c.json({ error: "not_found" }, 404);
  const found = await db(c).prepare(
    `SELECT m.id::int AS id, m.source, m.body, u.name AS "byName", ${TS("m.created_at")} AS "createdAt",
            coalesce((SELECT json_agg(json_build_object('id', f.id::int, 'name', f.file_name, 'sizeBytes', f.size_bytes) ORDER BY f.id)
                        FROM project_design_remark_files f WHERE f.remark_id = m.id), '[]'::json) AS files
       FROM project_design_remarks m LEFT JOIN users u ON u.id = m.created_by
      WHERE m.project_id = ? AND m.kind = ? ORDER BY m.created_at DESC, m.id DESC LIMIT 500`,
  ).bind(id, kind).all();
  return c.json({ remarks: found.results ?? [] });
});

app.post("/projects/:id/design-remarks", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const form = await c.req.parseBody({ all: true }).catch(() => null);
  if (!form) return c.json({ error: "form_invalid", message: "Send the remark as a form." }, 400);
  const kind = designKindOf(form.kind);
  if (!kind) return c.json({ error: "kind_invalid", message: "A remark belongs to the 3D or the 2D." }, 400);
  const files = [form.file].flat().filter((x): x is File => x instanceof File);
  const meta: RemarkFileIn[] = files.map((pdf) => ({ name: remarkFileName(pdf.name), type: pdf.type, size: pdf.size }));
  const remarkInput = cleanRemark(form.text, meta);
  if (!remarkInput.ok) return c.json({ error: remarkInput.error, message: remarkInput.message }, remarkInput.error === "too_large" ? 413 : 400);
  const stored: Array<{ key: string; name: string; size: number }> = [];
  for (const pdf of files) {
    const key = `renovation/${id}/remark-${kind}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.pdf`;
    await c.env.POD_BUCKET.put(key, await pdf.arrayBuffer(), { httpMetadata: { contentType: "application/pdf" } });
    stored.push({ key, name: remarkFileName(pdf.name), size: pdf.size });
  }
  const remark = await remarkStmt(db(c), id, co, kind, "remark", remarkInput.value.body, userId(c)).first<{ id: number }>();
  const remarkId = remark?.id ?? null;
  if (remarkId == null) return c.json({ error: "remark_not_saved", message: "The remark was not saved. Try again." }, 500);
  if (stored.length > 0) {
    await db(c).batch!(stored.map((saved) => db(c).prepare(
      `INSERT INTO project_design_remark_files (remark_id, r2_key, file_name, size_bytes) VALUES (?, ?, ?, ?)`,
    ).bind(remarkId, saved.key, saved.name, saved.size)));
  }
  return c.json({ id: remarkId }, 201);
});

app.get("/design-remark-files/:fileId", requirePageAccess("projects.list"), async (c) => {
  const fileId = parseId(c.req.param("fileId"));
  if (!fileId) return c.json({ error: "invalid_id" }, 400);
  const remarkFile = await db(c).prepare(
    `SELECT f.r2_key, f.file_name FROM project_design_remark_files f JOIN project_design_remarks m ON m.id = f.remark_id
       JOIN projects p ON p.id = m.project_id
      WHERE f.id = ? AND p.project_kind = 'renovation'${activeCompanySql(c, "p.company_id")}`,
  ).bind(fileId).first<{ r2_key: string; file_name: string }>();
  if (!remarkFile) return c.json({ error: "not_found" }, 404);
  const r2Object = await c.env.POD_BUCKET.get(remarkFile.r2_key);
  if (!r2Object) return c.json({ error: "not_found" }, 404);
  const headers = new Headers({ "content-type": "application/pdf", "cache-control": "private, max-age=3600" });
  headers.set("content-disposition", `inline; filename="${remarkFile.file_name.replace(/"/g, "")}"`);
  return new Response(r2Object.body, { headers });
});

export default app;
