import { Hono, type Context } from "hono";
import type { Env } from "../types";
import { requirePermission } from "../middleware/auth";
import { activeCompanySql } from "../scm/lib/companyScope";
import type { Db } from "../services/renovation/load";
import {
  MEDIA_PART_BYTES, MEDIA_TYPES, MEDIA_VIDEO_MAX_BYTES, mediaPartCount, videoUploadKeyOk, videoUploadRefusal,
} from "../services/renovation/betaMedia";

type Ctx = Context<{ Bindings: Env }>;

const app = new Hono<{ Bindings: Env }>();

const db = (c: Ctx): Db => c.env.DB as unknown as Db;
const userId = (c: Ctx): number => Number(c.get("user").id);
const MAX_PART_NUMBER = mediaPartCount(MEDIA_VIDEO_MAX_BYTES);

function parseId(value: string | undefined | null): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

async function projectInCompany(c: Ctx, projectId: number): Promise<boolean> {
  const project = await db(c).prepare(
    `SELECT id FROM projects WHERE id = ? AND project_kind = 'renovation'${activeCompanySql(c)}`,
  ).bind(projectId).first();
  return project != null;
}

async function readJson(c: Ctx): Promise<Record<string, unknown>> {
  return c.req.json<Record<string, unknown>>().catch(() => ({}));
}

interface UploadedPartIn { partNumber: number; etag: string }

function cleanParts(value: unknown, expectedCount: number): UploadedPartIn[] | null {
  if (!Array.isArray(value) || value.length !== expectedCount) return null;
  const parts: UploadedPartIn[] = [];
  for (const [index, entry] of value.entries()) {
    const partNumber = Number((entry as Record<string, unknown> | null)?.partNumber);
    const etag = (entry as Record<string, unknown> | null)?.etag;
    if (partNumber !== index + 1 || typeof etag !== "string" || !etag || etag.length > 200) return null;
    parts.push({ partNumber, etag });
  }
  return parts;
}

async function abortQuietly(c: Ctx, key: string, uploadId: string): Promise<void> {
  try {
    await c.env.POD_BUCKET.resumeMultipartUpload(key, uploadId).abort();
  } catch (error) {
    console.error("[beta-media-upload] abort failed", error);
  }
}

app.post("/projects/:id/media-upload", requirePermission("projects.write"), async (c) => {
  const projectId = parseId(c.req.param("id"));
  if (!projectId) return c.json({ error: "invalid_id" }, 400);
  if (!(await projectInCompany(c, projectId))) return c.json({ error: "not_found" }, 404);
  const input = await readJson(c);
  const mime = String(input.mime ?? "").split(";")[0].trim().toLowerCase();
  const sizeBytes = Number(input.size);
  const refusal = videoUploadRefusal(mime, sizeBytes);
  if (refusal) return c.json({ error: refusal.error, message: refusal.message }, refusal.status);
  const key = `renovation/${projectId}/video-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${MEDIA_TYPES[mime]}`;
  try {
    const upload = await c.env.POD_BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: mime } });
    return c.json({ key, uploadId: upload.uploadId, partSizeBytes: MEDIA_PART_BYTES, partCount: mediaPartCount(sizeBytes) }, 201);
  } catch (error) {
    console.error("[beta-media-upload] create failed", error);
    return c.json({ error: "upload_start_failed", message: "The video upload could not start. Try again." }, 502);
  }
});

app.put("/projects/:id/media-upload/part", requirePermission("projects.write"), async (c) => {
  const projectId = parseId(c.req.param("id"));
  if (!projectId) return c.json({ error: "invalid_id" }, 400);
  const key = c.req.query("key") ?? "";
  const uploadId = c.req.query("uploadId") ?? "";
  const partNumber = Number(c.req.query("part"));
  if (!videoUploadKeyOk(key, projectId) || !uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PART_NUMBER) {
    return c.json({ error: "part_invalid", message: "That part does not belong to this upload." }, 400);
  }
  if (!(await projectInCompany(c, projectId))) return c.json({ error: "not_found" }, 404);
  const partBytes = Number(c.req.header("content-length") ?? NaN);
  if (!Number.isFinite(partBytes) || partBytes <= 0 || !c.req.raw.body) return c.json({ error: "no_length", message: "The part arrived without its size. Try again." }, 411);
  if (partBytes > MEDIA_PART_BYTES) return c.json({ error: "too_large", message: "That part is too large." }, 413);
  try {
    const uploaded = await c.env.POD_BUCKET.resumeMultipartUpload(key, uploadId).uploadPart(partNumber, c.req.raw.body);
    return c.json({ partNumber: uploaded.partNumber, etag: uploaded.etag });
  } catch (error) {
    console.error("[beta-media-upload] part failed", error);
    return c.json({ error: "part_failed", message: "A part of the video did not save. Try again." }, 502);
  }
});

app.post("/projects/:id/media-upload/complete", requirePermission("projects.write"), async (c) => {
  const projectId = parseId(c.req.param("id"));
  if (!projectId) return c.json({ error: "invalid_id" }, 400);
  if (!(await projectInCompany(c, projectId))) return c.json({ error: "not_found" }, 404);
  const input = await readJson(c);
  const key = typeof input.key === "string" ? input.key : "";
  const uploadId = typeof input.uploadId === "string" ? input.uploadId : "";
  if (!videoUploadKeyOk(key, projectId) || !uploadId) return c.json({ error: "part_invalid", message: "That upload does not belong to this project." }, 400);
  const declaredBytes = Number(input.size);
  const mime = String(input.mime ?? "").split(";")[0].trim().toLowerCase();
  const refusal = videoUploadRefusal(mime, declaredBytes);
  const parts = refusal ? null : cleanParts(input.parts, mediaPartCount(declaredBytes));
  const recordId = input.recordId == null ? null : parseId(String(input.recordId));
  const recordMissing = recordId != null && !(await db(c).prepare(`SELECT id FROM project_design_records WHERE id = ? AND project_id = ?`).bind(recordId, projectId).first());
  if (refusal || !parts || (input.recordId != null && !recordId) || recordMissing) {
    await abortQuietly(c, key, uploadId);
    return c.json({ error: refusal?.error ?? "parts_invalid", message: refusal?.message ?? "The video upload was not complete. Try again." }, refusal?.status ?? 400);
  }
  let storedBytes: number;
  try {
    const stored = await c.env.POD_BUCKET.resumeMultipartUpload(key, uploadId).complete(parts);
    storedBytes = stored.size;
  } catch (error) {
    console.error("[beta-media-upload] complete failed", error);
    await abortQuietly(c, key, uploadId);
    return c.json({ error: "complete_failed", message: "The video could not be saved. Try again." }, 502);
  }
  if (storedBytes <= 0 || storedBytes > MEDIA_VIDEO_MAX_BYTES) {
    await c.env.POD_BUCKET.delete(key);
    return c.json({ error: "too_large", message: `A video can be up to ${MEDIA_VIDEO_MAX_BYTES / 1024 / 1024} MB.` }, 413);
  }
  if (recordId == null) return c.json({ key, size: storedBytes }, 201);
  const fileName = (typeof input.name === "string" ? input.name.trim().slice(0, 200) : "") || `onsite.${MEDIA_TYPES[mime]}`;
  try {
    const row = await db(c).prepare(
      `INSERT INTO project_design_record_files (record_id, project_id, file_name, content_type, size_bytes, r2_key, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id::int AS id`,
    ).bind(recordId, projectId, fileName, mime, storedBytes, key, userId(c)).first<{ id: number }>();
    return c.json({ id: row?.id, key, size: storedBytes }, 201);
  } catch (error) {
    console.error("[beta-media-upload] record insert failed", error);
    await c.env.POD_BUCKET.delete(key);
    return c.json({ error: "record_failed", message: "The video could not be added to the entry. Try again." }, 502);
  }
});

app.post("/projects/:id/media-upload/abort", requirePermission("projects.write"), async (c) => {
  const projectId = parseId(c.req.param("id"));
  if (!projectId) return c.json({ error: "invalid_id" }, 400);
  const input = await readJson(c);
  const key = typeof input.key === "string" ? input.key : "";
  const uploadId = typeof input.uploadId === "string" ? input.uploadId : "";
  if (!videoUploadKeyOk(key, projectId) || !uploadId) return c.json({ error: "part_invalid", message: "That upload does not belong to this project." }, 400);
  if (!(await projectInCompany(c, projectId))) return c.json({ error: "not_found" }, 404);
  await abortQuietly(c, key, uploadId);
  return c.json({ ok: true });
});

export default app;
