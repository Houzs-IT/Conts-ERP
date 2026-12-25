// The tier of a write route (owner's brief, 13 Dec 2026), as rules the catalog generator applies and a person reviews
// module by module. The words are generic; each system passes its own module lists, prefixes and per-route overrides
// (Conts: ../write-conts/rules.ts).
//
//   excluded  never through the connector: sign-in / OAuth / token / session, webhooks and server-to-server doors (any
//             route mounted above the staff sign-in gate), cron and internal maintenance, the connector itself,
//             dev / test / seed, and file uploads (files are handled separately).
//   NEVER     no delete, ever (owner rule, 15 Dec 2026): every HTTP DELETE, and any route whose address says delete,
//             remove, destroy, purge, trash, hide or archive (DELETE_WORD), is excluded before anything else, and no
//             per-route override lifts it. A route whose handler deletes rows (the system's delete scan) is excluded
//             too unless every place it deletes is allowed with a reason (deleteScanVerdict).
//   high      cancel / void / reverse; approve / reject / confirm / post / adjust / receive (security
//             review round 2: a decision or a stock or money movement); money (payments, refunds, invoices, bills, deposits, prices,
//             payroll, commission, claims); users / roles / permissions / access / keys / password or PIN resets;
//             mass send and anything that leaves the company (email, WhatsApp, SMS, pushes to outside systems).
//   normal    everything else.
import { fieldLabel } from "./words";
import type { CatalogEntry, DeleteOnlyWhen, DeleteScan, KeepLines, Tier, WriteMethod } from "./types";

/* ---------- no delete, ever (owner rule, 15 Dec 2026) ---------- */

/** Words in an address (or an action value) that mean taking something away. "cancel", "void", "reverse" and
 *  "deactivate" are not deletes: they keep the record. Keep in step with Property OS functions/_lib/mcpCatalog.ts. */
export const DELETE_WORD = /^(delete|deletes|deleted|remove|removes|removed|removal|destroy|purge|trash|trashed|hide|hidden|archive|archived|erase|wipe|discard|prune|cleanup|scrap|drop|merge|dedupe|dedup|revoke)$/i;
export const NO_DELETE_REASON = "delete, remove, hide or archive: the AI connector never deletes anything (owner rule, 15 Dec 2026); no switch or setting turns it on";
export const ROWS_DELETE_REASON = "it deletes rows (DELETE FROM, a soft delete or a stored file, in the handler or a helper it calls): the AI connector never deletes anything (owner rule, 15 Dec 2026)";

/** An address segment's words: split at "-", "_", "." and camelCase, ALLCAPS runs too (bulkDelete, bulkDELETE,
 *  DELETEAll -> bulk, delete / delete, all). */
const segWords = (seg: string): string[] =>
  seg.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[-_.\s]+/).filter(Boolean);
/** The roots of a delete inside a run-together word or another form of it ("deleteall", "bulkremove", "softdelete",
 *  "deletion", "archival", "unitdelete", "undoremove"). */
const DELETE_ROOT = /(delet|remov|destroy|destruct|purg|trash|archiv|erase|erasure|wipe|discard)/i;
/** The way back, not a delete: only these exact words (a known list, not "starts with un"). Keep in step with
 *  functions/_lib/mcpCatalog.ts in Property OS. */
const UNDO_WORD = /^(unarchive|unarchived|unhide|unhidden|undelete|undeleted|undo|unremove|unremoved)$/i;
const saysDeleteWord = (w: string): boolean => DELETE_WORD.test(w) || (!UNDO_WORD.test(w) && DELETE_ROOT.test(w));
const pathWords = (p: string): string[] =>
  p.split("?")[0].split("/").filter((s) => s && !s.startsWith(":") && s !== "*").flatMap(segWords);
/** Every HTTP DELETE, and any route whose path says delete, remove, destroy, purge, trash, hide, archive (DELETE_WORD,
 *  or a delete root inside a run-together word). */
export function isDeleteRoute(method: string, path: string): boolean {
  return method.toUpperCase() === "DELETE" || pathWords(path).some(saysDeleteWord);
}
/** Body keys that name the action a write takes ({ action: "delete" }, { mode: "remove" }, { status: "archived" }). */
const ACTION_WORD = /^(action|actions|op|ops|operation|operations|intent|do|verb|mode|type|kind|command|cmd|method|status|state)$/i;
/** A key names the action when one of its words does (statusCode, actionKind). */
const ACTION_KEY = { test: (k: string): boolean => segWords(k).some((w) => ACTION_WORD.test(w)) };
const saysDelete = (v: string): boolean => segWords(v).some(saysDeleteWord);
/** A flag that turns a delete on: true, 1, "true", "yes", "y", "on". */
const flagOn = (v: unknown): boolean => v === true || v === 1 || (typeof v === "string" && /^(true|yes|y|on|1)$/i.test(v.trim()));
/** A soft-delete stamp set to something ({ deleted_at: "2026-12-15" }, { archivedAt: "now" }). */
const STAMP_KEY = /^(deleted|archived|trashed|hidden|removed)_?at$/i;
/** Whether a write's body asks for a delete, at any depth (nested objects and arrays), case-insensitive: an action key
 *  whose value says delete ({ op: "deleteAll" }), a delete-word key set on ({ delete: true }, { remove: "Y" }), or a
 *  soft-delete stamp set ({ deleted_at: "..." }). A body too deep to read through is refused (review of #1768). */
export function isDeleteAction(body: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (!body || typeof body !== "object") return false;
  if (Array.isArray(body)) return body.some((x) => isDeleteAction(x, depth + 1));
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (ACTION_KEY.test(k) && typeof v === "string" && saysDelete(v)) return true;
    if (ACTION_KEY.test(k) && Array.isArray(v) && v.some((x) => typeof x === "string" && saysDelete(x))) return true;
    if (saysDelete(k) && flagOn(v)) return true;
    if (STAMP_KEY.test(k) && v !== null && v !== undefined && v !== false && v !== "") return true;
    if (v && typeof v === "object" && isDeleteAction(v, depth + 1)) return true;
  }
  return false;
}

/** A reviewed place where deleting is not a delete of anything anyone keeps, with the reason. Only two kinds count. */
export interface DeleteAllow {
  tables: readonly string[];
  soft?: boolean;
  why: "own lines" | "internal recompute";
  reason: string;
  /** Route allowances only: the lists of lines the edit replaces, each checked so none is dropped. */
  keepLines?: readonly KeepLines[];
  /** Route allowances only: offered only while the record is in this state. */
  onlyWhen?: DeleteOnlyWhen;
}

/* ---------- keep every line (a dropped line is a delete) ---------- */

const pick = (rec: unknown, key: string): unknown => {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return undefined;
  const o = rec as Record<string, unknown>;
  if (key in o) return o[key];
  for (const v of Object.values(o)) if (v && typeof v === "object" && !Array.isArray(v) && key in (v as Record<string, unknown>)) return (v as Record<string, unknown>)[key];
  return undefined;
};
const dotted = (rec: unknown, path: string): unknown => {
  const [head, ...rest] = path.split(".");
  let v: unknown = pick(rec, head);
  for (const k of rest) v = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>)[k] : undefined;
  return v;
};
const lineKey = (l: unknown, keys: readonly string[]): string | null => {
  if (typeof l === "string" || typeof l === "number") return String(l);
  if (!l || typeof l !== "object" || Array.isArray(l)) return null;
  const o = l as Record<string, unknown>;
  for (const k of keys) if ((typeof o[k] === "string" && o[k] !== "") || typeof o[k] === "number") return String(o[k]);
  return null;
};
const DEFAULT_KEYS = ["id"];
/** Null when a proposal keeps every line the record has now and the record is in the state its allowance needs; else
 *  why not. A list that is sent must be a list, and the record read before must have that list to compare with. */
export function keepLinesRefusal(e: Pick<CatalogEntry, "keepLines" | "deleteOnlyWhen">, body: unknown, before: unknown): string | null {
  if (!e.keepLines?.length && !e.deleteOnlyWhen) return null;
  if (before === null || before === undefined) return "it rewrites the record's own lines, and the record could not be read to check that none is dropped (a dropped line is a delete)";
  if (e.deleteOnlyWhen) {
    const v = dotted(before, e.deleteOnlyWhen.field);
    const val = v as string | number | boolean | null;
    if (v === undefined || (e.deleteOnlyWhen.not ?? []).includes(val) || (e.deleteOnlyWhen.is && !e.deleteOnlyWhen.is.includes(val))) return e.deleteOnlyWhen.why;
  }
  const b: Record<string, unknown> = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  for (const kl of e.keepLines ?? []) {
    if (!(kl.body in b)) {
      // A list the handler replaces even when it is left out: leaving it out drops every line (review of #1768).
      if (kl.required) return `${fieldLabel(kl.body)} must be sent, every line the record has now: without it the record's lines are all replaced by none (a dropped line is a delete)`;
      continue;
    }
    const now = b[kl.body];
    const was = pick(before, kl.before);
    if (!Array.isArray(now) || !Array.isArray(was)) return `${fieldLabel(kl.body)} replaces the record's lines, and the lines it has now could not be read to check that none is dropped (a dropped line is a delete)`;
    if (now.length < was.length) return `${fieldLabel(kl.body)} has ${now.length} line(s) and the record has ${was.length} now: the AI connector never deletes anything, so it never drops a line. Send every line`;
    if (kl.nonZero) {
      const nz = kl.nonZero;
      const skipped = now.findIndex((x) => { const v = x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>)[nz] : undefined; const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN; return !Number.isFinite(n) || n === 0; });
      if (skipped >= 0) return `line ${skipped + 1} of ${fieldLabel(kl.body)} has no ${nz}, and a line without one is not saved (a dropped line is a delete)`;
    }
    if (kl.match === "position" && kl.pinned) {
      for (let i = 0; i < was.length; i++) {
        const k = lineKey(was[i], kl.pinned.beforeKeys ?? kl.pinned.keys);
        if (k === null) return `a line of ${fieldLabel(kl.body)} has nothing to check its place by`;
        if (lineKey(now[i], kl.pinned.keys) !== k) return `line ${i + 1} of ${fieldLabel(kl.body)} must be the record's line ${i + 1} (${kl.pinned.keys[0]} ${k}), sent again in its place: lines are matched by place, so leaving one out or moving one would move what is linked to it. Add new lines after the ones it has`;
      }
    }
    if (kl.match === "keys") {
      const sent = new Set(now.map((x) => lineKey(x, kl.keys ?? DEFAULT_KEYS)).filter((k): k is string => k !== null));
      for (const w of was) {
        const k = lineKey(w, kl.beforeKeys ?? kl.keys ?? DEFAULT_KEYS);
        if (k === null) return `a line of ${fieldLabel(kl.body)} has nothing to check that it is kept by (a dropped line is a delete)`;
        if (!sent.has(k)) return `${fieldLabel(kl.body)} leaves out a line the record has now (${k}): the AI connector never deletes anything, so it never drops a line. Send every line`;
      }
    }
  }
  return null;
}
const allowCovers = (a: DeleteAllow | undefined, h: { tables: string[]; soft: boolean }): boolean =>
  !!a && a.reason.trim().length >= 20 && (["own lines", "internal recompute"] as string[]).includes(a.why) && h.tables.every((t) => a.tables.includes(t)) && (!h.soft || !!a.soft);
/** Whether every place a route deletes is allowed: by the place (a helper reviewed once, "file#function") or by the route
 *  ("METHOD /path"). A place the handler itself deletes in can only be allowed by the route. */
export function deleteScanVerdict(
  key: string,
  scan: DeleteScan,
  places: Readonly<Record<string, DeleteAllow>>,
  routes: Readonly<Record<string, DeleteAllow>>,
): { allowed: boolean; why?: string } {
  const whys = new Set<string>();
  for (const h of scan.hits) {
    const byPlace = h.where ? places[h.where] : undefined;
    const byRoute = routes[key];
    if (allowCovers(byPlace, h)) whys.add(byPlace!.why);
    else if (allowCovers(byRoute, h)) whys.add(byRoute!.why);
    else return { allowed: false };
  }
  return { allowed: true, why: [...whys].sort().join(", ") };
}

export interface TierRules {
  /** Paths never offered, by prefix, with the reason. */
  excludedPrefixes: ReadonlyArray<readonly [string, string]>;
  /** Modules where every write is high (money, people and access). */
  highModules: readonly string[];
  /** Paths where every write is high, by prefix, with the reason (outside sends, broadcasts). */
  highPrefixes: ReadonlyArray<readonly [string, string]>;
  /** Per-route decisions after review ("METHOD /path" -> tier and reason). */
  overrides: Readonly<Record<string, { tier: Tier; reason?: string }>>;
  /** When given, the ONLY routes that may be normal ("METHOD /path", reviewed one by one as low risk); every other
   *  route that is not excluded is high. A new route therefore starts high until someone reviews it. */
  normalAllow?: ReadonlySet<string>;
}

/** Segments that mark internal maintenance / dev / sync (never through the connector). */
export const INTERNAL_SEGMENT = /^(seed|seeds|test|tests|dev|debug|backfill|backfills|recompute.*|resync.*|sync.*|run-.*|cron|drain|reindex|repair.*|migrate.*|rebuild.*|refresh-all|self-heal|warm.*)$/i;
/** POST / PUT on these segments upload a file (files are handled separately). */
export const UPLOAD_SEGMENT = /^(scan-.*|upload|uploads|upload-url|presign|attachments?|photos?|files?|media|media-upload|thumb|logo|signature|slip|images?|scan|import|line-import)$/i;
/** Segments of a high-risk action. */
export const HIGH_SEGMENT =
  /^(approve.*|approval|reject.*|confirm.*|unconfirm.*|supplier-confirm|adjust.*|adjustments?|receive|receives|received|receipt|post-.*|.*-link|status|credit|release|revert|submit|apply|override|cost-anchor|cost-rates|cancel.*|void.*|reverse.*|reversal.*|archive.*|delete.*|remove.*|revoke.*|purge|wipe|write-?off|refund.*|pay|pays|payments?|payouts?|settle.*|invoice.*|bill.*|deposit.*|price.*|pricing|commission.*|payroll|salary|salaries|claims?|post|unpost|allocate.*|knock-?off|reset.*|password.*|pin|totp|permissions?|roles?|access|api-?keys?|tokens?|impersonate|send.*|email.*|whatsapp|sms|notify|broadcast|remind.*|blast|bulk.*|mass.*|push-.*|publish|outbox|autocount.*|e-?invoice.*|lhdn|submit-to-.*|track-link|survey-token|share.*|.*-share|portal-link|public-link)$/i;

export function classifyRoute(
  r: { method: WriteMethod; path: string; module: string; preAuth: boolean },
  rules: TierRules,
): { tier: Tier; reason?: string } {
  const key = `${r.method} ${r.path}`;
  // No delete, ever: before the per-route overrides, which can never lift it.
  if (isDeleteRoute(r.method, r.path)) return { tier: "excluded", reason: NO_DELETE_REASON };
  const o = rules.overrides[key] as { tier: Tier; reason?: string } | undefined;
  if (o) return o;
  if (r.preAuth) return { tier: "excluded", reason: "mounted outside the staff sign-in: a public, webhook or server-to-server door" };
  const hit = rules.excludedPrefixes.find(([p]) => r.path === p || r.path.startsWith(p + "/"));
  if (hit) return { tier: "excluded", reason: hit[1] };
  const statics = r.path.split("/").filter((s) => s && !s.startsWith(":") && s !== "*");
  if (statics.some((s) => INTERNAL_SEGMENT.test(s))) return { tier: "excluded", reason: "internal maintenance, sync or dev endpoint" };
  if ((r.method === "POST" || r.method === "PUT") && statics.slice(2).some((s) => UPLOAD_SEGMENT.test(s))) {
    return { tier: "excluded", reason: "file upload or import (files are handled separately)" };
  }
  if (rules.highModules.includes(r.module)) return { tier: "high", reason: "money, people or access module" };
  const highHit = rules.highPrefixes.find(([p]) => r.path === p || r.path.startsWith(p + "/"));
  if (highHit) return { tier: "high", reason: highHit[1] };
  const word = statics.slice(2).find((s) => HIGH_SEGMENT.test(s));
  if (word) return { tier: "high", reason: `"${word}": money, cancelling, approving, stock, access or sending outside` };
  if (rules.normalAllow && !rules.normalAllow.has(key)) return { tier: "high", reason: "not on the reviewed low-risk list, so treated as high" };
  return { tier: "normal" };
}
