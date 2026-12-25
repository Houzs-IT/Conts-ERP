// The write fence. A connector token is read-only everywhere in the app. One write gets through only when
// confirm_action has just claimed a proposal and granted a PERMIT for exactly that write: this person, this method,
// this path, this body, single use, 60 seconds, in this isolate. The system's sign-in middleware asks
// `writePermitDecision` and refuses (403) anything that is not 'write'.

import { entriesMatching } from "./catalog";
import { isDeleteAction, isDeleteRoute } from "./classify";
import type { CatalogEntry } from "./types";

export const MCP_PERMIT_HEADER = "x-mcp-write-permit";
export const PERMIT_TTL_MS = 60_000;

export interface WritePermit {
  userId: number;
  method: string;
  path: string;
  bodyHash: string;
  exp: number;
}

const permits = new Map<string, WritePermit>();

function randomId(): string {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** confirm_action grants one permit just before it makes the write. */
export async function grantWritePermit(p: { userId: number; method: string; path: string; body: string | null }, now: number): Promise<string> {
  for (const [k, v] of permits) if (v.exp <= now) permits.delete(k);
  const id = randomId();
  permits.set(id, { userId: p.userId, method: p.method.toUpperCase(), path: p.path, bodyHash: await sha256Hex(p.body ?? ""), exp: now + PERMIT_TTL_MS });
  return id;
}

/** Single use: whoever takes it, owns it. */
export function takeWritePermit(id: string | undefined | null): WritePermit | null {
  if (!id) return null;
  const p = permits.get(id) ?? null;
  permits.delete(id);
  return p;
}

const norm = (p: string) => (p.split("?")[0].replace(/\/+$/, "") || "/");

/**
 * The sign-in middleware's decision for a request carrying a connector token.
 *   'refuse'  no inner secret, or a write without a matching permit;
 *   'read'    a GET / HEAD from the connector's own tool runner;
 *   'write'   the one write confirm_action is making right now.
 */
export function writePermitDecision(x: {
  method: string;
  path: string;
  innerOk: boolean;
  permit: WritePermit | null;
  userId: number | null;
  bodyHash: string;
  now: number;
  /** The system's write catalog and whether it offers an entry: the path must fit an offered entry, and fit no entry
   *  that is not offered (a route the catalog does not know is refused). */
  catalog: readonly CatalogEntry[];
  offered: (e: CatalogEntry) => boolean;
  /** The parsed JSON body (undefined when none or not JSON). */
  body?: unknown;
}): "refuse" | "read" | "write" {
  if (!x.innerOk) return "refuse";
  const method = x.method.toUpperCase();
  if (method === "GET" || method === "HEAD") return "read";
  const p = x.permit;
  // Security review 1: a write path with any '%' is refused before it is compared (Hono decodes it before routing).
  if (!p || x.userId === null || x.path.includes("%") || p.path.includes("%")) return "refuse";
  if (p.exp <= x.now || p.userId !== x.userId || p.method !== method || norm(p.path) !== norm(x.path) || p.bodyHash !== x.bodyHash) return "refuse";
  // No delete, ever (owner rule, 15 Dec 2026), again at the door whatever the catalog says; and only a known, offered route.
  if (isDeleteRoute(method, x.path) || isDeleteAction(x.body)) return "refuse";
  const hits = entriesMatching(x.catalog, method, norm(x.path));
  // A route that is only another offered entry's dry run (its `preview.path`) takes that entry's preview permit.
  const isPreviewOf = (e: CatalogEntry) => x.catalog.some((o) => o.preview && "path" in o.preview && o.preview.path === e.path && o.method === e.method && x.offered(o));
  if (!hits.length || hits.some((e) => (!x.offered(e) && !isPreviewOf(e)) || isDeleteRoute(e.method, e.path))) return "refuse";
  return "write";
}
