/* Beta renovation project workspace, bundle A (owner, 23 Oct 2026; plan
   docs/superpowers/plans/2026-10-23-beta-project-workspace.md section 9). Mounted at /api/beta after the auth gate.
   The global auth gate runs first. Every project, defect and design-file route is scoped to the active company (404 otherwise), and
   every write adds a project_activity row (action beta_*) that the existing timeline reads. Section 10 of the plan
   (Home, Projects and Calendar) adds the board read and the design, appointment and calendar entry writes at the end. */

import { pendingVariants } from "../services/renovation/variantPending";
import { eventTypeKnown, listWorkTypes } from "../services/renovation/workTypes";
import { Hono, type Context } from "hono";
import { TRANSIENT_CONN_RE } from "../db/retryingSql";
import type { Env } from "../types";
import type { AuthUser } from "../services/auth";
import { requirePageAccess, requirePermission } from "../middleware/auth";
import { activeCompanySql, requireActiveCompanyId } from "../scm/lib/companyScope";
import { todayMyt } from "../scm/lib/my-time";
import { builtinPosOf, poDrawings, projectDrawings, recordDrawingAmendments } from "../services/renovation/betaBuiltinPo";
import { financeHiddenForUser, isProductCostViewer } from "../services/pmsAccess";
import { keepVisiblePos, loadCategoryScope, type CategoryScope } from "../services/categoryAccess";
import { setChecklistStatus } from "../services/projects";
import { calendarMePersonIds } from "../services/renovation/calendarItems";
import { syncPeopleFromUsers } from "../services/renovation/peopleSync";
import { teamPersonIds, teamProjectSql, teamStaffIds } from "../services/renovation/teamScope";
import { hasPermission } from "../services/permissions";
import { isMissingRelation, loadProjectRows, loadRenovationFacts, type Db, type DbStmt } from "../services/renovation/load";
import { PROJECT_SO_SQL, projectPayments, type ProjectSoRow } from "../services/renovation/projectPayments";
import { writeCachedStage } from "../services/renovation/contractSync";
import {
  BETA_DEFAULT_2D_DAYS, BETA_DEFAULT_3D_DAYS, cleanBetaReminder, cleanBetaSettings, cleanDefectFixed, cleanDefectRedo, cleanDefectReport,
  cleanDesignApproval, cleanDesignSent, defectMoveRefusal, designLabel, type BetaPayments, type DefectMove,
} from "../services/renovation/beta";
import {
  BETA_AMENDMENT_DAYS, boardPersonOf, bookingPeopleOf, buildBoardProject, cleanBetaAppointment, cleanBetaDesign, cleanBetaEvent, cleanBetaEventPatch, cleanBoardRange, cleanNoteDays,
  designChangeNote, designPersonIds, groupByProject, isAppointmentKind, paymentLabel,
  type BetaDesignPatch, type BetaEventPatch, type BoardAppointmentRow, type BoardFileRow, type BoardNoteRow, type BoardPayment, type BoardPersonRow, type BoardProjectRow,
  type BoardReviewRow,
} from "../services/renovation/betaBoard";
import { loadClientItems, loadProjectPoLines, loadProjectVos } from "../services/renovation/betaVoPo";
import { bindSupplier, cleanLinePlan, contractLineOf, lineSupplierState, loadLineCalculationSources, loadPieceCoverage, loadProjectLines, notRawMaterials, projectLine, saveLinePlan, saveLinePlans, saveLineSupplier, supplierBinding, withoutCost } from "../services/renovation/betaLines";
import { patchContract } from "../scm/lib/renovation-so";
import { inRenoTx, RenoError, sqlFor } from "../scm/lib/renovation-db";
import { calculateLine, readLineCalculationRequest, type LineCalculation } from "../scm/lib/material-calculation";
import { saveMaterialsAndFollow } from "../scm/lib/renovation-line-materials";
import { readPaintMeasureQuery, suggestPaint, type PaintCalculation } from "../scm/lib/paint-tins";
import { loadLinePaints, loadPaintCatalog, loadPaintingCodes, planPaintSave } from "../services/renovation/paintLines";
import { issueMaterials } from "../scm/lib/renovation-production-stock";
import { getSupabaseService } from "../db/supabase";
import { LINK_DAYS, signClientLink } from "../services/renovation/betaClientLink";
import {
  betaCategory, cleanAssignee, cleanDefectPatch, defectPatchNote, isImageName, money, sortDeliveries, uniqueAreas,
  type DefectPatch, type DeliveryLine, type DeliveryType, type SiteDelivery, type SitePhoto,
} from "../services/renovation/betaSite";
import {
  MEDIA_ACTION, cleanMediaList, mediaKindOf, mediaRowsJson, metaOf, parseTarget, sortPhotos, targetCode,
  type MediaItemIn, type ProjectPhoto,
} from "../services/renovation/betaMedia";
import { projectDocSql } from "../services/renovation/documents";
import { HANDOVER_NOT_READY, itemFailRefusal } from "../services/renovation/handoverChecks";
import { chainTimeline, statusWords } from "../services/renovation/betaTimelineChain";
import { datedAt, plainEntry, readProjectTimeline, taskCodeLabel, timelineNotesReady, type TimelineCategory, type TimelineDoc, type TimelineEntry } from "../services/renovation/timeline";
import { docFlowColumnsReady } from "../scm/routes/renovation-doc-flow";
import { attachmentsReady, linkedFilesFor, listFilesFor, orderLineFiles, podFilesFor, textArray, type DocFile } from "../scm/lib/doc-attachments";
import { brandVisibleSql, loadBrandSide } from "../services/projectBrandScope";
import { DESIGN_OVERRIDE_PERMISSION, cleanReason, designKindOf, remarkStmt } from "../services/renovation/designAmendments";

type Ctx = Context<{ Bindings: Env }>;

/** Selling prices and the customer's payments on a project: whoever may see project money, and a salesperson, who quotes
    and collects them (owner, 27 Nov 2026: sales never see costs, but they see what they sell). */
function sellingMoneyVisible(user: AuthUser | undefined): boolean {
  if (!financeHiddenForUser(user)) return true;
  return (user?.page_access["scm.sales"] ?? "none") !== "none";
}

const app = new Hono<{ Bindings: Env }>();

const db = (c: Ctx): Db => c.env.DB as unknown as Db;
const userId = (c: Ctx): number => Number(c.get("user")?.id ?? 0);
const coSql = (c: Ctx, col = "company_id"): string => activeCompanySql(c, col);
/** The caller's product category access (null: every category), read per request so a change made on the Conts side applies at once. */
const categoryScope = (c: Ctx): Promise<CategoryScope | null> => loadCategoryScope(db(c), c.get("user"));
const body = async (c: Ctx): Promise<Record<string, unknown>> => (await c.req.json<Record<string, unknown>>().catch(() => ({}))) ?? {};

function parseId(x: string | undefined | null): number | null {
  const n = Number(x);
  return Number.isInteger(n) && n > 0 ? n : null;
}


async function projectCompany(c: Ctx, id: number): Promise<number | null> {
  const r = await db(c).prepare(`SELECT company_id::int AS company_id FROM projects WHERE id = ? AND project_kind = 'renovation'${coSql(c)}`).bind(id).first<{ company_id: number }>();
  return r ? Number(r.company_id) : null;
}

/** The project_activity insert of `logActivity` in routes/renovation.ts, as a statement (to run alone or inside a batch). */
function activityStmt(c: Ctx, projectId: number, companyId: number, action: string, from: string | null, to: string | null, note: string | null): DbStmt {
  return db(c).prepare(`INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(projectId, action, from, to, note, userId(c), companyId);
}

interface DefectRow {
  id: number; project_id: number; company_id: number; fixed_at: string | null; closed_at: string | null; item_description: string | null;
}

/** A defect of a renovation project in the active company (a closed one still reads; an archived one does not). */
async function defectOf(c: Ctx, defectId: number): Promise<DefectRow | null> {
  return db(c).prepare(
    `SELECT d.id::int AS id, d.project_id::int AS project_id, p.company_id::int AS company_id, d.fixed_at::text AS fixed_at, d.closed_at::text AS closed_at,
            d.item_description
       FROM project_defects d JOIN projects p ON p.id = d.project_id
      WHERE d.id = ? AND d.archived_at IS NULL AND p.project_kind = 'renovation'${coSql(c, "p.company_id")}`,
  ).bind(defectId).first<DefectRow>();
}

interface DesignFileRow { id: number; project_id: number; company_id: number; kind: string; version: number }

async function designFileOf(c: Ctx, fileId: number): Promise<DesignFileRow | null> {
  return db(c).prepare(
    `SELECT f.id::int AS id, f.project_id::int AS project_id, p.company_id::int AS company_id, f.kind, f.version::int AS version
       FROM project_design_files f JOIN projects p ON p.id = f.project_id
      WHERE f.id = ? AND p.project_kind = 'renovation'${coSql(c, "p.company_id")}`,
  ).bind(fileId).first<DesignFileRow>();
}

// ── Workspace ────────────────────────────────────────────────────────────

const TS = (col: string): string => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

async function paymentsFor(c: Ctx, projectId: number, companyId: number): Promise<BetaPayments> {
  if (!sellingMoneyVisible(c.get("user"))) return { state: "hidden" };
  try {
    const so = await db(c).prepare(PROJECT_SO_SQL("so.project_id = ?")).bind(projectId, companyId).first<ProjectSoRow>();
    if (!so) return { state: "none" };
    return (await projectPayments(db(c), companyId, [so])).get(projectId) ?? { state: "none" };
  } catch (e) {
    // Only an environment whose billing tables are not there yet reads as "no payments"; any other failure surfaces.
    if (isMissingRelation(e)) return { state: "none" };
    throw e;
  }
}

app.get("/projects/:id/workspace", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  try {
    // Four independent reads, sent together.
    const [settings, reviews, defects, payments] = await Promise.all([
      db(c).prepare(`SELECT design_3d_days::int AS d3, design_2d_days::int AS d2 FROM project_beta_settings WHERE company_id = ?`)
        .bind(co).first<{ d3: number; d2: number }>(),
      db(c).prepare(
        `SELECT file_id::int AS file_id, sent_on::text AS sent_on, resent_on::text AS resent_on, due_on::text AS due_on, approved_on::text AS approved_on, approved_by_name, approval_note
           FROM project_design_file_reviews WHERE project_id = ? ORDER BY file_id`,
      ).bind(id).all<{ file_id: number; sent_on: string | null; resent_on: string | null; due_on: string | null; approved_on: string | null; approved_by_name: string | null; approval_note: string | null }>(),
      db(c).prepare(
        `SELECT d.id::int AS id, d.phase, d.location, d.item_description, d.trade, d.due_date::text AS due_date, d.reported_at, u.name AS reported_by_name,
                d.photo_r2_key, d.after_photo_r2_key, ${TS("d.fixed_at")} AS fixed_at, ${TS("d.closed_at")} AS closed_at, d.redo_count::int AS redo_count
           FROM project_defects d LEFT JOIN users u ON u.id = d.reported_by
          WHERE d.project_id = ? AND d.archived_at IS NULL ORDER BY d.id`,
      ).bind(id).all<{
        id: number; phase: string; location: string | null; item_description: string | null; trade: string | null; due_date: string | null; reported_at: string | null;
        reported_by_name: string | null; photo_r2_key: string | null; after_photo_r2_key: string | null; fixed_at: string | null; closed_at: string | null; redo_count: number;
      }>(),
      paymentsFor(c, id, co),
    ]);
    return c.json({
      settings: { design3dDays: settings?.d3 ?? BETA_DEFAULT_3D_DAYS, design2dDays: settings?.d2 ?? BETA_DEFAULT_2D_DAYS },
      reviews: (reviews.results ?? []).map((r) => ({
        fileId: r.file_id, sentOn: r.sent_on, resentOn: r.resent_on, dueOn: r.due_on, approvedOn: r.approved_on, approvedByName: r.approved_by_name, approvalNote: r.approval_note,
      })),
      defects: (defects.results ?? []).map((d) => ({
        id: d.id, phase: d.phase, location: d.location, description: d.item_description, trade: d.trade, dueDate: d.due_date, reportedAt: d.reported_at,
        reportedByName: d.reported_by_name, photoKey: d.photo_r2_key, afterPhotoKey: d.after_photo_r2_key, fixedAt: d.fixed_at, closedAt: d.closed_at,
        redoCount: d.redo_count,
      })),
      payments,
    });
  } catch (e) {
    console.error("[renovation-beta] workspace read failed", e);
    return c.json({ error: "renovation_read_failed", message: "The workspace could not be read. Try again.", detail: readDetail(e) }, readStatus(e));
  }
});

// ── Settings ─────────────────────────────────────────────────────────────

app.put("/settings", requirePageAccess("projects.maintenance", "full"), async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const v = cleanBetaSettings(await body(c));
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  await db(c).prepare(
    `INSERT INTO project_beta_settings (company_id, design_3d_days, design_2d_days, updated_by, updated_at) VALUES (?, ?, ?, ?, now())
     ON CONFLICT (company_id) DO UPDATE SET design_3d_days = excluded.design_3d_days, design_2d_days = excluded.design_2d_days,
                                            updated_by = excluded.updated_by, updated_at = now()`,
  ).bind(co.companyId, v.value.design3dDays, v.value.design2dDays, userId(c)).run();
  return c.json({ ok: true });
});

// ── Defects ──────────────────────────────────────────────────────────────

app.post("/projects/:id/defects", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const raw = await body(c);
  const v = cleanDefectReport(raw, id);
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  const { location, description, trade, dueDate, photoKey } = v.value;
  const who = cleanAssignee(raw);
  if (!who.ok) return c.json({ error: who.error, message: who.message }, 400);
  const named = await companyPeople(c, co, who.value == null ? [] : [who.value]);
  if (!named) return c.json(PERSON_REFUSAL, 400);
  const reportNote = [location, trade, who.value == null ? null : `to fix: ${named.get(who.value) ?? "someone"}`].filter(Boolean).join(", ") || null;
  // The second and later photos or videos of the problem (the first is the defect's own photo, which the project page shows).
  const extra = cleanMediaList(raw.media, id, { area: location });
  if (!extra.ok) return c.json({ error: extra.error, message: extra.message }, 400);
  const more = extra.value.filter((m) => m.key !== photoKey);
  // From a handover check (migration 0296): the item it failed is marked Fail and keeps the defect's id, in the same statement.
  let checkItemId: number | null = null;
  if (raw.checkItemId != null && raw.checkItemId !== "") {
    checkItemId = parseId(String(raw.checkItemId));
    if (!checkItemId) return c.json({ error: "invalid_id", message: "That checklist item is not valid." }, 400);
    let item: { defect_id: number | null; completed_at: string | null } | null;
    try {
      item = await db(c).prepare(
        `SELECT i.defect_id::int AS defect_id, k.completed_at::text AS completed_at
           FROM project_handover_check_items i JOIN project_handover_checks k ON k.id = i.check_id WHERE i.id = ? AND k.project_id = ?`,
      ).bind(checkItemId, id).first<{ defect_id: number | null; completed_at: string | null }>();
    } catch (e) {
      if (isMissingRelation(e)) return c.json(HANDOVER_NOT_READY, 409);
      throw e;
    }
    if (!item) return c.json({ error: "not_found", message: "That checklist item is not on this project." }, 404);
    const refused = itemFailRefusal({ completedAt: item.completed_at }, { result: null, defectId: item.defect_id == null ? null : Number(item.defect_id) });
    if (refused) return c.json(refused, 409);
  }
  // With a check item the item row is locked first and the defect is inserted FROM that lock: when the item was linked
  // or its check finished meanwhile (double submit, two people), the lock finds no row and nothing at all is written.
  const fromCheck = checkItemId != null;
  const lock = fromCheck ? `lk AS (
       SELECT i.id FROM project_handover_check_items i JOIN project_handover_checks k ON k.id = i.check_id
        WHERE i.id = ?::bigint AND k.project_id = ?::bigint AND k.completed_at IS NULL AND i.defect_id IS NULL
          FOR UPDATE OF i, k),
     ` : "";
  const link = fromCheck ? `,
     l AS (
       UPDATE project_handover_check_items i SET result = 'fail', defect_id = d.id, checked_by = ?::bigint, checked_at = now()
         FROM d, lk WHERE i.id = lk.id)` : "";
  // Phase 'snag' so the handover rule (every snag closed first) counts it.
  // One statement: the defect and its activity row are written together or not at all.
  const row = await db(c).prepare(
    `WITH ${lock}d AS (
       INSERT INTO project_defects (project_id, phase, reported_by_role, item_description, photo_r2_key, reported_by, reported_at,
                                    resolved, stage_key, location, due_date, trade, company_id, assignee_person_id)
       SELECT ?::bigint, 'snag', 'supervisor', ?::text, ?::text, ?::bigint, to_char(timezone('UTC', now()), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 0, 'handover',
              ?::text, ?::date, ?::text, ?::bigint, ?::bigint${fromCheck ? " FROM lk" : ""}
       RETURNING id, project_id, company_id, item_description),
     a AS (
       INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
       SELECT d.project_id, 'beta_defect_reported', NULL, d.item_description, ?::text, ?::bigint, d.company_id FROM d),
     m AS (
       INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
       SELECT d.project_id, '${MEDIA_ACTION}', 'defect:' || d.id || ':before', x.key, x.meta, ?::bigint, d.company_id
         FROM d, jsonb_to_recordset(?::text::jsonb) AS x(key text, meta text))${link}
     SELECT id::int AS id FROM d`,
  ).bind(...(fromCheck ? [checkItemId, id] : []),
    id, description, photoKey, userId(c), location, dueDate, trade, co, who.value, reportNote, userId(c), userId(c), mediaRowsJson(more),
    ...(fromCheck ? [userId(c)] : []))
    .first<{ id: number }>();
  if (!row && fromCheck) return c.json({ error: "check_changed", message: "This checklist item was just changed by someone else, or its check was finished. Reload and look again." }, 409);
  if (!row) return c.json({ error: "defect_not_saved", message: "The problem could not be saved. Try again." }, 409);
  return c.json({ id: row.id }, 201);
});

/** The three moves of the repair loop share one shape: look the defect up, check the move, then one statement that
    runs the guarded update and writes its activity row together. */
async function moveDefect(c: Ctx, move: DefectMove): Promise<Response> {
  const defectId = parseId(c.req.param("defectId"));
  if (!defectId) return c.json({ error: "invalid_id" }, 400);
  const d = await defectOf(c, defectId);
  if (!d) return c.json({ error: "not_found" }, 404);
  const refused = defectMoveRefusal(move, { fixedAt: d.fixed_at, closedAt: d.closed_at });
  if (refused) return c.json(refused, 409);
  const raw = await body(c);
  const action = move === "fixed" ? "beta_defect_fixed" : move === "redo" ? "beta_defect_redo" : "beta_defect_closed";
  let update: string;
  let args: unknown[];
  let note: string | null = null;
  let afterMedia: MediaItemIn[] = [];
  if (move === "fixed") {
    const v = cleanDefectFixed(raw, d.project_id);
    if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
    const extra = cleanMediaList(raw.media, d.project_id);
    if (!extra.ok) return c.json({ error: extra.error, message: extra.message }, 400);
    afterMedia = extra.value.filter((m) => m.key !== v.value.afterPhotoKey);
    update = `UPDATE project_defects SET fixed_at = now(), fixed_by = ?, after_photo_r2_key = ? WHERE id = ? AND fixed_at IS NULL AND closed_at IS NULL`;
    args = [userId(c), v.value.afterPhotoKey, defectId];
  } else if (move === "redo") {
    const v = cleanDefectRedo(raw);
    if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
    note = v.value.note;
    update = `UPDATE project_defects SET fixed_at = NULL, fixed_by = NULL, after_photo_r2_key = NULL, redo_count = redo_count + 1
               WHERE id = ? AND fixed_at IS NOT NULL AND closed_at IS NULL`;
    args = [defectId];
  } else {
    update = `UPDATE project_defects SET closed_at = now(), closed_by = ?, resolved = 1 WHERE id = ? AND closed_at IS NULL`;
    args = [userId(c), defectId];
  }
  // The activity row is written from the rows the update really changed, so a lost race writes nothing and answers 409.
  const row = await db(c).prepare(
    `WITH u AS (${update} RETURNING id, item_description, redo_count),
          a AS (INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
                SELECT ?::bigint, ?::text, NULL, u.item_description, ?::text, ?::bigint, ?::bigint FROM u),
          m AS (INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
                SELECT ?::bigint, '${MEDIA_ACTION}', 'defect:' || u.id || ':after:' || coalesce(u.redo_count, 0), x.key, x.meta, ?::bigint, ?::bigint
                  FROM u, jsonb_to_recordset(?::text::jsonb) AS x(key text, meta text))
     SELECT id::int AS id FROM u`,
  ).bind(...args, d.project_id, action, note, userId(c), d.company_id, d.project_id, userId(c), d.company_id, mediaRowsJson(afterMedia)).first<{ id: number }>();
  if (!row) return c.json({ error: "defect_changed", message: "Someone else just changed this problem. Reload and look again." }, 409);
  return c.json({ ok: true });
}

app.post("/defects/:defectId/fixed", requirePermission("projects.write"), (c) => moveDefect(c, "fixed"));
app.post("/defects/:defectId/redo", requirePermission("projects.write"), (c) => moveDefect(c, "redo"));
app.post("/defects/:defectId/close", requirePermission("projects.write"), (c) => moveDefect(c, "close"));

// ── Drawings: sent to the customer, approved by the customer ─────────────

/* One drawing with its sent and approval record as it is now (AI connector gap brief, 16 Dec 2026: shown before "sent"
   or "approved" and checked again at approval). The same page access and company as the project workspace. */
app.get("/design-files/:fileId", requirePageAccess("projects.list"), async (c) => {
  const fileId = parseId(c.req.param("fileId"));
  if (!fileId) return c.json({ error: "invalid_id" }, 400);
  const f = await designFileOf(c, fileId);
  if (!f) return c.json({ error: "not_found" }, 404);
  const review = await db(c).prepare(
    `SELECT sent_on::text AS sent_on, resent_on::text AS resent_on, due_on::text AS due_on, approved_on::text AS approved_on, approved_by_name, approval_note,
            ${TS("updated_at")} AS updated_at
       FROM project_design_file_reviews WHERE file_id = ?`,
  ).bind(fileId).first();
  return c.json({ file: { ...f, review } });
});

app.post("/design-files/:fileId/sent", requirePermission("projects.write"), async (c) => {
  const fileId = parseId(c.req.param("fileId"));
  if (!fileId) return c.json({ error: "invalid_id" }, 400);
  const f = await designFileOf(c, fileId);
  if (!f) return c.json({ error: "not_found" }, 404);
  const v = cleanDesignSent(await body(c), todayMyt());
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  const label = designLabel(f.kind, f.version);
  const sentText = `Sent ${label} on ${v.value.sentOn}`;
  await db(c).batch!([
    db(c).prepare(
      `INSERT INTO project_design_file_reviews (file_id, project_id, company_id, sent_on, due_on, sent_by, updated_at) VALUES (?, ?, ?, ?::date, ?::date, ?, now())
       ON CONFLICT (file_id) DO UPDATE SET
         sent_on = coalesce(project_design_file_reviews.sent_on, excluded.sent_on),
         resent_on = CASE WHEN project_design_file_reviews.sent_on IS NULL THEN NULL ELSE excluded.sent_on END,
         due_on = excluded.due_on, sent_by = excluded.sent_by, updated_at = now()`,
    ).bind(fileId, f.project_id, f.company_id, v.value.sentOn, v.value.dueOn, userId(c)),
    activityStmt(c, f.project_id, f.company_id, "beta_drawing_sent", null, label, sentText),
    ...(designKindOf(f.kind) ? [remarkStmt(db(c), f.project_id, f.company_id, f.kind, "sent", sentText, userId(c))] : []),
  ]);
  return c.json({ ok: true });
});

const SHOP_DRAWINGS_ITEM = "shop_drawings_signed";

/** The 2D approval is the customer signing off the shop drawings: tick that checklist item the way its status route does. */
export async function tickShopDrawings(c: Ctx, projectId: number): Promise<void> {
  const item = await db(c).prepare(`SELECT id::int AS id, status FROM project_checklist WHERE project_id = ? AND item_key = ?`)
    .bind(projectId, SHOP_DRAWINGS_ITEM).first<{ id: number; status: string }>();
  // A project without the item (older template) has nothing to tick.
  if (!item || item.status === "done") return;
  await setChecklistStatus(c.env, item.id, "done", userId(c));
  const rows = await loadProjectRows(db(c), "", { projectId, includeArchived: true });
  if (rows.length === 0) return;
  const facts = (await loadRenovationFacts(db(c), rows)).get(projectId);
  if (facts) await writeCachedStage(db(c), projectId, facts);
}

app.post("/design-files/:fileId/approval", requirePermission("projects.write"), async (c) => {
  const fileId = parseId(c.req.param("fileId"));
  if (!fileId) return c.json({ error: "invalid_id" }, 400);
  const f = await designFileOf(c, fileId);
  if (!f) return c.json({ error: "not_found" }, 404);
  const v = cleanDesignApproval(await body(c), todayMyt());
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  const { approvedOn, approvedByName, note } = v.value;
  // The tick goes first and can be repeated safely (it does nothing when the item is already done), so a failure here
  // leaves no approval behind; the record and its activity row are then written together.
  if (f.kind === "2d") await tickShopDrawings(c, f.project_id);
  await db(c).batch!([
    db(c).prepare(
      `INSERT INTO project_design_file_reviews (file_id, project_id, company_id, approved_on, approved_by_name, approval_note, approval_recorded_by, updated_at)
       VALUES (?, ?, ?, ?::date, ?, ?, ?, now())
       ON CONFLICT (file_id) DO UPDATE SET approved_on = excluded.approved_on, approved_by_name = excluded.approved_by_name,
                                           approval_note = excluded.approval_note, approval_recorded_by = excluded.approval_recorded_by, updated_at = now()`,
    ).bind(fileId, f.project_id, f.company_id, approvedOn, approvedByName, note, userId(c)),
    activityStmt(c, f.project_id, f.company_id, "beta_drawing_approved", approvedByName, designLabel(f.kind, f.version), [`On ${approvedOn}`, note].filter(Boolean).join(" · ")),
    ...(designKindOf(f.kind) ? [remarkStmt(db(c), f.project_id, f.company_id, f.kind, "approved",
      [`${designLabel(f.kind, f.version)} approved by ${approvedByName} on ${approvedOn}`, note].filter(Boolean).join(". "), userId(c))] : []),
  ]);
  /* The approval stands whatever happens here: a failure is kept on the project's activity, so a PO is not left unrecorded unseen. */
  let amended: string[] = [];
  if (f.kind === "2d") {
    try {
      amended = await recordDrawingAmendments(db(c), f.project_id, f.company_id, designLabel(f.kind, f.version), approvedOn);
      if (amended.length > 0) await activityStmt(c, f.project_id, f.company_id, "beta_po_drawing_amended", null, designLabel(f.kind, f.version), amended.join(", ")).run();
    } catch (e) {
      console.error("[renovation-beta] PO amendment for drawings failed", e);
      await activityStmt(c, f.project_id, f.company_id, "beta_po_drawing_amend_failed", null, designLabel(f.kind, f.version), "The PO amendment was not recorded.").run().catch(() => undefined);
    }
  }
  return c.json({ ok: true, amended });
});

/* The Built-in POs of a project: the 2D tab downloads the latest of each. */
app.get("/projects/:id/builtin-pos", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  return readOr(c, "built-in PO", async () => ({ pos: await builtinPosOf(db(c), id, co) }));
});

/* The approved 2D set a Built-in line shows. */
app.get("/projects/:id/approved-2d", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  if ((await projectCompany(c, id)) == null) return c.json({ error: "not_found" }, 404);
  return readOr(c, "2D drawing", async () => projectDrawings(db(c), id));
});

/* The approved 2D set a Built-in PO's PDF carries. */
app.get("/po-drawings/:poId", requirePageAccess("projects.list"), async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  return readOr(c, "PO drawing", async () => poDrawings(db(c), c.req.param("poId"), co.companyId));
});

app.delete("/design-files/:fileId/approval", requirePermission("projects.write"), async (c) => {
  const fileId = parseId(c.req.param("fileId"));
  if (!fileId) return c.json({ error: "invalid_id" }, 400);
  const f = await designFileOf(c, fileId);
  if (!f) return c.json({ error: "not_found" }, 404);
  // The checklist item stays as it is: taking back a record does not un-sign the shop drawings.
  const row = await db(c).prepare(
    `WITH u AS (UPDATE project_design_file_reviews SET approved_on = NULL, approved_by_name = NULL, approval_note = NULL, approval_recorded_by = NULL, updated_at = now()
                 WHERE file_id = ? AND approved_on IS NOT NULL RETURNING file_id),
          a AS (INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
                SELECT ?::bigint, 'beta_drawing_approval_removed', NULL, ?::text, NULL, ?::bigint, ?::bigint FROM u)
     SELECT file_id::int AS file_id FROM u`,
  ).bind(fileId, f.project_id, designLabel(f.kind, f.version), userId(c), f.company_id).first<{ file_id: number }>();
  if (!row) return c.json({ error: "not_approved", message: "This version has no approval to remove." }, 409);
  return c.json({ ok: true });
});

// ── Reminders (the WhatsApp button logs here) ────────────────────────────

app.post("/projects/:id/reminders", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const v = cleanBetaReminder(await body(c));
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  await activityStmt(c, id, co, "beta_reminder", null, v.value.kind, v.value.text).run();
  return c.json({ ok: true });
});

// ── Home, Projects and Calendar (plan section 10) ────────────────────────

const MYT = "Asia/Kuala_Lumpur";
const idList = (xs: ReadonlyArray<number>): string => JSON.stringify(xs.map(String));

/** The names of these people when every one of them is an active person of the company, else null. */
async function companyPeople(c: Ctx, companyId: number, ids: readonly number[]): Promise<Map<number, string> | null> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const res = await db(c).prepare(
    `SELECT id::int AS id, name FROM project_people WHERE company_id = ? AND active AND id IN (SELECT (jsonb_array_elements_text(?::text::jsonb))::bigint)`,
  ).bind(companyId, idList(wanted)).all<{ id: number; name: string }>();
  const found = new Map((res.results ?? []).map((r) => [Number(r.id), r.name] as const));
  return wanted.every((id) => found.has(id)) ? found : null;
}

const PERSON_REFUSAL = { error: "person_invalid", message: "That person is not on this company's list." } as const;

/* The board's people follow the project page's people list (routes/renovationProject.ts GET /people; owner,
   14 Oct 2026): the list is brought in line with the user accounts first, and `offered` is true only for people
   linked to an active account, labelled with the account's position and department. Every person of the company
   is sent, so names on old records still read; the screens offer and filter by `offered` only. Before migration
   0113 (no staff view) every active person is offered, as on the project page. */
async function boardPeople(c: Ctx, companyId: number): Promise<BoardPersonRow[]> {
  let fromUsers = false;
  try {
    fromUsers = await syncPeopleFromUsers(db(c), companyId);
  } catch (e) {
    console.error("[renovation-beta] people sync failed", e);
  }
  const res = await db(c).prepare(
    fromUsers
      ? `SELECT pp.id::int AS id, pp.name, to_json(pp.roles) AS roles, s.position, s.department, (pp.pos_user_id IS NOT NULL AND pp.active) AS offered,
                (SELECT m.id::int FROM project_people m
                  WHERE m.company_id = pp.company_id AND m.pos_user_id::text = to_jsonb(s)->>'manager_id'
                  ORDER BY (m.pos_user_id IS NOT NULL AND m.active) DESC, m.id LIMIT 1) AS manager_person_id
           FROM project_people pp LEFT JOIN conts_staff s ON s.id = pp.pos_user_id
          WHERE pp.company_id = ? ORDER BY lower(pp.name), pp.id`
      : `SELECT id::int AS id, name, to_json(roles) AS roles, NULL AS position, NULL AS department, active AS offered, NULL AS manager_person_id
           FROM project_people WHERE company_id = ? ORDER BY lower(name), id`,
  ).bind(companyId).all<BoardPersonRow>();
  return res.results ?? [];
}

/** The 3D or 2D people of the board row `bd`, in the order picked, as JSON [{ id, name }]. A row written only to the
    single column (before migration 0148) still reads as that one person. */
function designPeopleSql(kind: "3d" | "2d"): string {
  const k = kind === "3d" ? "3d" : "2d";
  return `(SELECT coalesce(json_agg(json_build_object('id', x.id::int, 'name', pp.name) ORDER BY x.n), '[]'::json)
             FROM unnest(CASE WHEN cardinality(bd.person_${k}_ids) > 0 THEN bd.person_${k}_ids
                              WHEN bd.person_${k}_id IS NOT NULL THEN ARRAY[bd.person_${k}_id] ELSE '{}'::bigint[] END) WITH ORDINALITY AS x(id, n)
             JOIN project_people pp ON pp.id = x.id)`;
}
const KIND_REFUSAL = { error: "kind_invalid", message: "Pick the appointment from the list." } as const;

/** Payment label per project, from the same sales order and payments the workspace reads. */
async function boardPayments(c: Ctx, companyId: number, scope: string): Promise<Map<number, BoardPayment>> {
  const out = new Map<number, BoardPayment>();
  try {
    const sos = (await db(c).prepare(PROJECT_SO_SQL(scope)).bind(companyId).all<ProjectSoRow>()).results ?? [];
    for (const [id, p] of await projectPayments(db(c), companyId, sos)) out.set(id, paymentLabel(p));
  } catch (e) {
    // Same rule as the workspace: only billing tables that are not there yet read as "no payment"; anything else surfaces.
    if (!isMissingRelation(e)) throw e;
  }
  return out;
}

interface BoardDesignExtras {
  skipped: { "3d": string | null; "2d": string | null };
  pendingAmendmentRequests: { "3d": number; "2d": number };
  remarkCounts: { "3d": number; "2d": number };
}

const NO_DESIGN_EXTRAS: BoardDesignExtras = { skipped: { "3d": null, "2d": null }, pendingAmendmentRequests: { "3d": 0, "2d": 0 }, remarkCounts: { "3d": 0, "2d": 0 } };

async function boardDesignExtras(c: Ctx, scope: string): Promise<Map<number, BoardDesignExtras>> {
  const found = await db(c).prepare(
    `SELECT p.id::int AS project_id, bd.skipped_3d_on::text AS skipped_3d, bd.skipped_2d_on::text AS skipped_2d,
            (SELECT count(*) FROM project_design_amendment_requests q WHERE q.project_id = p.id AND q.kind = '3d' AND q.status = 'pending')::int AS req_3d,
            (SELECT count(*) FROM project_design_amendment_requests q WHERE q.project_id = p.id AND q.kind = '2d' AND q.status = 'pending')::int AS req_2d,
            (SELECT count(*) FROM project_design_remarks m WHERE m.project_id = p.id AND m.kind = '3d')::int AS rem_3d,
            (SELECT count(*) FROM project_design_remarks m WHERE m.project_id = p.id AND m.kind = '2d')::int AS rem_2d
       FROM projects p LEFT JOIN project_beta_design bd ON bd.project_id = p.id
      WHERE ${scope}`,
  ).bind().all<{ project_id: number; skipped_3d: string | null; skipped_2d: string | null; req_3d: number; req_2d: number; rem_3d: number; rem_2d: number }>();
  return new Map((found.results ?? []).map((r) => [Number(r.project_id), {
    skipped: { "3d": r.skipped_3d, "2d": r.skipped_2d },
    pendingAmendmentRequests: { "3d": Number(r.req_3d), "2d": Number(r.req_2d) },
    remarkCounts: { "3d": Number(r.rem_3d), "2d": Number(r.rem_2d) },
  }]));
}

interface EventRow {
  id: number; project_id: number | null; on_date: string; at_time: string | null; type: string; note: string | null; person_id: number | null;
  person_ids: unknown; who_text: string | null; done: boolean;
}

/* A booking's people (migration 0362). Code from before that change writes person_id only; when person_id no longer
   matches the list's first pick the list is stale, and person_id alone is who goes. */
const bookingPeopleSql = (a: string): string =>
  `CASE WHEN ${a}.person_id IS NULL THEN '{}'::bigint[] WHEN ${a}.person_ids[1] IS DISTINCT FROM ${a}.person_id THEN ARRAY[${a}.person_id] ELSE ${a}.person_ids END`;

/** A Postgres array literal of ids, for a ?::text::bigint[] placeholder. */
const pgIds = (ids: readonly number[]): string => `{${ids.join(",")}}`;

app.get("/board", requirePageAccess("projects.list"), async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const today = todayMyt();
  const range = cleanBoardRange(c.req.query("from"), c.req.query("to"), today);
  if (!range.ok) return c.json({ error: range.error, message: range.message }, 400);
  const companyId = co.companyId;
  // With projectId the same answer is cut down to that one project (and its events), for the project workspace.
  const only = c.req.query("projectId");
  const projectId = only === undefined ? null : parseId(only);
  if (only !== undefined && projectId == null) return c.json({ error: "invalid_id" }, 400);
  const user = c.get("user");
  // Dream Crafter visibility (11 Nov 2026): without Full on Projects, a person sees the projects whose steps they or
  // the people reporting to them handle, and only those people's own events (services/renovation/teamScope.ts).
  const seeAll = hasPermission(user?.permissions_set ?? user?.permissions ?? [], "projects.manage");
  const team = seeAll ? null : await teamPersonIds(db(c), user?.id, user?.email);
  const staffTeam = seeAll ? [] : await teamStaffIds(db(c), user.email);
  const teamSql = team == null ? "" : ` AND ${teamProjectSql(team, staffTeam)}`;
  const brandSql = brandVisibleSql(await loadBrandSide(db(c), user));
  const scope = `p.project_kind = 'renovation' AND p.archived_at IS NULL${coSql(c, "p.company_id")}${projectId == null ? "" : ` AND p.id = ${projectId}`}${teamSql}${brandSql}`;
  const eventScope = `${projectId == null ? "" : ` AND e.project_id = ${projectId}`}${team == null ? "" : ` AND (e.person_id IN (${[0, ...team].join(",")}) OR e.person_ids && ARRAY[${[0, ...team].join(",")}]::bigint[] OR (e.project_id IS NOT NULL${teamSql}))`}${brandSql ? ` AND (e.project_id IS NULL OR (TRUE${brandSql}))` : ""}`;
  const hidden = !sellingMoneyVisible(user);
  try {
    // One query per data set over the whole scoped project list, grouped in code below.
    const [settings, people, projects, files, notes, reviews, appointments, events, payments, meIds, workTypes, designEvents, soLines, designExtras] = await Promise.all([
      db(c).prepare(`SELECT design_3d_days::int AS d3, design_2d_days::int AS d2 FROM project_beta_settings WHERE company_id = ?`)
        .bind(companyId).first<{ d3: number; d2: number }>(),
      boardPeople(c, companyId),
      db(c).prepare(
        `SELECT p.id::int AS id, p.code, p.name, p.building, p.unit_no, p.customer_name, coalesce(sp.name, p.salesperson_name) AS sales_name, p.created_at, p.brand,
                p.planned_handover_date::text AS handover_on, (p.handed_over_at AT TIME ZONE '${MYT}')::date::text AS handed_over_on,
                p.designer_person_id::int AS lead_id, dp.name AS lead_name, p.reno_pic_person_id::int AS pic_id, rp.name AS pic_name,
                ${designPeopleSql("3d")} AS p3_people, ${designPeopleSql("2d")} AS p2_people,
                (SELECT min(r.done_on) FROM project_design_records r WHERE r.project_id = p.id AND r.kind = 'site_measure')::text AS measured_on,
                bd.start_3d_on::text AS start_3d_on, bd.start_2d_on::text AS start_2d_on, bd.po_done_on::text AS po_done_on,
                (SELECT string_agg(so.doc_no, ' ' ORDER BY so.doc_no) FROM scm.mfg_sales_orders so WHERE so.project_id = p.id) AS so_doc_nos
           FROM projects p
           LEFT JOIN project_people sp ON sp.id = p.sales_person_id
           LEFT JOIN project_people dp ON dp.id = p.designer_person_id
           LEFT JOIN project_people rp ON rp.id = p.reno_pic_person_id
           LEFT JOIN project_beta_design bd ON bd.project_id = p.id
          WHERE ${scope} ORDER BY p.id DESC`,
      ).bind().all<BoardProjectRow>(),
      db(c).prepare(
        `SELECT f.id::int AS id, f.project_id::int AS project_id, f.kind, f.version::int AS version,
                coalesce(f.submitted_on, (f.uploaded_at AT TIME ZONE '${MYT}')::date)::text AS submitted_on
           FROM project_design_files f JOIN projects p ON p.id = f.project_id
          WHERE f.kind IN ('3d', '2d') AND ${scope} ORDER BY f.project_id, f.version, f.id`,
      ).bind().all<BoardFileRow>(),
      db(c).prepare(
        `SELECT n.id::int AS id, n.project_id::int AS project_id, n.kind, n.noted_on::text AS noted_on,
                (n.closed_at AT TIME ZONE '${MYT}')::date::text AS closed_on, d.days::int AS days
           FROM project_design_notes n JOIN projects p ON p.id = n.project_id
           LEFT JOIN project_beta_note_days d ON d.note_id = n.id
          WHERE ${scope} ORDER BY n.project_id, n.noted_on, n.id`,
      ).bind().all<BoardNoteRow>(),
      db(c).prepare(
        `SELECT r.file_id::int AS file_id, r.project_id::int AS project_id, r.sent_on::text AS sent_on, r.resent_on::text AS resent_on, r.approved_on::text AS approved_on
           FROM project_design_file_reviews r JOIN projects p ON p.id = r.project_id
           JOIN project_design_files f ON f.id = r.file_id AND f.kind IN ('3d', '2d')
          WHERE ${scope} ORDER BY r.project_id, r.file_id`,
      ).bind().all<BoardReviewRow>(),
      db(c).prepare(
        `SELECT a.project_id::int AS project_id, a.kind, a.on_date::text AS on_date, to_char(a.at_time, 'HH24:MI') AS at_time, a.person_id::int AS person_id,
                ${bookingPeopleSql("a")} AS person_ids, a.with_text, a.who_text, ${TS("a.done_at")} AS done_at
           FROM project_beta_appointments a JOIN projects p ON p.id = a.project_id
          WHERE ${scope} ORDER BY a.project_id, a.kind`,
      ).bind().all<BoardAppointmentRow>(),
      db(c).prepare(
        `SELECT e.id::int AS id, e.project_id::int AS project_id, e.on_date::text AS on_date, to_char(e.at_time, 'HH24:MI') AS at_time, e.type, e.note,
                e.person_id::int AS person_id, ${bookingPeopleSql("e")} AS person_ids, e.who_text, e.done
           FROM project_beta_events e LEFT JOIN projects p ON p.id = e.project_id
          WHERE e.company_id = ? AND e.on_date BETWEEN ?::date AND ?::date
            AND (e.project_id IS NULL OR (p.project_kind = 'renovation' AND p.archived_at IS NULL))${eventScope}
          ORDER BY e.on_date, e.at_time NULLS LAST, e.id`,
      ).bind(companyId, range.value.from, range.value.to).all<EventRow>(),
      boardPayments(c, companyId, scope),
      calendarMePersonIds(db(c), user?.id, user?.email),
      listWorkTypes(db(c), companyId),
      // Design works of the list (migration 0342) booked on the calendar, any date: the newest booking of each work per
      // project says when it is or was done.
      db(c).prepare(
        `SELECT DISTINCT ON (e.project_id, e.type) e.project_id::int AS project_id, e.type, e.on_date::text AS on_date, to_char(e.at_time, 'HH24:MI') AS at_time, e.done
           FROM project_beta_events e JOIN projects p ON p.id = e.project_id
          WHERE e.company_id = ? AND ${scope}
          ORDER BY e.project_id, e.type, e.on_date DESC, e.id DESC`,
      ).bind(companyId).all<{ project_id: number; type: string; on_date: string; at_time: string | null; done: boolean }>(),
      // Sales order lines for the Variants step: every line's category-required variants picked.
      db(c).prepare(
        `SELECT so.project_id::int AS project_id, i.id::text AS id, i.doc_no, i.description, i.item_code, i.item_group, i.variants,
                prod.category AS prod_category, prod.sub_category AS prod_sub
           FROM scm.mfg_sales_order_items i JOIN scm.mfg_sales_orders so ON so.doc_no = i.doc_no JOIN projects p ON p.id = so.project_id
           LEFT JOIN LATERAL (SELECT mp.category::text AS category, mp.sub_category FROM scm.mfg_products mp
                               WHERE mp.code = i.item_code AND mp.company_id = so.company_id ORDER BY (mp.status::text = 'ACTIVE') DESC LIMIT 1) prod ON true
          WHERE ${scope} AND so.company_id = ? AND so.status::text <> 'CANCELLED' AND NOT coalesce(i.cancelled, false)`,
      ).bind(companyId).all<{
        project_id: number; id: string; item_code: string | null; item_group: string | null; variants: Record<string, unknown> | null;
        prod_category: string | null; prod_sub: string | null; doc_no: string | null; description: string | null;
      }>(),
      boardDesignExtras(c, scope),
    ]);
    if (projectId != null && (projects.results ?? []).length === 0) return c.json({ error: "not_found" }, 404);
    const sets = {
      files: groupByProject(files.results ?? []), notes: groupByProject(notes.results ?? []),
      reviews: groupByProject(reviews.results ?? []), appointments: groupByProject(appointments.results ?? []),
    };
    const peopleList = people.map(boardPersonOf);
    const mine = new Set(meIds);
    const paymentOf = (projectId: number): BoardPayment => (hidden ? { state: "hidden" } : payments.get(projectId) ?? { state: "none" });
    return c.json({
      today,
      mePersonId: peopleList.find((p) => p.offered && mine.has(p.id))?.id ?? peopleList.find((p) => mine.has(p.id))?.id ?? null,
      canOverrideDesign: hasPermission(user.permissions_set, DESIGN_OVERRIDE_PERMISSION),
      settings: { design3dDays: settings?.d3 ?? BETA_DEFAULT_3D_DAYS, design2dDays: settings?.d2 ?? BETA_DEFAULT_2D_DAYS, amendmentDays: BETA_AMENDMENT_DAYS },
      people: peopleList,
      workTypes,
      projects: (projects.results ?? []).map((p) => {
        const id = Number(p.id);
        const lines = (soLines.results ?? []).filter((l) => Number(l.project_id) === id);
        // The SKUs still waiting for a variant, by the SO tab's own rule, so the list and the project page can name them.
        const open = pendingVariants(lines.map((l) => ({
          id: l.id, docNo: l.doc_no, description: l.description,
          itemCode: l.item_code, itemGroup: l.item_group, prodCategory: l.prod_category, prodSub: l.prod_sub, variants: l.variants,
        })));
        const raw = payments.get(id);
        return {
          ...buildBoardProject(p, sets, paymentOf(id)),
          secondPaymentReceived: raw?.state === "ok" && raw.secondPayment != null,
          secondPaymentWaitingFinance: raw?.state === "ok" && raw.secondPayment === "recorded",
          ...(designExtras.get(id) ?? NO_DESIGN_EXTRAS),
          works: (designEvents.results ?? []).filter((e) => Number(e.project_id) === id).map((e) => ({ type: e.type, onDate: e.on_date, atTime: e.at_time, done: !!e.done })),
          variants: { lines: lines.length, missing: open.length, pending: open.slice(0, 200) },
        };
      }),
      events: (events.results ?? []).map((e) => ({
        id: e.id, projectId: e.project_id, onDate: e.on_date, atTime: e.at_time, type: e.type, note: e.note, personId: e.person_id,
        personIds: bookingPeopleOf(e.person_ids, e.person_id), whoText: e.who_text, done: e.done,
      })),
    });
  } catch (e) {
    console.error("[renovation-beta] board read failed", e);
    return c.json({ error: "renovation_read_failed", message: "The board could not be read. Try again.", detail: readDetail(e) }, readStatus(e));
  }
});

// ── Design dates and people ──────────────────────────────────────────────

const DESIGN_DATE_COLUMNS = { start3dOn: "start_3d_on", start2dOn: "start_2d_on", poDoneOn: "po_done_on" } as const;
const DESIGN_PEOPLE_COLUMNS = { person3dIds: "person_3d", person2dIds: "person_2d" } as const;

/** [column, placeholder, value] for each field sent. A people list writes its array and, for older code, the single
    column as the first pick (migration 0148). */
function designColumns(p: BetaDesignPatch): Array<readonly [string, string, unknown]> {
  const out: Array<readonly [string, string, unknown]> = [];
  for (const k of Object.keys(DESIGN_DATE_COLUMNS) as Array<keyof typeof DESIGN_DATE_COLUMNS>) {
    if (k in p) out.push([DESIGN_DATE_COLUMNS[k], "?::date", p[k] ?? null]);
  }
  for (const k of Object.keys(DESIGN_PEOPLE_COLUMNS) as Array<keyof typeof DESIGN_PEOPLE_COLUMNS>) {
    const ids = p[k];
    if (ids === undefined) continue;
    out.push([`${DESIGN_PEOPLE_COLUMNS[k]}_ids`, "?::text::bigint[]", `{${ids.join(",")}}`]);
    out.push([`${DESIGN_PEOPLE_COLUMNS[k]}_id`, "?::bigint", ids[0] ?? null]);
  }
  return out;
}

app.put("/projects/:id/design", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const v = cleanBetaDesign(await body(c));
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  const people = await companyPeople(c, co, designPersonIds(v.value));
  if (!people) return c.json(PERSON_REFUSAL, 400);
  const cols = designColumns(v.value);
  await db(c).batch!([
    db(c).prepare(
      `INSERT INTO project_beta_design (project_id, company_id, ${cols.map(([col]) => col).join(", ")}, updated_by, updated_at)
       VALUES (?, ?, ${cols.map(([, cast]) => cast).join(", ")}, ?, now())
       ON CONFLICT (project_id) DO UPDATE SET ${cols.map(([col]) => `${col} = excluded.${col}`).join(", ")}, updated_by = excluded.updated_by, updated_at = now()`,
    ).bind(id, co, ...cols.map(([, , value]) => value), userId(c)),
    activityStmt(c, id, co, "beta_design_changed", null, null, designChangeNote(v.value, people)),
  ]);
  return c.json({ ok: true });
});

app.put("/design-notes/:noteId/days", requirePermission(DESIGN_OVERRIDE_PERMISSION), async (ctx) => {
  const noteId = parseId(ctx.req.param("noteId"));
  if (!noteId) return ctx.json({ error: "invalid_id" }, 400);
  const designNote = await db(ctx).prepare(
    `SELECT designNote.project_id::int AS project_id, designNote.kind, p.company_id::int AS company_id
       FROM project_design_notes n JOIN projects p ON p.id = designNote.project_id
      WHERE n.id = ? AND p.project_kind = 'renovation'${coSql(ctx, "p.company_id")}`,
  ).bind(noteId).first<{ project_id: number; kind: string; company_id: number }>();
  if (!designNote) return ctx.json({ error: "not_found" }, 404);
  const input = await body(ctx);
  const noteDays = cleanNoteDays(input);
  if (!noteDays.ok) return ctx.json({ error: noteDays.error, message: noteDays.message }, 400);
  const reason = cleanReason(input.reason);
  if (!reason.ok) return ctx.json({ error: reason.error, message: reason.message }, 400);
  await db(ctx).batch!([
    db(ctx).prepare(`INSERT INTO project_beta_note_days (note_id, days) VALUES (?, ?) ON CONFLICT (note_id) DO UPDATE SET days = excluded.days`)
      .bind(noteId, noteDays.value.days),
    activityStmt(ctx, designNote.project_id, designNote.company_id, "beta_note_days", designNote.kind.toUpperCase(), String(noteDays.value.days), reason.value),
    ...(designKindOf(designNote.kind) ? [remarkStmt(db(ctx), designNote.project_id, designNote.company_id, designNote.kind, "days", `Amendment days set to ${noteDays.value.days}. Reason: ${reason.value}`, userId(ctx))] : []),
  ]);
  return ctx.json({ ok: true });
});

// ── Appointments: site measure, carpentry measure, site briefing ─────────

app.put("/projects/:id/appointments/:kind", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  const kind = c.req.param("kind");
  if (!id) return c.json({ error: "invalid_id" }, 400);
  if (!isAppointmentKind(kind)) return c.json(KIND_REFUSAL, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const v = cleanBetaAppointment(await body(c));
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  const { onDate, atTime, personIds, withText, whoText } = v.value;
  const people = await companyPeople(c, co, personIds);
  if (!people) return c.json(PERSON_REFUSAL, 400);
  const names = [...personIds.map((pid) => people.get(pid) ?? "someone"), ...(whoText ? [whoText] : [])];
  const who = names.length ? `by ${names.join(", ")}` : null;
  // Booking again with the same day keeps it done; a moved day is a new appointment, so it is not done any more.
  await db(c).batch!([
    db(c).prepare(
      `INSERT INTO project_beta_appointments (project_id, company_id, kind, on_date, at_time, person_id, person_ids, with_text, who_text, created_by)
       VALUES (?, ?, ?, ?::date, ?::time, ?::bigint, ?::text::bigint[], ?, ?, ?)
       ON CONFLICT (project_id, kind) DO UPDATE SET on_date = excluded.on_date, at_time = excluded.at_time, person_id = excluded.person_id,
                                                    person_ids = excluded.person_ids,
                                                    with_text = excluded.with_text, who_text = excluded.who_text,
                                                    done_at = CASE WHEN project_beta_appointments.on_date = excluded.on_date THEN project_beta_appointments.done_at END`,
    ).bind(id, co, kind, onDate, atTime, personIds[0] ?? null, pgIds(personIds), withText, whoText, userId(c)),
    activityStmt(c, id, co, "beta_appointment_booked", null, kind, [`On ${onDate}`, atTime, who, withText].filter(Boolean).join(" · ")),
  ]);
  return c.json({ ok: true });
});

app.post("/projects/:id/appointments/:kind/done", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  const kind = c.req.param("kind");
  if (!id) return c.json({ error: "invalid_id" }, 400);
  if (!isAppointmentKind(kind)) return c.json(KIND_REFUSAL, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const row = await db(c).prepare(
    `WITH u AS (UPDATE project_beta_appointments SET done_at = now() WHERE project_id = ? AND kind = ? AND done_at IS NULL RETURNING id, kind, on_date),
          a AS (INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
                SELECT ?::bigint, 'beta_appointment_done', NULL, u.kind, 'Booked for ' || u.on_date::text, ?::bigint, ?::bigint FROM u)
     SELECT id::int AS id FROM u`,
  ).bind(id, kind, id, userId(c), co).first<{ id: number }>();
  if (row) return c.json({ ok: true });
  // Nothing changed: either there is no such appointment, or it was already done.
  const exists = await db(c).prepare(`SELECT id::int AS id FROM project_beta_appointments WHERE project_id = ? AND kind = ?`).bind(id, kind).first<{ id: number }>();
  if (!exists) return c.json({ error: "not_found" }, 404);
  return c.json({ error: "already_done", message: "This appointment is already marked done." }, 409);
});

app.delete("/projects/:id/appointments/:kind", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  const kind = c.req.param("kind");
  if (!id) return c.json({ error: "invalid_id" }, 400);
  if (!isAppointmentKind(kind)) return c.json(KIND_REFUSAL, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const row = await db(c).prepare(
    `WITH d AS (DELETE FROM project_beta_appointments WHERE project_id = ? AND kind = ? RETURNING id, kind, on_date),
          a AS (INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
                SELECT ?::bigint, 'beta_appointment_removed', NULL, d.kind, 'Was booked for ' || d.on_date::text, ?::bigint, ?::bigint FROM d)
     SELECT id::int AS id FROM d`,
  ).bind(id, kind, id, userId(c), co).first<{ id: number }>();
  if (!row) return c.json({ error: "not_found" }, 404);
  return c.json({ ok: true });
});

// ── Calendar entries ─────────────────────────────────────────────────────

// An entry with a project also writes that project's activity row, in the same statement; one without a project has none.
const eventNote = (alias: string): string => `concat_ws(' · ', ${alias}.on_date::text, ${alias}.note)`;

app.post("/events", requirePermission("projects.write"), async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const v = cleanBetaEvent(await body(c));
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  const { projectId, onDate, atTime, type, note, personIds, whoText } = v.value;
  if (!(await eventTypeKnown(db(c), co.companyId, type))) return c.json({ error: "type_invalid", message: "Pick the kind of entry from the list." }, 400);
  if (projectId != null && (await projectCompany(c, projectId)) == null) return c.json({ error: "not_found" }, 404);
  if (!(await companyPeople(c, co.companyId, personIds))) return c.json(PERSON_REFUSAL, 400);
  const row = await db(c).prepare(
    `WITH e AS (INSERT INTO project_beta_events (company_id, project_id, on_date, at_time, type, note, person_id, person_ids, who_text, created_by)
                VALUES (?, ?::bigint, ?::date, ?::time, ?, ?, ?::bigint, ?::text::bigint[], ?, ?) RETURNING id, project_id, company_id, type, note, on_date),
          a AS (INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
                SELECT e.project_id, 'beta_event_added', NULL, e.type, ${eventNote("e")}, ?::bigint, e.company_id FROM e WHERE e.project_id IS NOT NULL)
     SELECT id::int AS id FROM e`,
  ).bind(co.companyId, projectId, onDate, atTime, type, note, personIds[0] ?? null, pgIds(personIds), whoText, userId(c), userId(c)).first<{ id: number }>();
  if (!row) return c.json({ error: "event_not_saved", message: "The entry could not be saved. Try again." }, 409);
  return c.json({ id: row.id }, 201);
});

const EVENT_COLUMNS = {
  projectId: ["project_id", "?::bigint"], onDate: ["on_date", "?::date"], atTime: ["at_time", "?::time"], type: ["type", "?::text"],
  note: ["note", "?::text"], whoText: ["who_text", "?::text"], done: ["done", "?::boolean"],
} as const satisfies Record<Exclude<keyof BetaEventPatch, "personIds">, readonly [string, string]>;

app.patch("/events/:id", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const v = cleanBetaEventPatch(await body(c));
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  const { projectId, personIds } = v.value;
  if (v.value.type !== undefined && !(await eventTypeKnown(db(c), co.companyId, v.value.type))) return c.json({ error: "type_invalid", message: "Pick the kind of entry from the list." }, 400);
  if (projectId != null && (await projectCompany(c, projectId)) == null) return c.json({ error: "not_found" }, 404);
  if (!(await companyPeople(c, co.companyId, personIds ?? []))) return c.json(PERSON_REFUSAL, 400);
  const sent = (Object.keys(EVENT_COLUMNS) as Array<keyof typeof EVENT_COLUMNS>).filter((k) => k in v.value);
  // A new people list replaces the old one, so whoever was taken off loses it from their own calendar.
  const cols: Array<readonly [string, unknown]> = [
    ...sent.map((k) => [`${EVENT_COLUMNS[k][0]} = ${EVENT_COLUMNS[k][1]}`, v.value[k] ?? null] as const),
    ...(personIds === undefined ? [] : [["person_id = ?::bigint", personIds[0] ?? null] as const, ["person_ids = ?::text::bigint[]", pgIds(personIds)] as const]),
  ];
  const row = await db(c).prepare(
    `WITH u AS (UPDATE project_beta_events SET ${cols.map(([set]) => set).join(", ")}, updated_at = now()
                 WHERE id = ? AND company_id = ? RETURNING id, project_id, company_id, type, note, on_date),
          a AS (INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
                SELECT u.project_id, 'beta_event_changed', NULL, u.type, ${eventNote("u")}, ?::bigint, u.company_id FROM u WHERE u.project_id IS NOT NULL)
     SELECT id::int AS id FROM u`,
  ).bind(...cols.map(([, value]) => value), id, co.companyId, userId(c)).first<{ id: number }>();
  if (!row) return c.json({ error: "not_found" }, 404);
  return c.json({ ok: true });
});

app.delete("/events/:id", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const row = await db(c).prepare(
    `WITH d AS (DELETE FROM project_beta_events WHERE id = ? AND company_id = ? RETURNING id, project_id, company_id, type, note, on_date),
          a AS (INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
                SELECT d.project_id, 'beta_event_removed', NULL, d.type, ${eventNote("d")}, ?::bigint, d.company_id FROM d WHERE d.project_id IS NOT NULL)
     SELECT id::int AS id FROM d`,
  ).bind(id, co.companyId, userId(c)).first<{ id: number }>();
  if (!row) return c.json({ error: "not_found" }, 404);
  return c.json({ ok: true });
});

// ── VO, PO, Client PO (bundle B, owner 24 Oct 2026) ─────────────────────

/** A read of the project's documents; a database without the renovation tables yet reads as empty. */
/** A failed read's cause, short, for the 409 body. */
const readDetail = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 200);
/** 503 when the database was only briefly out of reach (the screens retry a 503 once), else 409. */
const readStatus = (e: unknown): 409 | 503 => (TRANSIENT_CONN_RE.test(String((e as Error)?.message ?? e)) ? 503 : 409);

async function readOr<T>(c: Ctx, what: string, fn: () => Promise<T>): Promise<Response> {
  try {
    return c.json(await fn());
  } catch (e) {
    console.error(`[renovation-beta] ${what} read failed`, e);
    /* The cause rides along (staff only, behind sign-in): the owner saw "could not be read" on busy workspaces and the
       worker's own log is not reachable from where the screens are checked (3 Nov 2026). */
    return c.json({ error: "renovation_read_failed", message: `The ${what} could not be read. Try again.`, detail: readDetail(e) }, readStatus(e));
  }
}

app.get("/projects/:id/vo", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  return readOr(c, "VO list", async () => loadProjectVos(db(c), id, co, sellingMoneyVisible(c.get("user")), await categoryScope(c)));
});

app.get("/projects/:id/po", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  return readOr(c, "purchase order", async () => loadProjectPoLines(db(c), id, co, await categoryScope(c)));
});

app.get("/projects/:id/client-po", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  return readOr(c, "client item", async () => {
    const scope = await categoryScope(c);
    return loadClientItems(db(c), id, co, scope);
  });
});

/* The PO tab as the line manager: every current SO line with its dates, PO, GR and DO. Line edits go through the
   sales order's VO route from the screen; only the planned dates of a line no PO holds yet are saved here. */
app.get("/projects/:id/lines", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  return readOr(c, "sales order line", async () => {
    const scope = await categoryScope(c);
    const vo = await loadProjectVos(db(c), id, co, false, scope);
    const labels = new Map(vo.vos.filter((v) => v.key.startsWith("a:")).map((v) => [v.key.slice(2), v.label] as const));
    const answer = await loadProjectLines(db(c), id, co, sellingMoneyVisible(c.get("user")), labels, scope);
    return isProductCostViewer(c.get("user")) ? answer : withoutCost(answer);
  });
});

app.put("/projects/:id/lines/:itemId/plan", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const cleaned = cleanLinePlan(await body(c));
  if (!cleaned.ok) return c.json({ error: "invalid_plan", message: cleaned.message }, 400);
  const line = await projectLine(db(c), id, co, c.req.param("itemId"), await categoryScope(c));
  if (!line) return c.json({ error: "not_found" }, 404);
  try {
    const saved = await saveLinePlan(db(c), line.id, co, userId(c), cleaned.patch);
    if ("refusal" in saved) return c.json({ error: "invalid_plan", message: saved.refusal }, 400);
    const note = [saved.orderOn ? `order ${saved.orderOn}` : null, saved.deliverOn ? `deliver ${saved.deliverOn}` : null, saved.noPo ? "no PO needed" : null]
      .filter(Boolean).join(", ") || "plan cleared";
    await activityStmt(c, id, co, "beta_line_plan", null, line.doc_no, `Line plan: ${note}`).run();
    return c.json({ ok: true, plan: saved });
  } catch (e) {
    if (isMissingRelation(e)) return c.json({ error: "plans_not_ready", message: "Planned dates are not switched on yet on this server." }, 409);
    throw e;
  }
});

/* One date on a whole band of lines, in one read and one write (owner, 4 Nov 2026: a band's date was slow). */
app.put("/projects/:id/line-plans", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const { itemIds, ...rest } = await body(c);
  if (!Array.isArray(itemIds) || itemIds.length === 0 || itemIds.length > 500 || !itemIds.every((x) => typeof x === "string")) {
    return c.json({ error: "invalid_plan", message: "Send the lines to change." }, 400);
  }
  const cleaned = cleanLinePlan(rest);
  if (!cleaned.ok) return c.json({ error: "invalid_plan", message: cleaned.message }, 400);
  try {
    const out = await saveLinePlans(db(c), id, co, userId(c), itemIds as string[], cleaned.patch, await categoryScope(c));
    if (out.saved.length) {
      const note = [cleaned.patch.orderOn !== undefined ? `order ${cleaned.patch.orderOn ?? "cleared"}` : null, cleaned.patch.deliverOn !== undefined ? `deliver ${cleaned.patch.deliverOn ?? "cleared"}` : null].filter(Boolean).join(", ");
      await activityStmt(c, id, co, "beta_line_plan", null, out.docNos[0] ?? null, `Line plan on ${out.saved.length} line(s): ${note}`).run();
    }
    return c.json({ ok: true, saved: out.saved, refused: out.refused });
  } catch (e) {
    if (isMissingRelation(e)) return c.json({ error: "plans_not_ready", message: "Planned dates are not switched on yet on this server." }, 409);
    throw e;
  }
});

/* The Raw material SKUs a line's list can take. */
app.get("/raw-materials", requirePageAccess("projects.list"), async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  return readOr(c, "raw material", async () => {
    const { results } = await db(c).prepare(
      `SELECT DISTINCT ON (code) code, name, uom FROM scm.mfg_products WHERE company_id = ? AND category::text = 'RAW' AND status::text = 'ACTIVE' ORDER BY code`,
    ).bind(co.companyId).all<{ code: string; name: string | null; uom: string | null }>();
    return { skus: results ?? [] };
  });
});

app.get("/paints", requirePageAccess("projects.list"), async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const canSeeCosts = isProductCostViewer(c.get("user"));
  return readOr(c, "paint", async () => {
    const scope = await categoryScope(c);
    const [paints, paintingCodes] = await Promise.all([loadPaintCatalog(db(c), co.companyId), loadPaintingCodes(db(c), co.companyId, scope)]);
    return {
      paints: canSeeCosts ? paints : paints.map((paint) => ({ ...paint, tins: paint.tins.map((tin) => ({ ...tin, priceSen: null })) })),
      canSeeCosts,
      paintingCodes,
    };
  });
});

app.get("/paint-suggestion", requirePageAccess("projects.list"), async (c) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const refused = (message: string) => c.json({ error: "invalid_paint", message }, 400);
  const measure = readPaintMeasureQuery(c.req.query());
  if (!measure.ok) return refused(measure.message);
  const paint = (await loadPaintCatalog(db(c), co.companyId)).find(({ key }) => key === c.req.query("key"));
  if (!paint) return refused("That paint is no longer available. Pick it again.");
  const suggestion = suggestPaint(measure.value, paint, isProductCostViewer(c.get("user")));
  return suggestion.ok ? c.json(suggestion.value) : refused(suggestion.message);
});

app.get("/projects/:id/line-paints", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const docNo = c.req.query("docNo");
  if (!docNo) return c.json({ error: "invalid_id" }, 400);
  return readOr(c, "line paint", async () => ({ lines: await loadLinePaints(db(c), id, co, docNo, await categoryScope(c)) }));
});

/* A line's raw materials (owner, 5 Nov 2026): the whole list replaces what it had, and a production order made from the
   line brings it along (migration 0223). Once an order exists the change follows it (owner, 7 Nov 2026), and an extra on
   a started order leaves stock now, as Request more does. */
app.put("/projects/:id/lines/:itemId/materials", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const b = await body(c);
  const line = await projectLine(db(c), id, co, c.req.param("itemId"), await categoryScope(c));
  if (!line) return c.json({ error: "not_found" }, 404);
  let calculation: LineCalculation | PaintCalculation | null = null;
  let raw = Array.isArray(b.materials) ? (b.materials as Array<Record<string, unknown>>) : null;
  if (b.paint !== undefined) {
    const planned = await planPaintSave(db(c), line.id, co, b.paint);
    if (!planned.ok) return c.json({ error: "invalid_paint", message: planned.message }, 400);
    calculation = planned.value.calculation;
    raw = planned.value.materials;
  } else if (b.calculation) {
    const request = readLineCalculationRequest(b.calculation);
    if (!request.ok) return c.json({ error: "invalid_calculation", message: request.message }, 400);
    const { current, previous } = await loadLineCalculationSources(db(c), line.id, request.value.calculationId, co);
    const coverageByCode = await loadPieceCoverage(db(c), request.value.rows.map(({ code }) => code), co);
    const calculated = calculateLine(request.value, current, previous, coverageByCode);
    if (!calculated.ok) return c.json({ error: "invalid_calculation", message: calculated.message }, 400);
    calculation = calculated.value.calculation;
    raw = calculated.value.materials;
  }
  const isPaintSave = b.paint !== undefined;
  if (!raw) return c.json({ error: "invalid_materials", message: "Send the list of materials." }, 400);
  const materials = raw.map((m) => ({ code: String(m.code ?? "").trim(), qty: Math.round(Number(m.qty) * 1000) / 1000 }));
  if (materials.some((m) => !m.code || !(m.qty > 0) || m.qty >= 1e8)) return c.json({ error: "invalid_materials", message: "Every material needs a quantity above zero." }, 400);
  if (new Set(materials.map((m) => m.code)).size !== materials.length) return c.json({ error: "invalid_materials", message: "A material is listed twice." }, 400);
  const state = await lineSupplierState(db(c), line.id);
  const wrong = isPaintSave ? [] : await notRawMaterials(db(c), materials.map((m) => m.code), co);
  if (wrong.length > 0) return c.json({ error: "invalid_materials", message: `${wrong[0]} is not a Raw material SKU.` }, 400);
  const sql = sqlFor(c.env);
  if (!sql) return c.json({ error: "materials_save_failed", message: "The materials could not be saved. Try again." }, 503);
  try {
    const started = await inRenoTx(sql, (tx) => saveMaterialsAndFollow(tx, { soItemId: line.id, companyId: co, userId: userId(c), materials, calculation }));
    await activityStmt(c, id, co, "beta_line_materials", null, line.doc_no, `${state.itemCode}: ${materials.length} raw material${materials.length === 1 ? "" : "s"}`).run();
    const sb = getSupabaseService(c.env);
    for (const o of started) {
      const { data } = await sb.from("production_order_materials").select("id").eq("production_order_id", o.orderId).in("item_code", o.codes);
      const issued = await issueMaterials(sb, { orderId: o.orderId, poNumber: o.poNumber, companyId: co, performedBy: null, only: ((data ?? []) as Array<{ id: string }>).map((m) => m.id) });
      if (!issued.ok) return c.json({ error: "stock_failed", message: `Saved, but the extra did not leave stock for ${o.poNumber}: ${issued.reason}` }, 409);
    }
  } catch (e) {
    if (e instanceof RenoError) return c.json({ error: e.code, message: e.message }, e.status === 503 ? 409 : e.status);
    console.error("[renovation-beta] line materials save failed", e);
    return c.json({ error: "materials_save_failed", message: "The materials could not be saved. Try again.", detail: readDetail(e) }, 500);
  }
  return c.json(isPaintSave ? { ok: true } : { ok: true, materials, calculation });
});

/* The supplier a line is to be bought from, picked on the SO tab before its PO (owner, 3 and 4 Nov 2026), like MRP's
   per-line pick, on any line. A bound supplier's price (scm.supplier_material_bindings) becomes a contract line's cost;
   any other supplier is bound to the SKU by the pick, with no price. Kept on the line's plan, which MRP starts from. A contract
   line also keeps it on the line the PO split reads (renovation-po-split.ts), through the contract's own line edit
   (patchContract). */
app.put("/projects/:id/lines/:itemId/supplier", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const b = await body(c);
  const supplierId = typeof b.supplierId === "string" ? b.supplierId.trim() : "";
  if (!supplierId) return c.json({ error: "invalid_supplier", message: "Pick a supplier." }, 400);
  const line = await projectLine(db(c), id, co, c.req.param("itemId"), await categoryScope(c));
  if (!line) return c.json({ error: "not_found" }, 404);
  const state = await lineSupplierState(db(c), line.id);
  if (state.poNumber) return c.json({ error: "line_on_po", message: `${state.poNumber} already buys ${state.itemCode}: its supplier stays on the PO.` }, 409);
  const bound = await supplierBinding(db(c), state.itemCode, co, supplierId) ?? await bindSupplier(db(c), state.itemCode, co, supplierId);
  if (!bound) return c.json({ error: "supplier_not_found", message: "That supplier could not be found." }, 400);
  const cl = await contractLineOf(db(c), line.id);
  const user = c.get("user") as { name?: string | null; email?: string | null } | undefined;
  const sql = sqlFor(c.env);
  if (!sql) return c.json({ error: "supplier_save_failed", message: "The supplier could not be saved. Try again." }, 503);
  try {
    /* In one real transaction on postgres.js, as the contract's own route runs it (the row lock in patchContract needs
       one, and the line and its costs change together). */
    if (cl) {
      await inRenoTx(sql, (tx) => patchContract(tx, { name: user?.name ?? user?.email ?? null, staffId: String(userId(c)), companyId: co, docPrefix: "" }, cl.docNo, {
        version: cl.version, lines: [{ id: cl.lineId, supplierId, ...(bound.priceSen > 0 ? { unitCostSen: bound.priceSen } : {}) }],
      }));
    }
    await saveLineSupplier(db(c), line.id, co, userId(c), supplierId);
    await activityStmt(c, id, co, "beta_line_supplier", null, line.doc_no, `${state.itemCode}: supplier ${bound.name}`).run();
  } catch (e) {
    if (e instanceof RenoError) return c.json({ error: e.code, message: e.message }, e.status === 503 ? 409 : e.status);
    console.error("[renovation-beta] line supplier save failed", e);
    return c.json({ error: "supplier_save_failed", message: "The supplier could not be saved. Try again.", detail: readDetail(e) }, 500);
  }
  return c.json({ ok: true, supplierId, supplierName: bound.name });
});

/* Where a line's goods are received, picked on the SO tab before its PO (owner, 17 Nov 2026): the SO line's warehouse,
   which MRP groups the line by and the PO it raises is delivered to. Once a PO holds the line, its location is the PO's. */
app.put("/projects/:id/lines/:itemId/warehouse", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const b = await body(c);
  const warehouseId = typeof b.warehouseId === "string" ? b.warehouseId.trim() : "";
  if (!warehouseId) return c.json({ error: "invalid_warehouse", message: "Pick a warehouse." }, 400);
  const line = await projectLine(db(c), id, co, c.req.param("itemId"), await categoryScope(c));
  if (!line) return c.json({ error: "not_found" }, 404);
  const state = await lineSupplierState(db(c), line.id);
  if (state.poNumber) return c.json({ error: "line_on_po", message: `${state.poNumber} already buys ${state.itemCode}: it is received where the PO says.` }, 409);
  const wh = await db(c).prepare(`SELECT id::text AS id, name FROM scm.warehouses WHERE id::text = ? AND company_id = ? AND is_active`)
    .bind(warehouseId, co).first<{ id: string; name: string }>();
  if (!wh) return c.json({ error: "warehouse_not_found", message: "That warehouse could not be found." }, 400);
  try {
    await db(c).prepare(`UPDATE scm.mfg_sales_order_items SET warehouse_id = ?::uuid WHERE id::text = ? AND company_id = ?`)
      .bind(wh.id, line.id, co).run();
    await activityStmt(c, id, co, "beta_line_warehouse", null, line.doc_no, `${state.itemCode}: received at ${wh.name}`).run();
  } catch (e) {
    console.error("[renovation-beta] line warehouse save failed", e);
    return c.json({ error: "warehouse_save_failed", message: "The warehouse could not be saved. Try again.", detail: readDetail(e) }, 500);
  }
  return c.json({ ok: true, warehouseId: wh.id, warehouseName: wh.name });
});

/** A read-only link for the client to the Client PO list. The token carries the project and company, signed. */
app.post("/projects/:id/client-link", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  // The client link shows every category of the project, so a role limited to some categories cannot make one.
  if ((await categoryScope(c)) !== null) {
    return c.json({ error: "category_restricted", message: "Client links show every category, so a role limited to some categories cannot make one." }, 403);
  }
  const secret = (c.env as unknown as { CONTS_SSO_SECRET?: string }).CONTS_SSO_SECRET;
  if (!secret) return c.json({ error: "link_unavailable", message: "Client links are not set up on this server yet." }, 503);
  const expiresAt = Date.now() + LINK_DAYS * 86_400_000;
  const token = await signClientLink(secret, { projectId: id, companyId: co, expiresAt });
  await activityStmt(c, id, co, "beta_client_link", null, null, `Client PO link made, valid until ${new Date(expiresAt).toISOString().slice(0, 10)}`).run();
  return c.json({ token, expiresAt: new Date(expiresAt).toISOString() });
});

// ── Site & photos, Defects as repair tickets, Timeline (BRIEF-beta-oct24 sections 5 to 8) ──

type Row = Record<string, unknown>;
const str = (v: unknown): string | null => (v == null || v === "" ? null : String(v));

async function rowsOf(c: Ctx, q: { text: string; args: unknown[] }): Promise<Row[]> {
  return (await db(c).prepare(q.text).bind(...q.args).all<Row>()).results ?? [];
}

/* The room of a sales order line: the renovation line's room, else the line's own room (Conts rooms, mig 0112), else its location.
   Real columns, not to_jsonb(l): the jsonb form cannot use idx_reno_doc_lines_so_item and read the whole table per line
   (2 to 9 s per Site & photos load on production, 1 Nov 2026). */
const LINE_AREA = `coalesce(nullif(trim((SELECT l.room FROM scm.reno_doc_lines l WHERE l.so_item_id = i.id LIMIT 1)), ''), nullif(trim(to_jsonb(i)->>'room'), ''), nullif(trim(i.location), ''))`;

/** Every DO and goods receipt of the project (the same sets as its Procurement details), each with the rooms of the
    lines it carries and every photo on it: the driver's POD, the site team's receipt photos and files added to it. */
async function siteDeliveries(c: Ctx, projectId: number, companyId: number): Promise<{ areas: string[]; deliveries: SiteDelivery[] }> {
  const q = (sql: string) => projectDocSql(sql, projectId, companyId);
  const [soAreas, dos, grs, doAreas, grAreas, sitePhotos, doReceipts] = await Promise.all([
    rowsOf(c, q(`SELECT ${LINE_AREA} AS area FROM scm.mfg_sales_order_items i
                  WHERE i.doc_no IN (SELECT doc_no FROM scm.mfg_sales_orders WHERE project_id = ?1 AND company_id = ?2) AND NOT i.cancelled
                  ORDER BY i.doc_no, i.line_no NULLS LAST, i.created_at, i.id`)),
    rowsOf(c, q(`SELECT d.id::text AS id, d.do_number AS no, ${TS("coalesce(d.delivered_at, d.signed_at, d.dispatched_at)")} AS at,
                        d.do_date::text AS made_on, d.status::text AS status, d.so_doc_no,
                        coalesce(nullif(trim(d.note), ''), nullif(trim(d.notes), '')) AS note, nullif(trim(d.driver_name), '') AS driver
                   FROM scm.delivery_orders d WHERE d.id IN (__DOS__) AND d.status::text <> 'CANCELLED'`)),
    rowsOf(c, q(`SELECT g.id::text AS id, g.grn_number AS no, ${TS("coalesce(g.site_received_at, (g.received_at::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur'))")} AS at,
                        g.status::text AS status, sup.name AS supplier, po.po_number, g.purchase_order_id::text AS po_id,
                        nullif(concat_ws(E'\n', nullif(trim(g.site_notes), ''), nullif(trim(g.notes), '')), '') AS note, nullif(trim(g.delivery_note_ref), '') AS supplier_ref,
                        (SELECT json_agg(DISTINCT x.purchase_order_id::text) FROM scm.grn_items gi JOIN scm.purchase_order_items x ON x.id = gi.purchase_order_item_id
                          WHERE gi.grn_id = g.id) AS po_ids
                   FROM scm.grns g LEFT JOIN scm.suppliers sup ON sup.id = g.supplier_id LEFT JOIN scm.purchase_orders po ON po.id = g.purchase_order_id
                  WHERE g.id IN (__GRS__) AND g.status::text NOT IN ('CANCELLED', 'DRAFT')`)),
    rowsOf(c, q(`SELECT x.delivery_order_id::text AS doc_id, ${LINE_AREA} AS area, x.so_item_id::text AS so_item_id, NULL::text AS po_line_id, x.qty::numeric AS qty
                   FROM scm.delivery_order_items x LEFT JOIN scm.mfg_sales_order_items i ON i.id = x.so_item_id
                  WHERE x.delivery_order_id IN (__DOS__) ORDER BY x.line_no, x.id`)),
    rowsOf(c, q(`SELECT gi.grn_id::text AS doc_id, ${LINE_AREA} AS area, x.so_item_id::text AS so_item_id, gi.purchase_order_item_id::text AS po_line_id, gi.qty_received::numeric AS qty
                   FROM scm.grn_items gi JOIN scm.purchase_order_items x ON x.id = gi.purchase_order_item_id
                   LEFT JOIN scm.mfg_sales_order_items i ON i.id = x.so_item_id
                  WHERE gi.grn_id IN (__GRS__) ORDER BY gi.created_at, gi.id`)),
    rowsOf(c, { text: `SELECT ph.id::text AS id, ph.grn_id::text AS grn_id, ph.location, ph.r2_key, ph.caption, ph.kind, ${TS("coalesce(ph.taken_at, ph.created_at)")} AS at
                         FROM scm.grn_site_photos ph WHERE ph.project_id = ? ORDER BY ph.created_at`, args: [projectId] }),
    /* The receipts behind each DO, by the sales order line both carry or the on-site pairing: their site photos reach the DO. */
    rowsOf(c, q(`SELECT di.delivery_order_id::text AS do_id, gi.grn_id::text AS grn_id
                   FROM scm.delivery_order_items di JOIN scm.purchase_order_items x ON x.so_item_id = di.so_item_id
                   JOIN scm.grn_items gi ON gi.purchase_order_item_id = x.id
                  WHERE di.delivery_order_id IN (__DOS__)
                 UNION SELECT t.do_id::text, t.grn_id::text FROM scm.onsite_twins t WHERE t.do_id IN (__DOS__)`)),
  ]);
  const ready = await attachmentsReady(db(c)).catch(() => false);
  const docRefs = [
    ...dos.map((d) => ({ type: "delivery_order" as const, id: String(d.id) })),
    ...grs.map((g) => ({ type: "goods_received" as const, id: String(g.id) })),
  ];
  // The uploads, the linked files and every delivery order's proof of delivery: three reads sent together, not one per order.
  const [attached, linked, podsByDo] = await Promise.all([
    ready ? listFilesFor(db(c), docRefs, companyId) : Promise.resolve(new Map<string, DocFile[]>()),
    ready ? linkedFilesFor(db(c), docRefs, companyId) : Promise.resolve(new Map<string, Array<DocFile & { key: string }>>()),
    podFilesFor(db(c), dos.map((d) => String(d.id))).catch(() => new Map<string, Array<DocFile & { key: string }>>()),
  ]);
  const areasOf = (rows: Row[], id: string) => uniqueAreas(rows.filter((r) => r.doc_id === id).map((r) => str(r.area)));
  const linesOf = (rows: Row[], id: string): DeliveryLine[] => rows.filter((r) => r.doc_id === id)
    .map((r) => ({ soItemId: str(r.so_item_id), poLineId: str(r.po_line_id), qty: Number(r.qty ?? 0) }));
  const docPath = (type: DeliveryType, docId: string, fileId: string) =>
    `/api/renovation/${projectId}/document-files/${type}/${encodeURIComponent(docId)}/${encodeURIComponent(fileId)}`;
  /* A drop-ship delivery's POD is its site receipt's photos: one picture, shown once. */
  const siteKeys = new Set(sitePhotos.map((p) => String(p.r2_key)));
  const uploads = (type: DeliveryType, docId: string): SitePhoto[] => [...(attached.get(`${type}:${docId}`) ?? []), ...(linked.get(`${type}:${docId}`) ?? []).filter((f) => !siteKeys.has(f.key))].map((f) => ({
    id: `${type}-${docId}-${f.id}`, path: docPath(type, docId, f.id), name: f.caption || f.name, image: f.kind === "image", kind: mediaKindOf(f.mime, f.name),
    area: null, at: f.at || null, source: f.source === "pod" ? "pod" as const : "upload" as const, ...(f.from ? { from: f.from } : {}),
  }));
  const siteShot = (p: Row, prefix = ""): SitePhoto => ({
    id: `${prefix}site-${String(p.id)}`, path: `/api/renovation/${projectId}/files?key=${encodeURIComponent(String(p.r2_key))}`,
    name: str(p.caption) ?? (p.kind === "supplier_do" ? "Supplier delivery order" : "Site photo"), image: isImageName(String(p.r2_key)), kind: mediaKindOf(null, String(p.r2_key)),
    area: str(p.location), at: str(p.at), source: "site" as const,
  });

  const out: SiteDelivery[] = [];
  for (const d of dos) {
    const id = String(d.id);
    const photos: SitePhoto[] = [];
    const pods = podsByDo.get(id) ?? [];
    for (const pod of pods) {
      photos.push({ id: `${pod.id}-${id}`, path: docPath("delivery_order", id, pod.id), name: "Proof of delivery", image: true, kind: "image", area: null, at: pod.at || null, source: "pod" });
    }
    photos.push(...uploads("delivery_order", id));
    const receipts = new Set(doReceipts.filter((r) => r.do_id === id).map((r) => String(r.grn_id)));
    const podKeys = new Set(pods.map((p) => p.key));
    photos.push(...sitePhotos.filter((p) => receipts.has(String(p.grn_id)) && !podKeys.has(String(p.r2_key))).map((p) => siteShot(p, `do-${id}-`)));
    out.push({
      type: "delivery_order", id, no: String(d.no), at: str(d.at) ?? str(d.made_on), status: String(d.status), from: str(d.so_doc_no), poNumber: null, poIds: [],
      areas: areasOf(doAreas, id), lines: linesOf(doAreas, id), photos, note: str(d.note), driver: str(d.driver), supplierRef: null,
    });
  }
  for (const g of grs) {
    const id = String(g.id);
    const site: SitePhoto[] = sitePhotos.filter((p) => p.grn_id === id).map((p) => siteShot(p));
    const poIds = uniqueAreas([str(g.po_id), ...(Array.isArray(g.po_ids) ? (g.po_ids as unknown[]).map(str) : [])]);
    out.push({
      type: "goods_received", id, no: String(g.no), at: str(g.at), status: String(g.status), from: str(g.supplier), poNumber: str(g.po_number), poIds,
      areas: uniqueAreas([...areasOf(grAreas, id), ...site.map((p) => p.area)]), lines: linesOf(grAreas, id), photos: [...site, ...uploads("goods_received", id)],
      note: str(g.note), driver: null, supplierRef: str(g.supplier_ref),
    });
  }
  return { areas: uniqueAreas(soAreas.map((r) => str(r.area))), deliveries: sortDeliveries(out) };
}

app.get("/projects/:id/site", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  try {
    if (!(await docFlowColumnsReady(db(c)).catch(() => false))) return c.json({ ready: false, areas: [], deliveries: [] });
    return c.json({ ready: true, ...(await siteDeliveries(c, id, co)) });
  } catch (e) {
    console.error("[renovation-beta] site read failed", e);
    return c.json({ error: "renovation_read_failed", message: "The deliveries and their photos could not be read. Try again.", detail: readDetail(e) }, readStatus(e));
  }
});

/* Defects as repair tickets: everything the board and the ticket show, with who fixes it. */
app.get("/projects/:id/defects", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  try {
    const rows = await db(c).prepare(
      `SELECT d.id::int AS id, d.phase, d.location, d.item_description, d.trade, d.due_date::text AS due_date, d.reported_at, u.name AS reported_by_name,
              d.photo_r2_key, d.after_photo_r2_key, ${TS("d.fixed_at")} AS fixed_at, fu.name AS fixed_by_name, ${TS("d.closed_at")} AS closed_at,
              cu.name AS closed_by_name, d.redo_count::int AS redo_count, d.assignee_person_id::int AS assignee_id, ap.name AS assignee_name, ap.phone AS assignee_phone,
              (SELECT a.note FROM project_activity a WHERE a.project_id = d.project_id AND a.action = 'beta_defect_redo' AND a.to_value = d.item_description
                ORDER BY a.id DESC LIMIT 1) AS last_redo_note
         FROM project_defects d
         LEFT JOIN users u ON u.id = d.reported_by
         LEFT JOIN users fu ON fu.id = d.fixed_by
         LEFT JOIN users cu ON cu.id = d.closed_by
         LEFT JOIN project_people ap ON ap.id = d.assignee_person_id
        WHERE d.project_id = ? AND d.archived_at IS NULL ORDER BY d.id`,
    ).bind(id).all<Row>();
    const media = await mediaRows(c, id);
    return c.json({
      defects: (rows.results ?? []).map((d) => ({
        id: Number(d.id), phase: String(d.phase), location: str(d.location), description: str(d.item_description), trade: str(d.trade), dueDate: str(d.due_date),
        reportedAt: str(d.reported_at), reportedByName: str(d.reported_by_name), photoKey: str(d.photo_r2_key), afterPhotoKey: str(d.after_photo_r2_key),
        fixedAt: str(d.fixed_at), fixedByName: str(d.fixed_by_name), closedAt: str(d.closed_at), closedByName: str(d.closed_by_name), redoCount: Number(d.redo_count ?? 0),
        assigneeId: d.assignee_id == null ? null : Number(d.assignee_id), assigneeName: str(d.assignee_name), assigneePhone: str(d.assignee_phone),
        lastRedoNote: str(d.last_redo_note),
        ...defectMedia(id, d, media),
      })),
    });
  } catch (e) {
    console.error("[renovation-beta] defects read failed", e);
    return c.json({ error: "renovation_read_failed", message: "The defects could not be read. Try again.", detail: readDetail(e) }, readStatus(e));
  }
});

const DEFECT_PATCH_COLUMNS = {
  assigneePersonId: ["assignee_person_id", "?::bigint"], trade: ["trade", "?::text"], dueDate: ["due_date", "?::date"],
  location: ["location", "?::text"], description: ["item_description", "?::text"],
} as const satisfies Record<keyof DefectPatch, readonly [string, string]>;

app.patch("/defects/:defectId", requirePermission("projects.write"), async (c) => {
  const defectId = parseId(c.req.param("defectId"));
  if (!defectId) return c.json({ error: "invalid_id" }, 400);
  const d = await defectOf(c, defectId);
  if (!d) return c.json({ error: "not_found" }, 404);
  if (d.closed_at) return c.json({ error: "defect_closed", message: "This problem is already closed." }, 409);
  const v = cleanDefectPatch(await body(c));
  if (!v.ok) return c.json({ error: v.error, message: v.message }, 400);
  const personId = v.value.assigneePersonId;
  const people = await companyPeople(c, d.company_id, personId == null ? [] : [personId]);
  if (!people) return c.json(PERSON_REFUSAL, 400);
  const sent = (Object.keys(DEFECT_PATCH_COLUMNS) as Array<keyof DefectPatch>).filter((k) => k in v.value);
  const note = defectPatchNote(v.value, personId == null ? null : people.get(personId) ?? null);
  const row = await db(c).prepare(
    `WITH u AS (UPDATE project_defects SET ${sent.map((k) => `${DEFECT_PATCH_COLUMNS[k][0]} = ${DEFECT_PATCH_COLUMNS[k][1]}`).join(", ")}
                 WHERE id = ? AND closed_at IS NULL RETURNING id, item_description),
          a AS (INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
                SELECT ?::bigint, 'beta_defect_changed', NULL, u.item_description, ?::text, ?::bigint, ?::bigint FROM u)
     SELECT id::int AS id FROM u`,
  ).bind(...sent.map((k) => v.value[k] ?? null), defectId, d.project_id, note, userId(c), d.company_id).first<{ id: number }>();
  if (!row) return c.json({ error: "defect_changed", message: "Someone else just changed this problem. Reload and look again." }, 409);
  return c.json({ ok: true });
});

/** Beta's own Timeline: the engine's timeline, each entry filed under what it is about, plus the rest of the document
    chain: quotations, sales orders, production Start and Complete, invoices, payments, variation orders, deliveries
    and site receipts. */
async function betaTimelineExtras(c: Ctx, projectId: number, companyId: number): Promise<TimelineEntry[]> {
  const q = (sql: string) => projectDocSql(sql, projectId, companyId);
  const hidden = !sellingMoneyVisible(c.get("user"));
  const safe = (p: Promise<Row[]>): Promise<Row[]> => p.catch((e: unknown) => { if (isMissingRelation(e)) return []; throw e; });
  const [quotes, sos, orders, invoices, pays, vos, dos, grs] = await Promise.all([
    safe(rowsOf(c, q(`SELECT q.id::text AS id, q.quote_no, q.status::text AS status, q.current_rev, ${TS("q.created_at")} AS created_at,
                             (SELECT r.doc_date::date::text FROM scm.reno_quotation_revisions r WHERE r.quotation_id = q.id AND r.rev_no = q.current_rev) AS doc_date
                        FROM scm.reno_quotations q WHERE q.project_id = ?1 AND q.company_id = ?2`))),
    safe(rowsOf(c, q(`SELECT doc_no, so_date::date::text AS so_date, ${TS("created_at")} AS created_at, status::text AS status, local_total_sen::bigint AS total_sen
                        FROM scm.mfg_sales_orders WHERE project_id = ?1 AND company_id = ?2`))),
    /* Complete makes its GR and DO a moment before it stamps the order: it sits at the first of them, so it reads before them. */
    safe(rowsOf(c, q(`SELECT o.id::text AS id, o.po_number AS no, o.status::text AS status, po.po_number AS po_no, ${TS("o.actual_start_at")} AS started_at,
                             o.actual_start_by_name AS started_by, ${TS("least(o.received_at, g.created_at, d.created_at)")} AS done_at
                        FROM scm.production_orders o LEFT JOIN scm.purchase_orders po ON po.id = o.source_po_id
                        LEFT JOIN scm.grns g ON g.id = o.completion_grn_id LEFT JOIN scm.delivery_orders d ON d.id = o.completion_do_id
                       WHERE o.company_id = ?2 AND o.status::text <> 'CANCELLED' AND (o.project_id = ?1 OR o.source_po_id IN (__POS__))`))),
    safe(rowsOf(c, q(`SELECT s.id::text AS id, s.invoice_number, s.invoice_date::date::text AS invoice_date, ${TS("s.created_at")} AS created_at, s.status::text AS status,
                             s.total_sen::bigint AS total_sen
                        FROM scm.sales_invoices s WHERE s.id IN (__SIS__)`))),
    hidden ? Promise.resolve([] as Row[]) : safe(rowsOf(c, q(
      `SELECT p.id::text AS id, p.so_doc_no, p.paid_at::date::text AS paid_on, ${TS("p.created_at")} AS created_at, p.amount_sen::bigint AS amount_sen, p.method::text AS method
         FROM scm.mfg_sales_order_payments p WHERE p.so_doc_no IN (SELECT doc_no FROM scm.mfg_sales_orders WHERE project_id = ?1 AND company_id = ?2)`))),
    safe(rowsOf(c, q(`SELECT v.id::text AS id, v.vo_no, v.title, v.status, v.net_sen::bigint AS net_sen, ${TS("v.created_at")} AS created_at,
                             ${TS("v.approved_at")} AS approved_at, v.approved_by, v.signed_name
                        FROM scm.reno_variation_orders v
                       WHERE v.company_id = ?2 AND v.so_doc_no IN (SELECT doc_no FROM scm.mfg_sales_orders WHERE project_id = ?1 AND company_id = ?2)`))),
    safe(rowsOf(c, q(`SELECT d.id::text AS id, d.do_number, ${TS("d.delivered_at")} AS delivered_at, d.pod_r2_key, d.pod_photo_keys,
                             d.signature_data IS NOT NULL AS signed
                        FROM scm.delivery_orders d WHERE d.id IN (__DOS__) AND d.delivered_at IS NOT NULL`))),
    safe(rowsOf(c, q(`SELECT g.id::text AS id, g.grn_number, ${TS("g.site_received_at")} AS at, sup.name AS supplier, g.customer_signer_name,
                             (SELECT count(*) FROM scm.grn_site_photos ph WHERE ph.grn_id = g.id)::int AS photos
                        FROM scm.grns g LEFT JOIN scm.suppliers sup ON sup.id = g.supplier_id
                       WHERE g.id IN (__GRS__) AND g.received_at_site AND g.site_received_at IS NOT NULL`))),
  ]);
  /* The photos behind a delivery prove it too: a production order's photos are its POD, a twin's POD is shared. */
  const proof: Map<string, DocFile[]> = await attachmentsReady(db(c)).catch(() => false)
    ? await linkedFilesFor(db(c), [
      ...dos.map((d) => ({ type: "delivery_order" as const, id: String(d.id) })),
      ...grs.map((g) => ({ type: "goods_received" as const, id: String(g.id) })),
    ], companyId)
    : new Map<string, DocFile[]>();
  const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? "" : "s"}`;
  const out: TimelineEntry[] = [];
  const add = (id: string, when: { at: string; dateOnly: boolean } | null, category: TimelineCategory, title: string, body: string | null, by: string | null, doc: TimelineDoc) => {
    if (when) out.push({ id, at: when.at, dateOnly: when.dateOnly, category, title, body, by, doc });
  };
  const moment = (at: unknown) => { const s = str(at); return s ? { at: s, dateOnly: false } : null; };
  for (const x of quotes) {
    const no = String(x.quote_no);
    add(`quotation:${String(x.id)}`, datedAt(x.doc_date, x.created_at), "sales", `Quotation ${no}`,
      [statusWords(x.status), Number(x.current_rev) > 1 ? `Revision ${String(x.current_rev)}` : null].filter(Boolean).join(" · ") || null, null, { kind: "quotation", id: String(x.id), no });
  }
  for (const s of sos) {
    const no = String(s.doc_no);
    add(`so:${no}`, datedAt(s.so_date, s.created_at), "sales", `Sales order ${no}`,
      [hidden || s.total_sen == null ? null : money(Number(s.total_sen)), statusWords(s.status)].filter(Boolean).join(" · ") || null, null, { kind: "so", id: no, no });
  }
  for (const o of orders) {
    const doc = { kind: "production" as const, id: String(o.id), no: String(o.no) };
    const made = str(o.po_no) ? `From ${String(o.po_no)}` : null;
    add(`prod:${doc.id}:start`, moment(o.started_at), "production", `Production started: ${doc.no}`, made, str(o.started_by), doc);
    if (o.status === "RECEIVED") add(`prod:${doc.id}:done`, moment(o.done_at), "production", `Production completed: ${doc.no}`, made, null, doc);
  }
  for (const s of invoices) {
    const no = String(s.invoice_number);
    add(`si:${String(s.id)}`, datedAt(s.invoice_date, s.created_at), "sales", `Sales invoice ${no}`,
      [hidden || s.total_sen == null ? null : money(Number(s.total_sen)), statusWords(s.status)].filter(Boolean).join(" · ") || null, null, { kind: "invoice", id: String(s.id), no });
  }
  for (const p of pays) {
    add(`pay:${String(p.id)}`, datedAt(p.paid_on, p.created_at), "sales", `Payment received ${money(Number(p.amount_sen ?? 0))}`,
      [statusWords(p.method), str(p.so_doc_no)].filter(Boolean).join(" · ") || null, null, { kind: "payment", id: String(p.id), no: String(p.so_doc_no) });
  }
  for (const v of vos) {
    const doc = { kind: "vo" as const, id: String(v.id), no: String(v.vo_no) };
    const label = `Variation order ${doc.no}`;
    add(`vo:${doc.id}`, moment(v.created_at), "sales", `${label} drafted`,
      [str(v.title), hidden ? null : money(Number(v.net_sen ?? 0))].filter(Boolean).join(" · ") || null, null, doc);
    if (v.approved_at) add(`vo:${doc.id}:approved`, moment(v.approved_at), "sales", `${label} approved`, str(v.signed_name) ? `Signed by ${String(v.signed_name)}` : null, str(v.approved_by), doc);
  }
  for (const d of dos) {
    const id = String(d.id);
    const listed = Array.isArray(d.pod_photo_keys) ? d.pod_photo_keys.length : 0;
    const shots = (listed || (d.pod_r2_key ? 1 : 0)) + (proof.get(`delivery_order:${id}`)?.length ?? 0);
    add(`deliv:${id}`, moment(d.delivered_at), "delivery", `Delivered: ${String(d.do_number)}`,
      [shots ? plural(shots, "proof of delivery photo") : null, d.signed === true ? "signed" : null].filter(Boolean).join(" · ") || "No proof of delivery yet", null,
      { kind: "do", id, no: String(d.do_number) });
  }
  for (const g of grs) {
    const id = String(g.id);
    const n = Number(g.photos ?? 0) + (proof.get(`goods_received:${id}`)?.length ?? 0);
    add(`grsite:${id}`, moment(g.at), "delivery", `Received on site: ${String(g.grn_number)}`,
      [str(g.supplier), plural(n, "photo"), str(g.customer_signer_name) ? `signed by ${String(g.customer_signer_name)}` : null].filter(Boolean).join(" · "), null,
      { kind: "gr", id, no: String(g.grn_number) });
  }
  return out;
}

app.get("/projects/:id/timeline", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  try {
    const [notesReady, docsReady] = await Promise.all([timelineNotesReady(db(c)), docFlowColumnsReady(db(c)).catch(() => false)]);
    const [base, extra] = await Promise.all([
      readProjectTimeline(db(c), id, co, { docsReady, notesReady }),
      docsReady ? betaTimelineExtras(c, id, co) : Promise.resolve([] as TimelineEntry[]),
    ]);
    const entries = chainTimeline([...base, ...extra].map((e) => ({ ...e, category: betaCategory(e) }))).map(plainEntry);
    return c.json({ entries });
  } catch (e) {
    console.error("[renovation-beta] timeline read failed", e);
    return c.json({ error: "renovation_read_failed", message: "The project's timeline could not be read. Try again.", detail: readDetail(e) }, readStatus(e));
  }
});

// ── Photos and videos without a document of their own (services/renovation/betaMedia.ts) ──

interface MediaRow { id: string; target: string; key: string; note: string | null; at: string | null; by: string | null }

async function mediaRows(c: Ctx, projectId: number): Promise<MediaRow[]> {
  const r = await db(c).prepare(
    `SELECT a.id::text AS id, a.from_value AS target, a.to_value AS key, a.note, a.created_at::text AS at, u.name AS by
       FROM project_activity a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.project_id = ? AND a.action = '${MEDIA_ACTION}' AND a.archived_at IS NULL AND a.to_value IS NOT NULL ORDER BY a.id`,
  ).bind(projectId).all<MediaRow>();
  return r.results ?? [];
}

export interface DefectMediaItem { key: string; path: string; kind: "image" | "video" | "file"; name: string; at: string | null }

const fileUrl = (projectId: number, key: string): string => `/api/renovation/${projectId}/files?key=${encodeURIComponent(key)}`;

/** A defect's before photos (its own photo, then the others) and its after photos of the current round. */
function defectMedia(projectId: number, d: Row, media: readonly MediaRow[]): { before: DefectMediaItem[]; after: DefectMediaItem[] } {
  const id = Number(d.id);
  const round = Number(d.redo_count ?? 0);
  const one = (key: string, name: string, mime: string | null, at: string | null): DefectMediaItem =>
    ({ key, path: fileUrl(projectId, key), kind: mediaKindOf(mime, key), name, at });
  const rowsFor = (side: "before" | "after"): DefectMediaItem[] => media.flatMap((m) => {
    const t = parseTarget(m.target);
    if (!t || t.kind !== "defect" || t.defectId !== id || t.side !== side || (side === "after" && t.round !== round)) return [];
    const meta = metaOf(m.note, m.key);
    return [one(m.key, meta.name, meta.mime, m.at)];
  });
  const before = [...(d.photo_r2_key ? [one(String(d.photo_r2_key), "Before", null, str(d.reported_at))] : []), ...rowsFor("before")];
  const after = [...(d.after_photo_r2_key ? [one(String(d.after_photo_r2_key), "After", null, str(d.fixed_at))] : []), ...rowsFor("after")];
  return { before, after };
}

/** Progress photos from the project, or the photos of one site step. The files are uploaded first (POST /api/renovation/:id/files). */
app.post("/projects/:id/media", requirePermission("projects.write"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  const b = await body(c);
  const target = parseTarget(typeof b.target === "string" ? b.target : "progress");
  if (!target || target.kind === "defect") return c.json({ error: "target_invalid", message: "Say what the photos are for." }, 400);
  if (target.kind === "task") {
    const t = await db(c).prepare(`SELECT id FROM project_trade_tasks WHERE id = ? AND project_id = ?`).bind(target.taskId, id).first();
    if (!t) return c.json({ error: "task_not_found", message: "That site step is not on this project." }, 404);
  }
  const list = cleanMediaList(b.items, id, { area: b.area, note: b.note });
  if (!list.ok) return c.json({ error: list.error, message: list.message }, 400);
  if (list.value.length === 0) return c.json({ error: "media_required", message: "Add at least one photo or video." }, 400);
  await db(c).prepare(
    `INSERT INTO project_activity (project_id, action, from_value, to_value, note, user_id, company_id)
     SELECT ?::bigint, '${MEDIA_ACTION}', ?::text, x.key, x.meta, ?::bigint, ?::bigint FROM jsonb_to_recordset(?::text::jsonb) AS x(key text, meta text)`,
  ).bind(id, targetCode(target), userId(c), co, mediaRowsJson(list.value)).run();
  return c.json({ ok: true, added: list.value.length }, 201);
});

/** Every photo and video of the project, newest first, each with what it is (progress, production, DO, GR, PO, measure,
    defect) and its area when one is known; with the project's DOs, GRs, POs and site steps for the upload form, and the
    documents that hold no photo yet, so the page can say so. */
app.get("/projects/:id/photos", requirePageAccess("projects.list"), async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "invalid_id" }, 400);
  const co = await projectCompany(c, id);
  if (co == null) return c.json({ error: "not_found" }, 404);
  try {
    const docsReady = await docFlowColumnsReady(db(c)).catch(() => false);
    const q = (sql: string) => projectDocSql(sql, id, co);
    const [site, pos, measures, defects, tasks, media] = await Promise.all([
      docsReady ? siteDeliveries(c, id, co) : Promise.resolve({ areas: [] as string[], deliveries: [] as SiteDelivery[] }),
      docsReady ? rowsOf(c, q(`SELECT po.id::text AS id, po.po_number AS no, sup.name AS supplier
                                  FROM scm.purchase_orders po LEFT JOIN scm.suppliers sup ON sup.id = po.supplier_id
                                 WHERE po.id IN (__POS__) AND po.status::text <> 'CANCELLED' ORDER BY po.po_date DESC NULLS LAST, po.po_number`)) : Promise.resolve([] as Row[]),
      rowsOf(c, { text: `SELECT f.id::text AS id, f.file_name, f.content_type, f.r2_key, ${TS("f.uploaded_at")} AS at, r.id::text AS record_id, r.kind, r.done_on::text AS done_on,
                                pp.name AS person_name, r.note
                           FROM project_design_record_files f JOIN project_design_records r ON r.id = f.record_id
                           LEFT JOIN project_people pp ON pp.id = r.person_id
                          WHERE r.project_id = ? ORDER BY f.id`, args: [id] }),
      rowsOf(c, { text: `SELECT d.id::int AS id, d.location, d.item_description, d.photo_r2_key, d.after_photo_r2_key, d.reported_at, ${TS("d.fixed_at")} AS fixed_at,
                                d.redo_count::int AS redo_count
                           FROM project_defects d WHERE d.project_id = ? AND d.archived_at IS NULL ORDER BY d.id`, args: [id] }),
      rowsOf(c, { text: `SELECT id::int AS id, label, trade_code, state FROM project_trade_tasks WHERE project_id = ? ORDER BY seq NULLS LAST, id`, args: [id] }),
      mediaRows(c, id),
    ]);
    const ready = docsReady && (await attachmentsReady(db(c)).catch(() => false));
    // A restricted role sees a PO only while it holds a line the role may see (the PO tab's own rule).
    const scope = docsReady && pos.length > 0 ? await categoryScope(c) : null;
    const shownPos = scope === null ? pos
      : keepVisiblePos(pos, (p) => String(p.id), (await loadProjectPoLines(db(c), id, co, scope)).lines.map((l) => l.poId), scope);
    const poFiles = ready && shownPos.length ? await listFilesFor(db(c), shownPos.map((p) => ({ type: "purchase_order" as const, id: String(p.id) })), co) : new Map<string, DocFile[]>();
    /* Every production order of the project, through its PO or its own project mark: its photos are on Site from the
       first day, before any GR or DO. A restricted role keeps to the POs it may see. */
    const orders = ready ? await rowsOf(c, { text: `SELECT o.id::text AS id, o.po_number AS no, g.grn_number AS gr_no, d.do_number AS do_no,
                                                           (SELECT min(pi.room) FROM scm.production_order_items pi WHERE pi.production_order_id = o.id
                                                             HAVING count(DISTINCT pi.room) = 1) AS room
                                                      FROM scm.production_orders o LEFT JOIN scm.grns g ON g.id = o.completion_grn_id
                                                      LEFT JOIN scm.delivery_orders d ON d.id = o.completion_do_id
                                                     WHERE o.company_id = ? AND o.status::text <> 'CANCELLED'
                                                       AND (o.source_po_id::text = ANY(?::text[]) OR (?::boolean AND o.project_id = ?)) ORDER BY o.po_number`,
      args: [co, textArray(shownPos.map((p) => String(p.id))), scope === null, id] }) : [];
    const orderIds = orders.map((o) => String(o.id));
    const [orderFiles, orderLines] = await Promise.all([
      listFilesFor(db(c), orderIds.map((oid) => ({ type: "production_order" as const, id: oid })), co),
      orderLineFiles(db(c), orderIds),
    ]);
    const out: ProjectPhoto[] = [];
    /* A production order's photos are also its GR's and DO's proof, on those chips; All shows each picture once, on the order's card. */
    const orderOrigin = new Set(orders.map((o) => `Production order ${String(o.no)}`));
    for (const d of site.deliveries) {
      const isDo = d.type === "delivery_order";
      const group = { key: `${isDo ? "do" : "gr"}:${d.id}`, title: `${isDo ? "DO" : "GR"} ${d.no}${!isDo && d.from ? ` · ${d.from}` : ""}` };
      const oneArea = d.areas.length === 1 ? d.areas[0] : null;
      for (const ph of d.photos) {
        out.push({
          id: ph.id, path: ph.path, kind: ph.kind, name: ph.name, at: ph.at ?? d.at, area: ph.area ?? oneArea,
          category: isDo ? "do" : "gr", label: ph.source === "pod" ? "POD" : null, group, note: null, ...(ph.from && orderOrigin.has(ph.from) ? { repeat: true } : {}),
        });
      }
    }
    for (const p of shownPos) {
      const pid = String(p.id);
      for (const f of poFiles.get(`purchase_order:${pid}`) ?? []) {
        out.push({
          id: `po-${pid}-${f.id}`, path: `/api/renovation/${id}/document-files/purchase_order/${encodeURIComponent(pid)}/${encodeURIComponent(f.id)}`,
          kind: mediaKindOf(f.mime, f.name), name: f.caption || f.name, at: f.at || null, area: null, category: "po", label: null,
          group: { key: `po:${pid}`, title: `PO ${String(p.no)}${p.supplier ? ` · ${String(p.supplier)}` : ""}` }, note: null,
        });
      }
    }
    for (const o of orders) {
      const oid = String(o.id);
      const also = [str(o.gr_no) ? `GR ${String(o.gr_no)}` : null, str(o.do_no) ? `DO ${String(o.do_no)}` : null].filter(Boolean).join(" and ");
      for (const f of [...(orderFiles.get(`production_order:${oid}`) ?? []), ...(orderLines.get(oid) ?? [])]) {
        out.push({
          id: `production-${oid}-${f.id}`, path: `/api/renovation/${id}/document-files/production_order/${encodeURIComponent(oid)}/${encodeURIComponent(f.id)}`,
          kind: mediaKindOf(f.mime, f.name), name: f.lineId ? f.name : f.caption || f.name, at: f.at || null, area: (f.lineId ? f.caption : null) || str(o.room), category: "production", label: null,
          group: { key: `production:${oid}`, title: `Production order ${String(o.no)}` }, note: also ? `Also on ${also}` : null,
        });
      }
    }
    for (const m of measures) {
      const kind = String(m.kind ?? "site_measure");
      const title = kind === "site_measure" ? "Site measure" : taskCodeLabel(kind);
      out.push({
        id: `measure-${String(m.id)}`, path: fileUrl(id, String(m.r2_key)), kind: mediaKindOf(str(m.content_type), str(m.file_name) ?? String(m.r2_key)),
        name: str(m.file_name) ?? title, at: str(m.at) ?? (m.done_on ? `${String(m.done_on)}T04:00:00Z` : null), area: null, category: "measure", label: null,
        group: { key: `measure:${String(m.record_id)}`, title: [title, str(m.person_name) ? `by ${String(m.person_name)}` : null].filter(Boolean).join(" ") }, note: str(m.note),
      });
    }
    for (const d of defects) {
      const shown = defectMedia(id, d, media);
      const group = { key: `defect:${String(d.id)}`, title: `Defect: ${str(d.item_description) ?? "no description"}` };
      shown.before.forEach((x, i) => out.push({ id: `defect-${String(d.id)}-b${i}`, path: x.path, kind: x.kind, name: x.name, at: x.at, area: str(d.location), category: "defect", label: "Before", group, note: null }));
      shown.after.forEach((x, i) => out.push({ id: `defect-${String(d.id)}-a${i}`, path: x.path, kind: x.kind, name: x.name, at: x.at, area: str(d.location), category: "defect", label: "After", group, note: null }));
    }
    const taskName = new Map(tasks.map((t) => [Number(t.id), str(t.label) ?? taskCodeLabel(String(t.trade_code ?? ""))] as const));
    for (const m of media) {
      const t = parseTarget(m.target);
      if (!t || t.kind === "defect") continue;
      const meta = metaOf(m.note, m.key);
      const step = t.kind === "task" ? taskName.get(t.taskId) ?? "Site step" : null;
      out.push({
        id: `media-${m.id}`, path: fileUrl(id, m.key), kind: mediaKindOf(meta.mime, meta.name), name: meta.name, at: m.at, area: meta.area, category: "progress",
        label: step,
        group: t.kind === "task" ? { key: `task:${t.taskId}`, title: `Site step: ${step ?? "Site step"}` } : { key: `progress:${m.at ?? m.id}:${m.by ?? ""}`, title: m.by ? `Site photos by ${m.by}` : "Site photos" },
        note: meta.note,
      });
    }
    return c.json({
      ready: docsReady,
      areas: site.areas,
      photos: sortPhotos(out),
      docs: {
        dos: site.deliveries.filter((d) => d.type === "delivery_order").map((d) => ({ id: d.id, no: d.no })),
        grs: site.deliveries.filter((d) => d.type === "goods_received").map((d) => ({ id: d.id, no: d.no })),
        pos: shownPos.map((p) => ({ id: String(p.id), no: String(p.no) })),
      },
      empty: {
        production: orders.filter((o) => !orderFiles.has(`production_order:${String(o.id)}`) && !orderLines.has(String(o.id))).map((o) => String(o.no)),
        do: site.deliveries.filter((d) => d.type === "delivery_order" && d.photos.length === 0).map((d) => d.no),
        gr: site.deliveries.filter((d) => d.type === "goods_received" && d.photos.length === 0).map((d) => d.no),
        po: shownPos.filter((p) => !poFiles.has(`purchase_order:${String(p.id)}`)).map((p) => String(p.no)),
      },
      tasks: tasks.filter((t) => t.state !== "skipped").map((t) => ({ id: Number(t.id), label: taskName.get(Number(t.id)) ?? "Site step", state: String(t.state) })),
    });
  } catch (e) {
    console.error("[renovation-beta] photos read failed", e);
    return c.json({ error: "renovation_read_failed", message: "The project's photos could not be read. Try again.", detail: readDetail(e) }, readStatus(e));
  }
});

export default app;
