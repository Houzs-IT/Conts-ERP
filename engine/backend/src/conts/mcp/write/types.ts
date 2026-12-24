// AI Connector write actions: the shared types (owner, 13 Dec 2026: "every write function is usable through the AI
// connector, as the signed-in employee with exactly their permissions and company scope").
//
// This folder is the FRAMEWORK: confirm first, then do; one catalog entry per write route; in-app approval for the high
// tier (never from the chat); switches; the write fence's permits. It imports nothing outside this folder, so the Carres engine
// (a copy of this engine, whose migration 2029 mirrors these tables) can take the folder as it is and plug in its own
// adapter. Everything one system owns (its catalog, where its switches are stored, how it writes its audit trail, how it
// re-enters its own app as the person) comes in through `WriteAdapter` below. The Conts adapter is ../write-conts/.

export type Tier = "normal" | "high" | "excluded";
export type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";
export const WRITE_METHODS: readonly WriteMethod[] = ["POST", "PUT", "PATCH", "DELETE"];

/** What a route checks before it runs, as its own middleware records it (the system's gate-tags). The list only
 *  uses these to say what a person may do; the route itself decides again when the write runs. */
export type Gate =
  | { kind: "perm"; any: string[] }
  | { kind: "page"; key: string; level: string }
  | { kind: "area"; key: string; writeLevel: string }
  | { kind: "scm" };

/** One write route. `path` is the route pattern exactly as the app registered it (":id", ":id{[0-9]+}", ...). */
export interface CatalogEntry {
  /** Stable snake id, e.g. "scm_grns_id_hold_patch". */
  id: string;
  method: WriteMethod;
  path: string;
  /** The switch group (mcp.write.<module>). */
  module: string;
  tier: Tier;
  /** One line, plain English. */
  summary: string;
  /** The permission the route checks, in words ("projects.write", "page scm.sales.orders at edit", ...). */
  permission: string;
  gates: Gate[];
  /** The body keys the route reads. strict: only these keys may be sent; otherwise they are what the route is known to
   *  read and the route's own validation decides the rest. */
  body: { keys: string[]; strict: boolean };
  /** Fields that hold another record's id (a driver, a lorry): where its name is read, so the card names it, and an id
   *  that is not there is refused before anything is proposed. */
  ids?: Readonly<Record<string, IdField>>;
  /** The GET pattern that reads the record "before" (and after), its params in the same order; null when none. */
  read: string | null;
  /** The read is a LIST that holds the record (no GET reads it alone): the "before" is the one item whose `field`
   *  equals the write's parameter at `param` (by position; default its last), in the reply's list `in` when the reply
   *  holds several lists (else any list in it). None found, or more than one: nothing is
   *  proposed. The list is read as the person, so a record outside their company is never found. */
  readPick?: { field: string; param?: number; in?: string };
  /** The read needs query values from the body: query parameter -> body key (a read by ?supplierId=). A body without
   *  the value, or with one that is not a plain string or number, proposes nothing. */
  readQuery?: Readonly<Record<string, string>>;
  /** A POST that only adds a new record, reviewed one by one (../write-conts/rules.ts CONTS_CREATES): there is nothing
   *  to read before it, and the approval screen shows every field it will have. A high-tier create needs no read. */
  create?: boolean;
  /** A bulk action on records the body names (owner's gap brief, 16 Dec 2026): `key` holds their ids (an array, at most
   *  `max`); each is read alone through `read` (its one parameter filled with the id; `readPick` as above) as the
   *  person, so the approval screen shows every record it will change, as it is now, next to what the body sets. The
   *  approval reads them all again: any one changed, gone, or out of the person's company is stale, and nothing runs.
   *  `idType`: the route takes ids only of that type (it would skip any other without saying), so another is refused. */
  each?: { key: string; read: string; readPick?: { field: string; in?: string }; show?: readonly string[]; max?: number; idType?: "text" | "number" };
  /** A whole-run action whose route can work out what it would do without writing (gap brief: reuse the route's own
   *  dry run). `flag`: the same route with that body key set true; `path`: another route that answers the same body
   *  with the preview. Called as the person at the proposal (the approval screen shows its answer in full) and again at
   *  approval: a different answer is stale, and nothing runs. */
  preview?: { flag: string } | { path: string };
  /** The route replaces the whole record or setting with what is sent: a field left out is reset (gap brief). Every
   *  field the record read before has (top level, or inside `in`), bar `except`, must be sent, so nothing is reset
   *  silently; the approval screen shows each one, changed or kept. `nested`: fields that are objects replaced whole
   *  too (every field inside must be sent as well). */
  replaceAll?: { in?: string; except?: readonly string[]; nested?: readonly string[] };
  /** Why an excluded route is never offered. */
  reason?: string;
  /** The rows the route's handler, or a helper it calls, deletes (DELETE FROM, a soft delete, a stored file): never
   *  offered unless every place is allowed with a reason (the record's own lines, or an internal recompute). */
  deletesRows?: { tables: string[]; soft: boolean; allowed?: string };
  /** A whole-record edit that rewrites the record's own lines: every line the record has now must be sent again
   *  (a dropped line is a delete), checked against the record read before (keepLinesRefusal). */
  keepLines?: readonly KeepLines[];
  /** Offered only while the record read before is in this state (a journal rewritten in place only as a draft). */
  deleteOnlyWhen?: DeleteOnlyWhen;
}

/** One list of lines a whole-record edit replaces. `body` is the key sent, `before` the key in the record read (found
 *  at the top or one level down). "position": lines are matched by place, so the list may grow, never shrink. "keys":
 *  each line the record has now (its first `beforeKeys`, else `keys`, value; or the value itself) must be sent again. */
export interface KeepLines {
  body: string;
  before: string;
  match: "position" | "keys";
  keys?: readonly string[];
  beforeKeys?: readonly string[];
  /** The handler replaces the list even when the key is not sent (an absent list is read as an empty one), so a body
   *  without it is refused (review of #1768). */
  required?: boolean;
  /** "position" only: each line the record has now must come back in its place, naming itself (its first `keys` value
   *  equal to the old line's first `beforeKeys`, else `keys`, value). The handler carries a line's links over by place,
   *  so a reordered list would move them to another line (review of #1768). New lines go after, and need not. */
  pinned?: { keys: readonly string[]; beforeKeys?: readonly string[] };
  /** A sent line whose value here is zero (or missing) is skipped by the handler: refused as a dropped line. */
  nonZero?: string;
}
export interface IdField {
  /** The GET that lists them; with "{id}" in it, the GET that opens one. */
  from: string;
  /** What it is, in plain words ("driver"). */
  what: string;
  /** The keys that make its name, joined with a space. */
  name: readonly string[];
  /** The id and the name on the record read before, when it holds them under other keys. */
  before?: readonly [id: string, name: string];
}
export interface DeleteOnlyWhen {
  /** A dotted path in the record read before ("journalEntry.posted"). */
  field: string;
  /** Refused when the value is one of these (or missing). */
  not?: readonly (string | number | boolean | null)[];
  /** Refused unless the value is one of these (a positive list: "DRAFT only"). */
  is?: readonly (string | number | boolean | null)[];
  why: string;
}

/** What the delete scan found for one write route (the system's generator fills it in): each place that deletes ("" =
 *  the handler itself, else "file#function"), its tables, and whether it soft-deletes. */
export interface DeleteScan {
  tables: string[];
  soft: boolean;
  hits: { where: string; tables: string[]; soft: boolean }[];
}

/** A friendly tool for a common action: a thin call into propose_change. */
export interface WrapperParam {
  type: "string" | "integer" | "boolean";
  description: string;
  required?: boolean;
  enum?: string[];
  /** Fills this path parameter (by name) ... */
  pathParam?: string;
  /** ... or this body key. */
  bodyKey?: string;
}
export interface WrapperSpec {
  name: string;
  title: string;
  description: string;
  actionId: string;
  params: Record<string, WrapperParam>;
  /** Body keys always sent (e.g. { onHold: true } for "put on hold"). */
  fixed?: Record<string, unknown>;
  /** Sends outside the company (email, WhatsApp): the MCP openWorldHint. */
  openWorld?: boolean;
}

export interface WritePerson {
  id: number;
  name: string;
  email: string;
}

/** The person's connection: who, and which token and AI app (for the pending row). */
export interface WriteCaller<P extends WritePerson = WritePerson> {
  person: P;
  tokenId: string;
  clientId: string;
  /** The AI app, as the consent named it (by its return address), for the approval screen. */
  appName?: string | null;
}

export type ReadResult = { ok: true; status: number; value: unknown } | { ok: false; status: number; message: string };
export type InvokeResult = { status: number; value: unknown };

/** One audit row for one confirmed write (who, when, before, after, via ai_connector). */
export interface WriteAuditRow {
  via: "ai_connector";
  /** write = the change itself; the others are steps of the in-app approval (nothing written). */
  event: "write" | "awaiting_approval" | "approved" | "rejected" | "stale";
  appName: string | null;
  approvedInAppAt: string | null;
  personId: number;
  personEmail: string;
  actionId: string;
  confirmationId: string;
  module: string;
  tier: Tier;
  method: WriteMethod;
  path: string;
  summary: string;
  before: unknown;
  after: unknown;
  changes: unknown;
  status: number;
  ok: boolean;
}

/** The D1-shaped database handle both engines use (prepare / bind / first / run / all). */
export interface WriteDb {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<unknown>;
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    };
  };
}

/** Everything one system plugs in. */
export interface WriteAdapter<P extends WritePerson = WritePerson> {
  /** "Dream Crafter ERP": used in every message. */
  systemName: string;
  /** Where the person approves a high-tier change in the app, in words, e.g. "Dream Crafter ERP > AI actions". */
  approvalPlace: string;
  catalog: readonly CatalogEntry[];
  /** module id -> label shown on the switches. */
  modules: Readonly<Record<string, string>>;
  wrappers: readonly WrapperSpec[];
  db: WriteDb;
  /** The switches that are ON among these settings keys (mcp.write.<module>, mcp.write.high). */
  switchesOn(keys: readonly string[]): Promise<ReadonlySet<string>>;
  /** Whether this person passes these gates (advisory: the route decides again). */
  personMay(person: P, gates: readonly Gate[]): boolean;
  /** One GET as the person through the app's own route. (A `preview` is a POST: it goes through `invoke`, with its own
   *  single-use permit, never through here.) */
  readAs(person: P, path: string, query?: Readonly<Record<string, string>>): Promise<ReadResult>;
  /** The ONE write, through the app's own route, in-process, as the person, carrying the permit. */
  invoke(person: P, call: { method: WriteMethod; path: string; body: string | null; permitId: string }): Promise<InvokeResult>;
  /** Writes the audit row in the system's own audit trail. Must not throw. */
  audit(row: WriteAuditRow): Promise<void>;
  now(): number;
  /** Why this body may not go through a normal-tier entry (a value that reaches outside the company, money, a
   *  supplier), or null. Normal entries run on a chat "yes", so the few fields that would make one risky are refused
   *  here and must be done in the app. Optional: none means no extra limit. */
  normalBodyRefusal?(entry: CatalogEntry, body: Readonly<Record<string, unknown>> | null): string | null;
  /** Any tier: a field this route, or every route, never takes from an AI app (a grant, a personal ID). Why, or null. */
  bodyRefusal?(entry: CatalogEntry, body: Readonly<Record<string, unknown>> | null): string | null;
}
