// ----------------------------------------------------------------------------
// shareCalendar — the reads behind the public, no-login calendar share links
// (routes/publicContractorCalendar.ts and routes/publicBrandCalendar.ts).
//
// Both links show ONE party's confirmed events. The party is a SCOPE: a column
// of `projects` (`contractor` or `brand`) and the value the token row resolved
// to. Every read here takes that scope and re-applies it — the list, the
// single-event resolve, the floorplan files, the export rows — because RLS is
// off prod-wide and the WHERE clause IS the boundary. The value comes off the
// token row, never the request; the column is a two-member union, never a
// string, so it cannot be injected.
//
// MINIMISATION. Whitelisted columns only; no `SELECT *`, no row spread. What
// each party may see is decided by the ROUTE that calls these (a contractor
// gets the blank floorplan and no money; a brand gets the display floorplan,
// its own size and total sales), never by a flag the browser sends.
// ----------------------------------------------------------------------------
import type { Env } from "../types";

export type ShareScope = { column: "contractor" | "brand"; value: string };

export const TOKEN_RE = /^[A-Za-z0-9_-]{24,64}$/;

export const FILE_ID_RE = /^[tl][1-9][0-9]{0,11}$/;
const EVENT_ID_RE = /^[1-9][0-9]{0,11}$/;

export type ShareEvent = {
  eventId: number;
  brand: string | null;
  organizer: string | null;
  state: string | null;
  venue: string | null;
  boothNo: string | null;
  startDate: string | null;
  endDate: string | null;
  name: string | null;
};

type EventRow = {
  id: number;
  brand: string | null;
  organizer: string | null;
  state: string | null;
  venue: string | null;
  booth_no: string | null;
  start_date: string | null;
  end_date: string | null;
  name: string | null;
};

export type ShareFile = {
  fileId: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
};

type FileRow = {
  id: number;
  file_name: string | null;
  content_type: string | null;
  size_bytes: number | null;
};

type KeyRow = { r2_key: string; file_name: string | null; content_type: string | null };

export type PlanKind = "blank" | "display";

const PLAN_TITLE_LIKE: Record<PlanKind, string> = {
  blank: "blankfloorplan%",
  display: "displayfloorplan%",
};

const LIVE = `lower(status) = 'confirmed' AND archived_at IS NULL`;

export async function listShareEvents(env: Env, scope: ShareScope): Promise<ShareEvent[]> {
  // company-scope: intentionally cross-company — a pre-auth public route has no
  // session and no companyContext; the tenant boundary is the token's party
  // (`scope`), and only confirmed, non-archived, whitelisted columns leave.
  const rows = await env.DB.prepare(
    `SELECT id, brand, organizer, state, venue, booth_no, start_date, end_date, name
       FROM projects
      WHERE ${scope.column} = ?
        AND ${LIVE}
      ORDER BY start_date`
  )
    .bind(scope.value)
    .all<EventRow>();
  return rows.results.map((r) => ({
    eventId: r.id,
    brand: r.brand,
    organizer: r.organizer,
    state: r.state,
    venue: r.venue,
    boothNo: r.booth_no,
    startDate: r.start_date,
    endDate: r.end_date,
    name: r.name,
  }));
}

export async function resolveShareEvent(env: Env, scope: ShareScope, rawId: string): Promise<number | null> {
  if (!EVENT_ID_RE.test(rawId)) return null;
  // company-scope: intentionally cross-company — see listShareEvents.
  const row = await env.DB.prepare(
    `SELECT id
       FROM projects
      WHERE id = ?
        AND ${scope.column} = ?
        AND ${LIVE}`
  )
    .bind(Number(rawId), scope.value)
    .first<{ id: number }>();
  return row?.id ?? null;
}

export async function readShareEventSize(env: Env, scope: ShareScope, projectId: number): Promise<{ sizeSqm: number | null } | null> {
  // company-scope: intentionally cross-company — see listShareEvents.
  const row = await env.DB.prepare(
    `SELECT size_sqm
       FROM projects
      WHERE id = ?
        AND ${scope.column} = ?
        AND ${LIVE}`
  )
    .bind(projectId, scope.value)
    .first<{ size_sqm: number | null }>();
  return row ? { sizeSqm: row.size_sqm } : null;
}

export async function readShareEventFigures(
  env: Env,
  scope: ShareScope,
  projectId: number,
): Promise<{ sizeSqm: number | null; totalSales: number | null } | null> {
  // company-scope: intentionally cross-company — see listShareEvents.
  const row = await env.DB.prepare(
    `SELECT p.size_sqm, pf.total_sales
       FROM projects p
       LEFT JOIN project_finance pf ON pf.project_id = p.id
      WHERE p.id = ?
        AND p.${scope.column} = ?
        AND lower(p.status) = 'confirmed' AND p.archived_at IS NULL`
  )
    .bind(projectId, scope.value)
    .first<{ size_sqm: number | null; total_sales: number | null }>();
  if (!row) return null;
  return { sizeSqm: row.size_sqm, totalSales: row.total_sales };
}

const toFile = (prefix: "t" | "l") => (r: FileRow): ShareFile => ({
  fileId: `${prefix}${r.id}`,
  fileName: r.file_name || "floorplan",
  contentType: r.content_type,
  sizeBytes: r.size_bytes,
});

export async function listPlanFiles(env: Env, projectId: number, kind: PlanKind): Promise<ShareFile[]> {
  // company-scope: intentionally cross-company — `projectId` was resolved under
  // the token's party by resolveShareEvent; every statement joins to it.
  const task = await env.DB.prepare(
    `SELECT a.id, a.file_name, a.content_type, a.size_bytes
       FROM project_checklist_attachments a
       JOIN project_checklist pc ON pc.id = a.item_id
      WHERE pc.project_id = ?
        AND a.archived_at IS NULL
        AND lower(replace(pc.title, ' ', '')) LIKE ?
      ORDER BY a.uploaded_at DESC, a.id DESC`
  )
    .bind(projectId, PLAN_TITLE_LIKE[kind])
    .all<FileRow>();
  if (task.results.length) return task.results.map(toFile("t"));
  if (kind !== "blank") return [];
  const legacy = await env.DB.prepare(
    `SELECT id, file_name, mime_type AS content_type, size_bytes
       FROM project_attachments
      WHERE project_id = ?
        AND lower(category) = 'floorplan'
        AND archived_at IS NULL
      ORDER BY id ASC
      LIMIT 1`
  )
    .bind(projectId)
    .all<FileRow>();
  return legacy.results.map(toFile("l"));
}

async function planFileKey(env: Env, projectId: number, fileId: string, kind: PlanKind): Promise<KeyRow | null> {
  if (!FILE_ID_RE.test(fileId)) return null;
  const id = Number(fileId.slice(1));
  if (fileId.startsWith("t")) {
    // company-scope: intentionally cross-company — see listPlanFiles.
    return env.DB.prepare(
      `SELECT a.r2_key, a.file_name, a.content_type
         FROM project_checklist_attachments a
         JOIN project_checklist pc ON pc.id = a.item_id
        WHERE a.id = ?
          AND pc.project_id = ?
          AND a.archived_at IS NULL
          AND lower(replace(pc.title, ' ', '')) LIKE ?`
    )
      .bind(id, projectId, PLAN_TITLE_LIKE[kind])
      .first<KeyRow>();
  }
  if (kind !== "blank") return null;
  // company-scope: intentionally cross-company — see listPlanFiles.
  return env.DB.prepare(
    `SELECT r2_key, file_name, mime_type AS content_type
       FROM project_attachments
      WHERE id = ?
        AND project_id = ?
        AND lower(category) = 'floorplan'
        AND archived_at IS NULL`
  )
    .bind(id, projectId)
    .first<KeyRow>();
}

/** RFC 6266 disposition with an ASCII fallback, so a Chinese or quoted file
 *  name neither breaks the header nor is lost. */
export function contentDisposition(kind: "inline" | "attachment", fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "floorplan";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export async function streamPlanFile(
  env: Env,
  projectId: number,
  fileId: string,
  kind: PlanKind,
  download: boolean,
): Promise<Response | null> {
  const att = await planFileKey(env, projectId, fileId, kind);
  if (!att) return null;
  const obj = await env.POD_BUCKET.get(att.r2_key);
  if (!obj) return null;
  return new Response(obj.body as ReadableStream, {
    headers: {
      "Content-Type": att.content_type || obj.httpMetadata?.contentType || "application/octet-stream",
      "Content-Disposition": contentDisposition(download ? "attachment" : "inline", att.file_name || "floorplan"),
      "X-Content-Type-Options": "nosniff",
      // Token-gated: never let a shared cache hold it.
      "Cache-Control": "private, max-age=300",
    },
  });
}

/** One row of the Excel export. `totalSales` is present ONLY when the caller
 *  asked for it (the brand route); the contractor route's rows never carry the
 *  key at all, so nothing downstream can leak it by accident. */
export type ShareExportRow = {
  startDate: string | null;
  endDate: string | null;
  venue: string | null;
  state: string | null;
  organizer: string | null;
  brand: string | null;
  eventType: string | null;
  boothNo: string | null;
  sizeSqm: number | null;
  totalSales?: number | null;
};

type ExportRowDb = {
  start_date: string | null;
  end_date: string | null;
  venue: string | null;
  state: string | null;
  brand: string | null;
  event_type: string | null;
  organizer: string | null;
  booth_no: string | null;
  size_sqm: number | null;
  total_sales?: number | null;
};

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const YEAR_RE = /^\d{4}$/;

export type ExportWindow = { first: string; last: string };

export function monthBounds(month: string): ExportWindow {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${String(lastDay).padStart(2, "0")}` };
}

export function yearBounds(year: string): ExportWindow {
  return { first: `${year}-01-01`, last: `${year}-12-31` };
}

export function exportWindowFromQuery(month: string | undefined, year: string | undefined): { window: ExportWindow | null } | { error: string } {
  const m = (month ?? "").trim();
  const y = (year ?? "").trim();
  if (m && y) return { error: "Send month or year, not both." };
  if (m) return MONTH_RE.test(m) ? { window: monthBounds(m) } : { error: "Month must look like 2026-09." };
  if (y) return YEAR_RE.test(y) ? { window: yearBounds(y) } : { error: "Year must look like 2026." };
  return { window: null };
}

export type ContractorExportScope = "month" | "year";

export async function readContractorExportScope(env: Env, contractor: string): Promise<ContractorExportScope> {
  // company-scope: intentionally cross-company — the contractor picker is a
  // global lookup table, read by the party's own name (see listShareEvents).
  const row = await env.DB.prepare(
    `SELECT share_export_scope FROM project_contractors WHERE lower(name) = lower(?) ORDER BY id LIMIT 1`
  )
    .bind(contractor)
    .first<{ share_export_scope: string | null }>();
  return row?.share_export_scope === "year" ? "year" : "month";
}

export async function listShareExportRows(env: Env, scope: ShareScope, withSales: boolean, win: ExportWindow | null): Promise<ShareExportRow[]> {
  // company-scope: intentionally cross-company — see listShareEvents.
  const cols = `p.start_date, p.end_date, p.venue, p.state, p.organizer, p.brand, et.name AS event_type, p.booth_no, p.size_sqm`;
  const inMonth = win
    ? `substr(p.start_date, 1, 10) <= ? AND substr(COALESCE(p.end_date, p.start_date), 1, 10) >= ?`
    : `1 = 1`;
  const window = win ? [win.last, win.first] : [];
  const sql = withSales
    ? `SELECT ${cols}, pf.total_sales
         FROM projects p
         LEFT JOIN project_event_types et ON et.id = p.event_type_id
         LEFT JOIN project_finance pf ON pf.project_id = p.id
        WHERE p.${scope.column} = ?
          AND lower(p.status) = 'confirmed' AND p.archived_at IS NULL
          AND ${inMonth}
        ORDER BY p.start_date`
    : `SELECT ${cols}
         FROM projects p
         LEFT JOIN project_event_types et ON et.id = p.event_type_id
        WHERE p.${scope.column} = ?
          AND lower(p.status) = 'confirmed' AND p.archived_at IS NULL
          AND ${inMonth}
        ORDER BY p.start_date`;
  const rows = await env.DB.prepare(sql).bind(scope.value, ...window).all<ExportRowDb>();
  return rows.results.map((r) => {
    const out: ShareExportRow = {
      startDate: r.start_date,
      endDate: r.end_date,
      venue: r.venue,
      state: r.state,
      organizer: r.organizer,
      brand: r.brand,
      eventType: r.event_type,
      boothNo: r.booth_no,
      sizeSqm: r.size_sqm,
    };
    if (withSales) out.totalSales = r.total_sales ?? null;
    return out;
  });
}

export type SharePlanEvent = {
  eventId: number;
  name: string | null;
  venue: string | null;
  boothNo: string | null;
  startDate: string | null;
  endDate: string | null;
  files: ShareFile[];
};

type PlanManifestRow = {
  id: number;
  name: string | null;
  venue: string | null;
  booth_no: string | null;
  start_date: string | null;
  end_date: string | null;
  file_id: number;
  file_name: string | null;
  content_type: string | null;
  size_bytes: number | null;
};

export async function listDisplayPlanManifest(env: Env, scope: ShareScope, win: ExportWindow | null): Promise<SharePlanEvent[]> {
  // company-scope: intentionally cross-company — see listShareEvents.
  const inMonth = win
    ? `substr(p.start_date, 1, 10) <= ? AND substr(COALESCE(p.end_date, p.start_date), 1, 10) >= ?`
    : `1 = 1`;
  const window = win ? [win.last, win.first] : [];
  const rows = await env.DB.prepare(
    `SELECT p.id, p.name, p.venue, p.booth_no, p.start_date, p.end_date,
            a.id AS file_id, a.file_name, a.content_type, a.size_bytes
       FROM projects p
       JOIN project_checklist pc ON pc.project_id = p.id
       JOIN project_checklist_attachments a ON a.item_id = pc.id
      WHERE p.${scope.column} = ?
        AND lower(p.status) = 'confirmed' AND p.archived_at IS NULL
        AND lower(replace(pc.title, ' ', '')) LIKE ?
        AND a.archived_at IS NULL
        AND ${inMonth}
      ORDER BY p.start_date, p.id, a.uploaded_at DESC, a.id DESC`
  )
    .bind(scope.value, PLAN_TITLE_LIKE.display, ...window)
    .all<PlanManifestRow>();
  const out: SharePlanEvent[] = [];
  for (const r of rows.results) {
    let ev = out.length ? out[out.length - 1] : null;
    if (!ev || ev.eventId !== r.id) {
      ev = { eventId: r.id, name: r.name, venue: r.venue, boothNo: r.booth_no, startDate: r.start_date, endDate: r.end_date, files: [] };
      out.push(ev);
    }
    ev.files.push({ fileId: `t${r.file_id}`, fileName: r.file_name ?? `file-${r.file_id}`, contentType: r.content_type, sizeBytes: r.size_bytes });
  }
  return out;
}

export type ShareExportKind = ShareScope["column"] | "brand_floorplans";

export async function logShareExport(
  env: Env,
  kind: ShareExportKind,
  subject: string,
  token: string,
  ip: string,
  rowCount: number,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO share_export_log (kind, subject, token, ip, row_count)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind(kind, subject, token, ip, rowCount)
    .run();
}
