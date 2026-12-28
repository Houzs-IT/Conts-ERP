import type { BetaRefusal } from "./beta";

const no = (error: string, message: string): { ok: false; error: string; message: string } => ({ ok: false, error, message });
type Json = Record<string, unknown>;

export const MEDIA_ACTION = "beta_media";
export const MEDIA_MAX_ITEMS = 20;
export const MEDIA_AREA_MAX = 120;
export const MEDIA_NOTE_MAX = 500;

export const MEDIA_IMAGE_MAX_BYTES = 15 * 1024 * 1024;
export const MEDIA_VIDEO_MAX_BYTES = 500 * 1024 * 1024;
export const MEDIA_VIDEO_SINGLE_MAX_BYTES = 95 * 1024 * 1024;
export const MEDIA_PART_BYTES = 32 * 1024 * 1024;

export const MEDIA_TYPES: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "image/heif": "heif",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/3gpp": "3gp",
};

export type MediaKind = "image" | "video" | "file";

export function mediaKindOf(mime: string | null | undefined, name?: string | null): MediaKind {
  const m = String(mime ?? "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  const n = String(name ?? "").toLowerCase();
  if (/\.(png|jpe?g|webp|gif|heic|heif)$/.test(n)) return "image";
  if (/\.(mp4|mov|webm|3gp|m4v)$/.test(n)) return "video";
  return "file";
}

export function mediaCap(mime: string): number | null {
  if (!MEDIA_TYPES[mime]) return null;
  return mime.startsWith("video/") ? MEDIA_VIDEO_SINGLE_MAX_BYTES : MEDIA_IMAGE_MAX_BYTES;
}

export function mediaPartCount(sizeBytes: number): number {
  return Math.ceil(sizeBytes / MEDIA_PART_BYTES);
}

export function videoUploadRefusal(mime: string, sizeBytes: number): { error: string; message: string; status: 400 | 413 | 415 } | null {
  if (!mime.startsWith("video/") || !MEDIA_TYPES[mime]) return { error: "bad_type", message: "Add a video (MP4, MOV or WebM).", status: 415 };
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) return { error: "bad_size", message: "The video arrived without its size. Try again.", status: 400 };
  if (sizeBytes > MEDIA_VIDEO_MAX_BYTES) return { error: "too_large", message: `A video can be up to ${MEDIA_VIDEO_MAX_BYTES / 1024 / 1024} MB.`, status: 413 };
  return null;
}

export function videoUploadKeyOk(key: string, projectId: number): boolean {
  return key.startsWith(`renovation/${projectId}/`) && /^renovation\/\d+\/video-\d+-[0-9a-f]{8}\.(mp4|mov|webm|3gp)$/.test(key);
}

export type MediaTarget =
  | { kind: "progress" }
  | { kind: "task"; taskId: number }
  | { kind: "defect"; defectId: number; side: "before" | "after"; round: number };

export function targetCode(t: MediaTarget): string {
  if (t.kind === "progress") return "progress";
  if (t.kind === "task") return `task:${t.taskId}`;
  return t.side === "before" ? `defect:${t.defectId}:before` : `defect:${t.defectId}:after:${t.round}`;
}

export function parseTarget(s: string | null | undefined): MediaTarget | null {
  const v = String(s ?? "");
  if (v === "progress") return { kind: "progress" };
  let m = /^task:(\d+)$/.exec(v);
  if (m) return { kind: "task", taskId: Number(m[1]) };
  m = /^defect:(\d+):before$/.exec(v);
  if (m) return { kind: "defect", defectId: Number(m[1]), side: "before", round: 0 };
  m = /^defect:(\d+):after:(\d+)$/.exec(v);
  if (m) return { kind: "defect", defectId: Number(m[1]), side: "after", round: Number(m[2]) };
  return null;
}

export interface MediaMeta { name: string; mime: string; size: number | null; area: string | null; note: string | null }

export interface MediaItemIn { key: string; meta: MediaMeta }

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim().slice(0, max);
  return s || null;
};

function keyOk(key: string, projectId: number): boolean {
  const prefix = `renovation/${projectId}/`;
  return key.startsWith(prefix) && key.length > prefix.length && !key.includes("..");
}

export function cleanMediaItem(x: unknown, projectId: number, shared: { area?: unknown; note?: unknown } = {}): BetaRefusal<MediaItemIn> {
  const o = (x ?? {}) as Json;
  const key = typeof o.key === "string" ? o.key.trim() : "";
  if (!keyOk(key, projectId)) return no("invalid_photo_key", "That photo does not belong to this project.");
  const mime = String(o.mime ?? "").split(";")[0].trim().toLowerCase();
  if (!MEDIA_TYPES[mime]) return no("bad_type", "Add photos or videos (MP4, MOV or WebM).");
  const size = Number(o.size);
  return {
    ok: true,
    value: {
      key,
      meta: {
        name: text(o.name, 200) ?? `file.${MEDIA_TYPES[mime]}`,
        mime,
        size: Number.isFinite(size) && size > 0 ? Math.round(size) : null,
        area: text(o.area ?? shared.area, MEDIA_AREA_MAX),
        note: text(o.note ?? shared.note, MEDIA_NOTE_MAX),
      },
    },
  };
}

export function cleanMediaList(v: unknown, projectId: number, shared: { area?: unknown; note?: unknown } = {}): BetaRefusal<MediaItemIn[]> {
  if (v == null) return { ok: true, value: [] };
  if (!Array.isArray(v)) return no("media_invalid", "The photos were not sent as a list.");
  if (v.length > MEDIA_MAX_ITEMS) return no("too_many", `Add up to ${MEDIA_MAX_ITEMS} files at a time.`);
  const out: MediaItemIn[] = [];
  for (const x of v) {
    const one = cleanMediaItem(x, projectId, shared);
    if (!one.ok) return one;
    if (!out.some((y) => y.key === one.value.key)) out.push(one.value);
  }
  return { ok: true, value: out };
}

export function metaOf(note: unknown, key: string): MediaMeta {
  let o: Json = {};
  if (typeof note === "string" && note.startsWith("{")) {
    try { o = JSON.parse(note) as Json; } catch { o = {}; }
  } else if (note && typeof note === "object") o = note as Json;
  const name = text(o.name, 200) ?? key.split("/").pop() ?? "file";
  const mime = typeof o.mime === "string" ? o.mime : "";
  const size = Number(o.size);
  return { name, mime, size: Number.isFinite(size) && size > 0 ? size : null, area: text(o.area, MEDIA_AREA_MAX), note: text(o.note, MEDIA_NOTE_MAX) };
}

export function mediaRowsJson(items: readonly MediaItemIn[]): string {
  return JSON.stringify(items.map((i) => ({ key: i.key, meta: JSON.stringify(i.meta) })));
}

export function mediaActivityText(from: string | null, note: string | null): { title: string; body: string | null } {
  const t = parseTarget(from);
  const meta = metaOf(note, "");
  const what = meta.mime.startsWith("video/") ? "Video" : "Photo";
  const where = !t ? "" : t.kind === "progress" ? " from site" : t.kind === "task" ? " to a site step" : t.side === "before" ? " to a defect (before)" : " to a defect (after the fix)";
  return { title: `${what} added${where}`, body: [meta.area, meta.note].filter(Boolean).join(" · ") || null };
}

export type PhotoCategory = "progress" | "production" | "do" | "gr" | "po" | "measure" | "defect";

export interface ProjectPhoto {
  id: string;
  path: string;
  kind: MediaKind;
  name: string;
  at: string | null;
  area: string | null;
  category: PhotoCategory;
  label: string | null;
  group: { key: string; title: string };
  note: string | null;
  repeat?: boolean;
}

export function sortPhotos(list: ProjectPhoto[]): ProjectPhoto[] {
  const t = (p: ProjectPhoto): number => (p.at ? Date.parse(p.at) : NaN);
  return list.map((p, i) => ({ p, i })).sort((a, b) => {
    const x = t(a.p);
    const y = t(b.p);
    if (Number.isNaN(x) && Number.isNaN(y)) return a.i - b.i;
    if (Number.isNaN(x)) return 1;
    if (Number.isNaN(y)) return -1;
    return y - x || a.i - b.i;
  }).map((x) => x.p);
}
