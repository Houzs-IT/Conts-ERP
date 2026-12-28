import { api } from "../../api/client";
import type { DesignFile } from "../projects/renovation/simpleApi";

export type SheetKind = "2d" | "3d";

export interface BetaSheet {
  id: number; fileId: number; name: string; fileName: string; contentType: string | null; size: number | null;
  key: string | null;
  uploadedAt: string;
  url?: string | null;
  removedAt?: string | null;
  startsSet?: boolean;
}

export interface SetSheet {
  name: string;
  key: string | null;
  url: string | null;
  fileName: string;
  contentType: string | null;
  size: number | null;
  version: number;
  fromSheet: boolean;
  history: Array<{ version: number; key: string | null; url: string | null; fileName: string; uploadedOn: string }>;
}

const nameKey = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

export function sheetSetAt(files: readonly DesignFile[], sheets: readonly BetaSheet[], version: number, kind: SheetKind = "2d"): SetSheet[] {
  const versions = files.filter((f) => f.kind === kind && f.version <= version).sort((a, b) => a.version - b.version || a.id - b.id);
  const byFile = new Map<number, BetaSheet[]>();
  for (const s of sheets) byFile.set(s.fileId, [...(byFile.get(s.fileId) ?? []), s]);
  let set = new Map<string, SetSheet>();
  let fromOneFile = false;
  for (const f of versions) {
    const own = (byFile.get(f.id) ?? []).sort((a, b) => a.id - b.id);
    if (own.length === 0) {
      const k = nameKey(f.file_name);
      const entry = { version: f.version, key: f.r2_key, url: f.external_url, fileName: f.file_name, uploadedOn: f.submitted_on ?? f.uploaded_at };
      const one: SetSheet = {
        name: f.file_name, key: f.r2_key, url: f.external_url, fileName: f.file_name, contentType: f.content_type ?? null, size: f.size_bytes ?? null,
        version: f.version, fromSheet: false, history: [entry, ...(kind === "3d" ? set.get(k)?.history ?? [] : [])],
      };
      if (kind === "3d") set.set(k, one);
      else { set = new Map([[k, one]]); fromOneFile = true; }
      continue;
    }
    if (fromOneFile || own.some((sheet) => sheet.startsSet)) { set = new Map(); fromOneFile = false; }
    for (const s of own) {
      if (s.removedAt) continue;
      const k = nameKey(s.name);
      const before = set.get(k);
      const url = s.url ?? null;
      const entry = { version: f.version, key: s.key, url, fileName: s.fileName, uploadedOn: f.submitted_on ?? f.uploaded_at };
      set.set(k, {
        name: s.name, key: s.key, url, fileName: s.fileName, contentType: s.contentType, size: s.size, version: f.version, fromSheet: true,
        history: [entry, ...(before?.history ?? [])],
      });
    }
  }
  return [...set.values()];
}

export function versionWhat(files: readonly DesignFile[], sheets: readonly BetaSheet[], file: DesignFile): string {
  const own = sheets.filter((s) => s.fileId === file.id && !s.removedAt);
  const total = sheetSetAt(files, sheets, file.version, "2d").length;
  const first = !files.some((f) => f.kind === "2d" && f.version < file.version);
  if (first || own.length === 0 || own.length >= total) return `full set · ${total} ${total === 1 ? "sheet" : "sheets"}`;
  return `changed ${own.slice(0, 3).map((s) => s.name).join(", ")}${own.length > 3 ? ` +${own.length - 3} more` : ""}`;
}

export function changedAgainst(set: readonly SetSheet[], approved: readonly SetSheet[] | null): Map<string, boolean> {
  const before = new Map((approved ?? []).map((s) => [nameKey(s.name), s]));
  return new Map(set.map((s) => {
    const a = before.get(nameKey(s.name));
    return [s.name, approved == null ? false : !a || a.key !== s.key || a.url !== s.url];
  }));
}

export function removedSheetsOf(files: readonly DesignFile[], sheets: readonly BetaSheet[], kind: SheetKind = "2d"): Array<{ name: string; removedAt: string; history: Array<{ version: number; key: string | null; url: string | null; fileName: string }> }> {
  const ofKind = new Map(files.filter((f) => f.kind === kind).map((f) => [f.id, f.version]));
  const mine = sheets.filter((s) => ofKind.has(s.fileId));
  const out = new Map<string, { name: string; removedAt: string; history: Array<{ version: number; key: string | null; url: string | null; fileName: string }> }>();
  const live = new Set(mine.filter((s) => !s.removedAt).map((s) => nameKey(s.name)));
  for (const s of [...mine].sort((a, b) => b.id - a.id)) {
    if (!s.removedAt) continue;
    const k = nameKey(s.name);
    if (live.has(k)) continue;
    const e = out.get(k) ?? { name: s.name, removedAt: s.removedAt, history: [] };
    e.history.push({ version: ofKind.get(s.fileId) ?? 0, key: s.key, url: s.url ?? null, fileName: s.fileName });
    out.set(k, e);
  }
  return [...out.values()];
}

export function sheetNameOf(fileName: string): string {
  return fileName.replace(/\.[A-Za-z0-9]{1,5}$/, "").trim().slice(0, 120) || "Sheet";
}

export function linkHost(url: string): string {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return "Link"; }
  const known: Array<[RegExp, string]> = [
    [/(^|\.)kuula\.co$/, "Kuula"], [/(^|\.)matterport\.com$/, "Matterport"], [/^drive\.google\.com$|^docs\.google\.com$/, "Google Drive"],
    [/(^|\.)dropbox\.com$/, "Dropbox"], [/(^|\.)sketchfab\.com$/, "Sketchfab"], [/(^|\.)coohom\.com$/, "Coohom"], [/(^|\.)kujiale\.com$/, "Kujiale"],
    [/(^|\.)planner5d\.com$/, "Planner 5D"], [/(^|\.)onedrive\.live\.com$|1drv\.ms$|sharepoint\.com$/, "OneDrive"], [/(^|\.)youtube\.com$|^youtu\.be$/, "YouTube"],
  ];
  return known.find(([re]) => re.test(host))?.[1] ?? host;
}

export function sizeText(bytes: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface UploadedSheet { key: string; fileName: string; contentType: string; size: number }

const B = "/api/beta";
export const sheetsApi = {
  list: (projectId: number): Promise<{ ready: boolean; canRemove?: boolean; canLink?: boolean; canStartSet?: boolean; sheets: BetaSheet[] }> => api.get(`${B}/projects/${projectId}/design-sheets`),
  remove: (projectId: number, name: string, kind: SheetKind = "2d"): Promise<{ ok: true; name: string }> =>
    api.post(`${B}/projects/${projectId}/design-sheets/remove`, { name, kind }),
  restore: (projectId: number, name: string, kind: SheetKind = "2d"): Promise<{ ok: true; name: string }> =>
    api.post(`${B}/projects/${projectId}/design-sheets/restore`, { name, kind }),
  rename: (projectId: number, name: string, newName: string, kind: SheetKind = "2d"): Promise<{ ok: true; name: string }> =>
    api.post(`${B}/projects/${projectId}/design-sheets/rename`, { name, newName, kind }),
  uploadFile: (projectId: number, file: File): Promise<UploadedSheet> =>
    api.postBinary<UploadedSheet>(`${B}/projects/${projectId}/sheet-files?fileName=${encodeURIComponent(file.name)}`, file, file.type || "application/octet-stream"),
  saveVersion: (projectId: number, b: { submittedOn: string; personIds: number[]; note: string | null; sheets: Array<UploadedSheet & { name: string }>; startsSet: boolean }): Promise<{ id: number; version: number }> =>
    api.post(`${B}/projects/${projectId}/design-2d-sets`, b),
  saveLinks: (projectId: number, b: { submittedOn: string; personIds: number[]; nextPersonId: number | null; note: string | null; links: Array<{ name: string; url: string }> }): Promise<{ id: number; version: number }> =>
    api.post(`${B}/projects/${projectId}/design-3d-links`, b),
};
