// What a person reads about a write: field names, values and the card, in the screens' own words. Pure. Field keys,
// action ids and routes stay in the answer's own fields for the AI app; they never go on a card.
import type { FieldChange } from "./diff";
import { SWITCH_TITLES, TITLES } from "./titles";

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

const LABELS: Readonly<Record<string, string>> = {
  id: "ID", ids: "Records", assr: "Service case", assr_no: "Case number", doc_no: "Document number", doc_nos: "Documents", so_doc_no: "Sales order",
  so_item_id: "Sales order line", pic: "Person in charge", pic_id: "Person in charge", qty: "Quantity", uom: "Unit of measure", sku: "Stock code", moq: "Minimum order quantity",
  grn: "Goods received note", po: "Purchase order", pi: "Purchase invoice", pv: "Payment voucher", ac_item_code: "AutoCount item code",
  pwp: "Purchase with purchase", sla: "Target time", gps_lat: "Latitude", gps_lng: "Longitude", bps: "rate", pct_bp: "Percentage",
  on_hold: "On hold", is_active: "Active", assigned_to: "Assigned to", mime_type: "File type", r2_key: "Stored file", file_name: "File name",
};
const ACRONYMS: Readonly<Record<string, string>> = { so: "SO", po: "PO", do: "DO", ncr: "NCR", tin: "TIN", id: "ID", qr: "QR", hod: "HOD", ac: "AutoCount", hr: "HR", ap: "AP", ar: "AR" };

const snake = (k: string): string => k.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Za-z])(\d+)(?=_|$)/g, "$1_$2").toLowerCase();
const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const MONEY = /(^|_)(sen|centi|amount_rm)$/;

export function fieldLabel(key: string): string {
  const bulk = /^(\S+) (\S+)$/.exec(key);
  if (bulk && !key.includes(":")) return `Record ${shortId(bulk[2]!)}`;
  const will = /^what it will do(?:: (.+?))?(?:\[(\d+)\])?$/.exec(key);
  if (will) return `What it will do${will[1] ? `: ${fieldLabel(will[1])}` : ""}${will[2] ? ` ${Number(will[2]) + 1}` : ""}`;
  if (key === "(record)") return "Record";
  if (key.includes(".")) return key.split(".").map(fieldLabel).join(", ");
  const s = snake(key);
  if (LABELS[s]) return LABELS[s]!;
  const bare = s.replace(MONEY, "").replace(/_id$/, "").replace(/_ids$/, "_list").replace(/_at$/, "_time").replace(/^_+|_+$/g, "");
  if (LABELS[bare]) return LABELS[bare]!;
  return cap((bare || s).split("_").map((w) => ACRONYMS[w] ?? w).join(" ").trim());
}

export const shortId = (v: string): string => (v.length > 12 ? `ending ${v.slice(-6)}` : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dateWords(v: string): string | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (d) return `${d[3]}/${d[2]}/${d[1]}`;
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) return null;
  const at = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(v) ? v : `${v.replace(" ", "T")}Z`);
  if (Number.isNaN(at.getTime())) return null;
  const my = new Date(at.getTime() + 8 * 3600_000).toISOString();
  return `${my.slice(8, 10)}/${my.slice(5, 7)}/${my.slice(0, 4)} ${my.slice(11, 16)}`;
}

const money = (n: number): string => `RM ${(n / 100).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const CODE_FIELD = /(^|_)(status|state|type|kind|category|priority|stage|severity|result|action|mode|lane|division|tier|source|method|direction|phase)$/;

/** One value as a person reads it. Text typed by people that could pass for another card line is quoted. */
export function valueWords(key: string, v: unknown, depth = 0): string {
  if (v === null || v === undefined || v === "" || v === "(none)") return "(empty)";
  if (v === "(not shown on the record)") return "(not shown)";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  const k = snake(key);
  if (MONEY.test(k) && Number.isFinite(Number(v))) return /amount_rm$/.test(k) ? money(Number(v) * 100) : money(Number(v));
  if (typeof v === "number") return String(v);
  if (typeof v === "string") {
    const date = dateWords(v);
    if (date) return date;
    if (UUID.test(v)) return `ID ending ${v.slice(-6)}`;
    if (CODE_FIELD.test(k) && /^[a-z]+(_[a-z]+)*$|^[A-Z]+(_[A-Z]+)*$/.test(v)) return cap(v.toLowerCase().replace(/_/g, " "));
    return /[\r\n\u2028\u2029]| -> /.test(v) ? JSON.stringify(v) : v;
  }
  if (depth > 6) return "(more detail than can be listed)";
  if (Array.isArray(v)) {
    if (!v.length) return "(none)";
    if (v.every((x) => !isObj(x) && !Array.isArray(x))) return v.map((x) => valueWords(key, x, depth + 1)).join(", ");
    return v.map((x, i) => `${i + 1}) ${valueWords(key, x, depth + 1)}`).join("; ");
  }
  const parts = Object.entries(v as Obj).map(([x, y]) => `${fieldLabel(x)}: ${valueWords(x, y, depth + 1)}`);
  return parts.length ? parts.join(", ") : "(empty)";
}

/** A change as the card and the approval screen say it. */
export interface WordedChange extends FieldChange { label: string; beforeText: string; afterText: string }
export const worded = (changes: readonly FieldChange[]): WordedChange[] =>
  changes.map((c) => {
    const key = c.field.startsWith("what it will do: ") ? c.field.slice(17).replace(/\[\d+\]$/, "") : c.field;
    const side = (v: unknown) => (v === "(sent to the run)" || v === "(now)" ? "" : v === "exists" ? "There now" : v === "deleted" ? "Removed" : valueWords(key, v));
    return { ...c, label: fieldLabel(c.field), beforeText: side(c.before), afterText: side(c.after) };
  });

/** The number or name staff know the record by; else the end of its id; "" when nothing names it. */
export function recordName(before: unknown, params: readonly string[]): string {
  // The document's own number first: a delivery order also carries its sales order's, a receipt its purchase order's.
  for (const k of ["pv_number", "je_no", "transfer_no", "take_no", "trip_no", "return_number", "receive_number", "receipt_number", "note_number", "adjustment_no", "request_no", "pc_number", "bill_number", "do_number", "invoice_number", "grn_number", "doc_no", "docNo", "po_number", "assr_no", "so_doc_no", "code", "name", "title", "plate"]) {
    const f = fieldOf(before, k);
    if (f.found && typeof f.value === "string" && f.value.trim()) return valueWords("name", f.value.trim());
  }
  const id = params.at(-1);
  if (!id) return "";
  return /^\d+$/.test(id) || UUID.test(id) || id.length > 24 ? `ID ${shortId(id)}` : id;
}

/** Who the record is for or about, as the record that was read names them. */
const WHO = ["supplier_name", "supplierName", "customer_name", "customerName", "debtor_name", "debtorName", "creditor_name", "creditorName", "owner_name", "ownerName", "guest_name", "guestName", "payee_name", "payeeName", "project_name", "projectName", "unit_name", "unitName", "employee_name", "staff_name"];
function partyName(record: unknown, not: string): string {
  for (const k of [...WHO, "supplier", "customer"]) {
    const f = fieldOf(record, k);
    const v = isObj(f.value) ? (f.value as Obj).name : f.value;
    if (f.found && typeof v === "string" && v.trim()) {
      const said = valueWords("name", v.trim());
      if (said !== not) return said;
    }
  }
  return "";
}

/** The first line of a card: THIS change on THIS record, in the screen's words. A new record has no number yet, so
 *  only a name it was given is shown, never an id. */
export function headline(a: { route: string; before: unknown; body: unknown; params: readonly string[]; isNew: boolean; fallback: string }): string {
  const either = SWITCH_TITLES[a.route];
  const sent = either?.keys.map((k) => fieldOf(a.body, k)).find((f) => f.found)?.value;
  const title = either && sent !== undefined ? ((sent === false || sent === 0 || sent === "false" ? either.off : either.on)) : (TITLES[a.route] ?? a.fallback);
  const source = a.before ?? a.body;
  const record = recordName(source, a.isNew ? a.params.slice(0, 1) : a.params);
  const party = partyName(source, record);
  const named = [record, party ? (record ? `(${party})` : party) : ""].filter(Boolean).join(" ");
  const slot = /\{an? ([^}]*)\}/;
  if (slot.test(title)) return title.replace(slot, (all, noun: string) => (named ? `${noun} ${named}` : all.slice(1, -1)));
  return named ? `${title}: ${named}` : title;
}

/** The card: what on which record, which company, each field, then what to do. */
export function cardText(a: { title: string; company: string; isNew: boolean; changes: readonly FieldChange[]; also: readonly string[]; next: string }): string {
  const lines = worded(a.changes).map((c) =>
    a.isNew ? `${c.label}: ${c.afterText}` : c.beforeText ? `${c.label}: ${c.beforeText} -> ${c.afterText}` : `${c.label}: ${c.afterText}`,
  );
  return [a.title, `Company: ${a.company}`, ...lines, ...a.also, a.next].join("\n");
}

/** A route's own answer to a refusal, as a sentence: a bare code or status is not one. */
export function plainError(message: string): string {
  const m = message.trim();
  if (/\s/.test(m) && !/^HTTP \d/i.test(m)) return m;
  if (/^[a-z][a-z0-9_]*$/.test(m) && m.includes("_")) return `${cap(m.replace(/_/g, " "))}.`;
  if (m === "not_found") return "The record was not found.";
  return "it was refused without a reason. Try it in the app, and tell IT if it keeps happening.";
}
