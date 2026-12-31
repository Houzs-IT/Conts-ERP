/* Photos and videos in Beta: uploading a file to the project's store, recording progress / site step photos, and
   the project's whole photo list (GET /api/beta/projects/:id/photos). Server side: routes/renovationBeta.ts and
   services/renovation/betaMedia.ts. A video goes up with XMLHttpRequest and no deadline, so a slow phone network
   still finishes and the person sees it moving; a photo is shrunk on the phone first. */

import { uploadSentOff } from "../../lib/requestCorrelation";
import { humanApiError } from "../../vendor/scm/lib/authed-fetch";
import { api } from "../../api/client";
import { companyHeader } from "../../lib/activeCompany";
import { readAuthPass, readAuthToken } from "../../lib/authToken";
import { toUploadableImage } from "../../lib/heicToJpeg";
import { prepareImageForUpload } from "../../lib/imagePipeline";
import { uploadDocFile, type DocType } from "../../components/doc-attachments/docAttachmentsApi";
import { fileMime, type MediaItem, type MediaKind } from "./BetaMedia";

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
  /** The same picture is on its production order's card: its own chip shows it, All does not show it twice. */
  repeat?: boolean;
}

export interface PhotoDocs { dos: Array<{ id: string; no: string }>; grs: Array<{ id: string; no: string }>; pos: Array<{ id: string; no: string }> }

/** The project's documents that hold no photo yet, by source. */
export interface EmptySources { production: string[]; do: string[]; gr: string[]; po: string[] }

export interface PhotosView {
  ready: boolean;
  areas: string[];
  photos: ProjectPhoto[];
  docs: PhotoDocs;
  empty: EmptySources;
  tasks: Array<{ id: number; label: string; state: string }>;
}

/** What an uploaded file is recorded with. */
export interface UploadedMedia { key: string; name: string; mime: string; size: number }

const baseUrl = (import.meta.env.VITE_API_URL as string) || (import.meta.env.PROD ? "" : "https://conts-scm-engine.invalid");

function xhrSend(method: "POST" | "PUT", path: string, body: Blob, mime: string, onProgress?: (f: number) => void): Promise<Record<string, unknown>> {
  const token = readAuthToken();
  if (!token) return Promise.reject(new Error("Your session has expired. Please sign in again."));
  const pass = readAuthPass();
  const arrived = uploadSentOff();
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, `${baseUrl}${path}`);
    xhr.setRequestHeader("authorization", `Bearer ${token}`);
    if (pass) xhr.setRequestHeader("x-session-pass", pass);
    for (const [k, v] of Object.entries(companyHeader())) xhr.setRequestHeader(k, v);
    xhr.setRequestHeader("content-type", mime);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let json: Record<string, unknown> = {};
      try { json = JSON.parse(xhr.responseText) as Record<string, unknown>; } catch { /* plain text */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(json);
      else reject(new Error(humanApiError(xhr.status, xhr.responseText)));
    };
    xhr.onerror = () => reject(new Error("The upload did not reach the server. Check the connection and try again."));
    xhr.send(body);
  }).then(
    (answer) => {
      arrived(true);
      return answer;
    },
    (error: unknown) => {
      arrived(false);
      throw error;
    },
  );
}

async function xhrUpload(path: string, body: Blob, mime: string, onProgress?: (fraction: number) => void): Promise<{ key: string }> {
  const json = await xhrSend("POST", path, body, mime, onProgress);
  if (typeof json.key !== "string") throw new Error("Upload failed.");
  return { key: json.key };
}

export const VIDEO_SINGLE_REQUEST_MAX_BYTES = 90 * 1024 * 1024;
const PART_ATTEMPTS = 3;

interface VideoUploadStart { key: string; uploadId: string; partSizeBytes: number; partCount: number }
interface VideoUploadPart { partNumber: number; etag: string }

async function sendVideoPart(basePath: string, start: VideoUploadStart, partNumber: number, chunk: Blob, mime: string, onProgress: (f: number) => void): Promise<VideoUploadPart> {
  const query = `key=${encodeURIComponent(start.key)}&uploadId=${encodeURIComponent(start.uploadId)}&part=${partNumber}`;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < PART_ATTEMPTS; attempt++) {
    try {
      const json = await xhrSend("PUT", `${basePath}/part?${query}`, chunk, mime, onProgress);
      if (typeof json.etag !== "string") throw new Error("A part of the video did not save.");
      return { partNumber, etag: json.etag };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("A part of the video did not save.");
}

async function uploadVideoInParts(projectId: number, file: File, mime: string, recordId: number | null, onProgress?: (fraction: number) => void): Promise<{ key: string }> {
  const basePath = `/api/beta/projects/${projectId}/media-upload`;
  const start = await api.post<VideoUploadStart>(basePath, { mime, size: file.size });
  const parts: VideoUploadPart[] = [];
  try {
    for (let index = 0; index < start.partCount; index++) {
      const chunk = file.slice(index * start.partSizeBytes, (index + 1) * start.partSizeBytes);
      parts.push(await sendVideoPart(basePath, start, index + 1, chunk, mime, (fraction) => {
        onProgress?.((index * start.partSizeBytes + fraction * chunk.size) / file.size);
      }));
    }
    const done = await api.post<{ key: string }>(`${basePath}/complete`, { key: start.key, uploadId: start.uploadId, parts, size: file.size, mime, name: file.name, recordId });
    onProgress?.(1);
    return { key: done.key };
  } catch (error) {
    await api.post(`${basePath}/abort`, { key: start.key, uploadId: start.uploadId }).catch(() => undefined);
    throw error;
  }
}

/** One photo or video into the project's store; the key it was saved under. */
export async function uploadProjectMedia(projectId: number, kind: string, file: File, onProgress?: (f: number) => void): Promise<UploadedMedia> {
  const mime = fileMime(file);
  const path = `/api/renovation/${projectId}/files?kind=${encodeURIComponent(kind)}`;
  if (mime.startsWith("video/")) {
    const { key } = file.size > VIDEO_SINGLE_REQUEST_MAX_BYTES
      ? await uploadVideoInParts(projectId, file, mime, null, onProgress)
      : await xhrUpload(path, file, mime, onProgress);
    return { key, name: file.name, mime, size: file.size };
  }
  const jpeg = await toUploadableImage(file);
  const small = (await prepareImageForUpload(jpeg)).file;
  const type = small.type || jpeg.type || "image/jpeg";
  const { key } = await api.postBinary<{ key: string }>(path, small, type);
  onProgress?.(1);
  return { key, name: file.name, mime: type, size: small.size };
}

/** One photo or video onto a site measure record (the record's own files, which the project page shows too). */
export async function uploadMeasureFile(projectId: number, recordId: number, file: File): Promise<void> {
  const mime = fileMime(file);
  const path = `/api/renovation/${projectId}/site-measures/${recordId}/files?fileName=${encodeURIComponent(file.name)}`;
  if (mime.startsWith("video/")) {
    if (file.size > VIDEO_SINGLE_REQUEST_MAX_BYTES) await uploadVideoInParts(projectId, file, mime, recordId);
    else await xhrUpload(path, file, mime);
    return;
  }
  const jpeg = await toUploadableImage(file);
  const small = (await prepareImageForUpload(jpeg)).file;
  await api.postBinary<{ id: number }>(path, small, small.type || jpeg.type || "image/jpeg");
}

/** Several files, one after another (a phone on site has one slow line). */
export async function uploadAll(projectId: number, kind: string, files: readonly File[], onProgress?: (done: number, total: number) => void): Promise<UploadedMedia[]> {
  const out: UploadedMedia[] = [];
  for (const [i, f] of files.entries()) {
    out.push(await uploadProjectMedia(projectId, kind, f));
    onProgress?.(i + 1, files.length);
  }
  return out;
}

export const betaMediaApi = {
  photos: (projectId: number): Promise<PhotosView> => api.get<PhotosView>(`/api/beta/projects/${projectId}/photos`),
  /** Progress photos (target "progress") or a site step's ("task:<id>"). */
  record: (projectId: number, b: { target: string; items: UploadedMedia[]; area?: string | null; note?: string | null }): Promise<{ ok: true; added: number }> =>
    api.post<{ ok: true; added: number }>(`/api/beta/projects/${projectId}/media`, b),
  /** Onto a DO, GR or PO, the same storage those documents' own screens use, so the photo shows there too. */
  attachToDoc: async (type: Extract<DocType, "delivery_order" | "goods_received" | "purchase_order">, docId: string, files: readonly File[], caption?: string): Promise<number> => {
    let n = 0;
    for (const f of files) {
      await uploadDocFile(type, docId, f, caption ? { caption } : {});
      n++;
    }
    return n;
  },
};

/** A project photo as the shared media tiles take it. */
export function asMedia(p: ProjectPhoto): MediaItem {
  // Only the short marks sit on a tile; a site step's name is already the card's title.
  return { id: p.id, path: p.path, kind: p.kind, name: p.name, label: p.category === "progress" ? null : p.label, at: p.at, caption: [p.area, p.note].filter(Boolean).join(" · ") || null };
}
