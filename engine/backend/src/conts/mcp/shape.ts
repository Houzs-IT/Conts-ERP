// Conts only (Dream Crafter AI Connector, ported from the Carres engine's carres/mcp/shape.ts): how the connector names
// and opens records. Pure functions over the JSON the engine's own routes return. The record kinds are the ones
// Property OS's search box finds (services/renovation/renovationSearch.ts), read through ./search-route.ts.

type Obj = Record<string, unknown>;

export const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown): string => (v == null ? "" : String(v).trim());

/** Engine screen -> the Property OS menu address that shows it in its frame (src/lib/scmEngine.ts ENGINE_PATH, the
 *  part the connector links to). Longest prefix first. */
const MENU_FOR: ReadonlyArray<readonly [string, string]> = [
  ["/scm/renovation/quotations", "/sales/quotations"],
  ["/scm/sales-orders", "/sales/orders"],
  ["/scm/amendments", "/sales/amendments"],
  ["/scm/delivery-orders", "/sales/delivery-orders"],
  ["/scm/sales-invoices", "/sales/invoices"],
  ["/scm/delivery-returns", "/sales/returns"],
  ["/scm/consignment-orders", "/consignment/order"],
  ["/scm/consignment-notes", "/sales/consignment-notes"],
  ["/scm/consignment-returns", "/consignment/return"],
  ["/scm/purchase-consignment-orders", "/procurement/consignment"],
  ["/scm/purchase-consignment-receives", "/consignment/purchase-receive"],
  ["/scm/purchase-consignment-returns", "/consignment/purchase-return"],
  ["/scm/products", "/procurement/products"],
  ["/scm/suppliers", "/procurement/suppliers"],
  ["/scm/purchase-orders", "/procurement/purchase-orders"],
  ["/scm/grns", "/procurement/goods-received"],
  ["/scm/purchase-invoices", "/procurement/purchase-invoices"],
  ["/scm/stock-adjustments", "/procurement/adjustments"],
  ["/scm/stock-transfers", "/procurement/stock-transfers"],
  ["/scm/stock-takes", "/procurement/stock-takes"],
  ["/renovation/projects", "/projects/list"],
  ["/assr", "/service/cases"],
];

/** The address a person opens a record at: Property OS, which signs them in and shows the engine screen in its frame
 *  (`<menu>?engine=<engine screen>`, src/lib/scmEngine.ts engineAddress). A screen with no menu opens Property OS. */
export function portalLink(portalSite: string, enginePage: string): string {
  const site = portalSite.replace(/\/+$/, "");
  const hit = MENU_FOR.find(([prefix]) => enginePage === prefix || enginePage.startsWith(`${prefix}/`) || enginePage.startsWith(`${prefix}?`));
  return hit ? `${site}${hit[1]}?engine=${encodeURIComponent(enginePage)}` : `${site}/`;
}

/** Keep only the named keys at every object level (rows stay rows). Empty list = unchanged. */
export function pickFields(v: unknown, fields: readonly string[]): unknown {
  if (!fields.length) return v;
  const keep = new Set(fields);
  const walk = (x: unknown, depth: number): unknown => {
    if (depth > 20) return x;
    if (Array.isArray(x)) return x.map((y) => walk(y, depth + 1));
    if (x && typeof x === "object") {
      const out: Obj = {};
      for (const [k, val] of Object.entries(x as Obj)) {
        if (keep.has(k)) out[k] = val;
        else if (val && typeof val === "object") {
          const inner = walk(val, depth + 1);
          if (inner && typeof inner === "object" && Object.keys(inner as Obj).length) out[k] = inner;
        }
      }
      return out;
    }
    return x;
  };
  return walk(v, 0);
}

/** The requested fields that appear nowhere in the reply (at any depth): named in the answer, never dropped silently
 *  (live test item 13, 13 Dec 2026). */
export function fieldsNotFound(v: unknown, fields: readonly string[]): string[] {
  if (!fields.length) return [];
  const seen = new Set<string>();
  const walk = (x: unknown, depth: number): void => {
    if (depth > 20 || !x || typeof x !== "object") return;
    if (Array.isArray(x)) {
      for (const y of x) walk(y, depth + 1);
      return;
    }
    for (const [k, val] of Object.entries(x as Obj)) {
      seen.add(k);
      walk(val, depth + 1);
    }
  };
  walk(v, 0);
  return [...new Set(fields)].filter((f) => !seen.has(f));
}

const enc = encodeURIComponent;

/** A record kind: its detail endpoint, its engine screen, and, for a transaction document, the prefix its
 *  photos-and-documents list hangs off (`<files>/attachments`, scm/routes/doc-attachments.ts). */
export type FetchKind = { api: (id: string) => string; page: (id: string) => string; files: ((id: string) => string) | null };

const scm = (prefix: string, page: string, withFiles: boolean): FetchKind => ({
  api: (id) => `/api/scm/${prefix}/${enc(id)}`,
  page: (id) => `/scm/${page}/${enc(id)}`,
  files: withFiles ? (id) => `/api/scm/${prefix}/${enc(id)}` : null,
});

/** Search kind -> how to open it (the same screens the search box opens). */
export const FETCH_KINDS: Record<string, FetchKind> = {
  project: { api: (id) => `/api/renovation/${enc(id)}`, page: (id) => `/renovation/projects/${enc(id)}`, files: null },
  quotation: scm("renovation/quotations", "renovation/quotations", true),
  sales_order: scm("mfg-sales-orders", "sales-orders", true),
  vo: scm("so-amendments", "amendments", false),
  delivery_order: scm("delivery-orders-mfg", "delivery-orders", true),
  sales_invoice: scm("sales-invoices", "sales-invoices", true),
  purchase_order: scm("mfg-purchase-orders", "purchase-orders", true),
  grn: scm("grns", "grns", true),
  purchase_invoice: scm("purchase-invoices", "purchase-invoices", true),
  supplier: scm("suppliers", "suppliers", false),
  service_case: { api: (id) => `/api/assr/${enc(id)}`, page: (id) => `/assr/${enc(id)}`, files: null },
  delivery_return: scm("delivery-returns", "delivery-returns", true),
  consignment_order: scm("consignment-orders", "consignment-orders", false),
  consignment_note: scm("consignment-notes", "consignment-notes", false),
  consignment_return: scm("consignment-returns", "consignment-returns", false),
  purchase_consignment_order: scm("purchase-consignment-orders", "purchase-consignment-orders", false),
  purchase_consignment_receive: scm("purchase-consignment-receives", "purchase-consignment-receives", false),
  purchase_consignment_return: scm("purchase-consignment-returns", "purchase-consignment-returns", false),
  stock_transfer: scm("stock-transfers", "stock-transfers", false),
  stock_take: scm("stock-takes", "stock-takes", false),
};

/** The fetch spec for a kind; own keys only, so "__proto__" / "constructor" are not kinds. */
export function fetchKind(kind: string): FetchKind | null {
  return Object.prototype.hasOwnProperty.call(FETCH_KINDS, kind) ? FETCH_KINDS[kind] : null;
}

const WORDS: Record<string, string> = { vo: "Variation order", grn: "Goods received note", service_case: "Service case" };

/** "sales_order" -> "Sales order". */
export const typeWord = (type: string): string => {
  if (Object.prototype.hasOwnProperty.call(WORDS, type)) return WORDS[type];
  const w = type.replace(/_/g, " ").trim();
  return w ? w[0].toUpperCase() + w.slice(1) : w;
};

export type SearchHit = { kind: string; id: string; label: string; sub: string; date: string; path: string };

/** The record search's `{hits:[{kind,id,label,sub,date,path}]}` (./search-route.ts) as clean hits. */
export function searchHits(body: unknown): SearchHit[] {
  return arr(obj(body).hits)
    .map(obj)
    .map((h) => ({ kind: str(h.kind), id: str(h.id), label: str(h.label), sub: str(h.sub), date: str(h.date), path: str(h.path) }))
    .filter((h) => h.kind && h.id);
}

export type SearchResult = { id: string; title: string; url: string; text: string };

/** Hits as ChatGPT-style results; id = "<kind>:<id>". */
export function searchResults(body: unknown, link: (enginePage: string) => string, home: string, max = 20): SearchResult[] {
  return searchHits(body)
    .slice(0, max)
    .map((h) => ({
      id: `${h.kind}:${h.id}`,
      title: `${typeWord(h.kind)}: ${h.label || h.id}`,
      url: h.path.startsWith("/") && !h.path.startsWith("//") ? link(h.path) : home,
      text: [h.sub, h.date].filter(Boolean).join(" · "),
    }));
}

/** "sales_order:SO-2612-011" -> { kind, rowId }; null for anything else. */
export function parseFetchId(raw: unknown): { kind: string; rowId: string } | null {
  const m = /^([a-z_]{2,40}):([A-Za-z0-9._-]{1,80})$/.exec(String(raw ?? "").trim());
  return m ? { kind: m[1], rowId: m[2] } : null;
}

const NUMBER_KEYS = ["doc_no", "docNo", "quote_no", "quoteNo", "amendment_no", "po_number", "do_number", "grn_number", "invoice_number", "return_number", "transfer_no", "take_no", "pc_number", "receive_number", "assr_no", "code", "name"];

/** A readable title for a fetched record: its kind and document number (one level of nesting searched). */
export function docTitle(kind: string, rowId: string, doc: unknown): string {
  const top = obj(doc);
  const levels = [top, ...Object.values(top).filter((v) => v && typeof v === "object" && !Array.isArray(v)).map(obj)];
  for (const level of levels) {
    for (const k of NUMBER_KEYS) {
      const v = level[k];
      if (typeof v === "string" && v.trim()) return `${typeWord(kind)} ${v.trim()}`;
    }
  }
  return `${typeWord(kind)} ${rowId}`;
}

const DATE_KEYS = ["doc_date", "quote_date", "so_date", "do_date", "invoice_date", "po_date", "grn_date", "received_at", "return_date", "docDate", "soDate", "doDate", "invoiceDate", "poDate", "receivedAt", "returnDate", "date", "created_at", "createdAt"];
const AMOUNT_KEYS = ["grand_total_sen", "grandTotalSen", "total_sen", "totalSen", "net_total_sen", "netTotalSen", "total_amount_sen", "totalAmountSen", "amount_sen", "amountSen"];

/** A document's date and amount (RM) from its detail reply: top level, then one level down. */
export function pickDateAmount(detail: unknown): { date: string | null; amountRM: number | null } {
  const top = obj(detail);
  const levels = [top, ...Object.values(top).filter((v) => v && typeof v === "object" && !Array.isArray(v)).map(obj)];
  let date: string | null = null;
  let amountRM: number | null = null;
  for (const level of levels) {
    if (date === null) {
      for (const k of DATE_KEYS) {
        const v = str(level[k]);
        if (/^\d{4}-\d{2}-\d{2}/.test(v)) {
          date = v.slice(0, 10);
          break;
        }
      }
    }
    if (amountRM === null) {
      for (const k of AMOUNT_KEYS) {
        const n = Number(level[k]);
        if (level[k] !== null && level[k] !== undefined && level[k] !== "" && Number.isFinite(n)) {
          amountRM = Math.round(n) / 100;
          break;
        }
      }
    }
  }
  return { date, amountRM };
}
