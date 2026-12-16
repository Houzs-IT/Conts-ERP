// Before -> after, per field, for the person to read before they say yes; and the fingerprint confirm_action compares
// to refuse a change made in between ("stale"). Pure.
import { sha256Hex } from "./permit";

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
