// Before -> after, per field, for the person to read before they say yes; and the fingerprint confirm_action compares
// to refuse a change made in between ("stale"). Pure.
import { sha256Hex } from "./permit";
import type { CatalogEntry, IdField, ReadResult } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** A field of the record "before": on the record itself, or one level down when the route wraps it
 *  ({ salesOrder: {...} }, { data: {...} }, { project: {...} }). */
export function fieldOf(record: unknown, key: string): { found: boolean; value: unknown } {
  if (!isObj(record)) return { found: false, value: undefined };
  if (key in record) return { found: true, value: record[key] };
  for (const v of Object.values(record)) if (isObj(v) && key in v) return { found: true, value: v[key] };
  return { found: false, value: undefined };
}

/** One field, before and after, in full (security review round 2, item B: never cut; the flow refuses a value too
 *  large to show). */
export type FieldChange = { field: string; before: unknown; after: unknown };
export type ChangeKind = "create" | "update" | "delete" | "action";

export function fieldChanges(kind: ChangeKind, before: unknown, body: Obj | null): FieldChange[] {
  const keys = Object.keys(body ?? {});
  if (kind === "delete") return [{ field: "(record)", before: "exists", after: "deleted" }];
  return keys.map((k) => {
    const b = kind === "create" ? { found: false, value: undefined } : fieldOf(before, k);
    return { field: k, before: kind === "create" ? "(none)" : b.found ? b.value : "(not shown on the record)", after: body![k] };
  });
}

/** What the stale check compares besides the fields sent: the record's own keys for an id it holds under another name
 *  (driver1Id is driver_1_id on a delivery order). */
export function comparedKeys(e: Pick<CatalogEntry, "ids">, body: Obj | null): Obj | null {
  if (!body || !e.ids) return body;
  const out: Obj = { ...body };
  for (const k of Object.keys(body)) { const b = (e.ids[k] as IdField | undefined)?.before; if (b) out[b[0]] = true; }
  return out;
}

/**
 * The card's lines with names in place of ids, or why nothing is proposed: an id that is not on its list would store a
 * blank name. `read` is a GET as the person; a list their role cannot open leaves the id, and says so.
 */
export async function namedChanges(
  e: Pick<CatalogEntry, "ids">, before: unknown, body: Obj | null, changes: FieldChange[], read: (path: string) => Promise<ReadResult>,
): Promise<{ ok: true; changes: FieldChange[] } | { ok: false; error: string }> {
  if (!e.ids || !body) return { ok: true, changes };
  const seen = new Map<string, Promise<ReadResult>>();
  const get = (path: string) => seen.get(path) ?? (seen.set(path, read(path)), seen.get(path)!);
  const out: FieldChange[] = [];
  for (const c of changes) {
    const f = e.ids[c.field] as IdField | undefined;
    if (!f) { out.push(c); continue; }
    const oldId = f.before ? fieldOf(before, f.before[0]) : fieldOf(before, c.field);
    const oldName = f.before ? fieldOf(before, f.before[1]).value : undefined;
    const was = !oldId.found ? "(not shown on the record)" : oldId.value ? (oldName ?? oldId.value) : "(none)";
    const id = c.after === null || c.after === undefined ? "" : String(c.after).trim();
    if (!id) { out.push({ field: c.field, before: was, after: "(none)" }); continue; }
    const one = f.from.includes("{id}");
    const r = await get(f.from.replace("{id}", encodeURIComponent(id)));
    if (!r.ok && !(one && r.status === 404)) { out.push({ field: c.field, before: was, after: `${id} (its name could not be read)` }); continue; }
    const row = r.ok ? rowWithId(r.value, id) : null;
    if (!row) return { ok: false, error: `No ${f.what} in use has the id ${id} (${c.field}), so nothing was proposed. Look it up first: ${one ? f.from.replace("/{id}", "") : f.from}.` };
    out.push({ field: c.field, before: was, after: f.name.map((k) => row[k]).filter((v) => v !== null && v !== undefined && v !== "").join(" ") || id });
  }
  return { ok: true, changes: out };
}

/** The row with this id in an answer: the record itself, or in the list or object the route wraps it in. */
function rowWithId(v: unknown, id: string): Obj | null {
  const all = isObj(v) ? [v, ...Object.values(v)] : [v];
  for (const x of all) {
    if (Array.isArray(x)) { const hit = x.find((r) => isObj(r) && String(r.id) === id); if (hit) return hit as Obj; }
    else if (isObj(x) && String(x.id) === id) return x;
  }
  return null;
}

/** Keys that tell a record changed even when the fields being set did not. */
const VERSION_KEYS = ["updated_at", "updatedAt", "version", "status", "state", "hold_flag", "on_hold", "onHold", "archived_at", "cancelled_at", "deleted_at"];
/** Keys that change on every read and must not make a proposal stale. */
const VOLATILE = /^(now|server_?time|generated_?at|fetched_?at|as_?of|age.*|.*_ago|elapsed.*|request_?id)$/i;

function stable(v: unknown, depth = 0): unknown {
  if (depth > 30) return null;
  if (Array.isArray(v)) return v.map((x) => stable(x, depth + 1));
  if (isObj(v)) {
    const out: Obj = {};
    for (const k of Object.keys(v).sort()) if (!VOLATILE.test(k)) out[k] = stable(v[k], depth + 1);
    return out;
  }
  return v;
}

/** The fingerprint of "before": the fields being set plus the record's version keys; with none of those on the
 *  record, the whole record (minus values that change on every read). No record -> "". */
export async function beforeFingerprint(before: unknown, body: Obj | null): Promise<string> {
  if (before === undefined || before === null) return "";
  const keys = [...Object.keys(body ?? {}), ...VERSION_KEYS];
  const picked: Obj = {};
  for (const k of keys) {
    const f = fieldOf(before, k);
    if (f.found) picked[k] = f.value;
  }
  const basis = Object.keys(picked).length ? picked : before;
  return sha256Hex(JSON.stringify(stable(basis)));
}

/** The fingerprint of a whole answer (a dry run's): every value but the ones that change on every read. */
export async function wholeFingerprint(v: unknown): Promise<string> {
  if (v === undefined || v === null) return "";
  return sha256Hex(JSON.stringify(stable(v)));
}
