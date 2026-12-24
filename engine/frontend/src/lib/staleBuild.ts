import { reportClientError } from "./errorReporter";

export function errorMessage(err: unknown): string {
  const carrier = err as { message?: unknown } | null | undefined;
  return String(carrier?.message ?? err ?? "");
}

const RECOVERABLE =
  /dynamically imported module|Loading chunk|Importing a module script failed|error loading dynamically imported|Unable to preload CSS|Failed to fetch dynamically imported|preload|module script|MIME type/i;

const DEPLOY_EVIDENCE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Loading chunk .*failed|Importing a module script failed|Unable to preload CSS|Expected a JavaScript module script/i;

export function isStaleChunkError(err: unknown): boolean {
  return RECOVERABLE.test(errorMessage(err));
}

export function isDeployStaleEvidence(err: unknown): boolean {
  return DEPLOY_EVIDENCE.test(errorMessage(err));
}

let chunkFailed = false;
const listeners = new Set<() => void>();

export function subscribeChunkFailure(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function chunkFailureSnapshot(): boolean {
  return chunkFailed;
}

export function noteChunkFailure(err: unknown): void {
  if (chunkFailed) return;
  if (!isDeployStaleEvidence(err)) return;
  chunkFailed = true;
  reportClientError(err, "chunk-load-failed");
  for (const notify of [...listeners]) notify();
}

let installed = false;

export function installChunkFailureWatch(): () => void {
  if (installed || typeof window === "undefined") return () => {};
  installed = true;
  const onPreloadError = (event: Event) => {
    noteChunkFailure((event as Event & { payload?: unknown }).payload);
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => {
    window.removeEventListener("vite:preloadError", onPreloadError);
    installed = false;
  };
}

export const CHUNK_PROBE_TIMEOUT_MS = 3_000;

/** The chunk URL the browser names in the failure — "Failed to fetch
 *  dynamically imported module: https://erp.houzscentury.com/assets3/Foo-x.js".
 *  Restricted to our OWN origin: this URL is fed to fetch(), and an error
 *  message is attacker-influenceable in principle (a third-party script's
 *  rejection can reach the same boundary), so a cross-origin probe would be a
 *  request we never meant to make. Any other error shape returns null and the
 *  caller keeps the old unconditional behaviour. */
export function chunkUrlFrom(err: unknown): string | null {
  const m = errorMessage(err).match(/\bhttps?:\/\/[^\s"'()]+\.[mc]?js\b/i);
  if (!m) return null;
  try {
    const url = new URL(m[0]);
    if (typeof window === "undefined" || url.origin !== window.location.origin) return null;
    return url.href;
  } catch {
    return null;
  }
}

export type ChunkProbe = "present" | "absent" | "unknown";

export async function probeChunk(url: string): Promise<ChunkProbe> {
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), CHUNK_PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { cache: "reload", credentials: "same-origin", signal: abort.signal });
    if (!res.ok) return "absent";
    return /javascript|ecmascript/i.test(res.headers.get("content-type") ?? "")
      ? "present"
      : "absent";
  } catch {
    return "unknown";
  } finally {
    clearTimeout(deadline);
  }
}
