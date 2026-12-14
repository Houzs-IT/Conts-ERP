// Conts only (Dream Crafter AI Connector, ported from the Carres engine's carres/mcp/all-pages.ts): erp_get with all_pages reads page after page of
// one list and joins the rows, as ONE lookup. The engine's lists page two ways: `page` (with limit / pageSize /
// per_page) and `offset` (with limit). The call's own query decides: a query that carries `offset` steps the offset
// by the rows of each page, every other one steps `page`. The engine has no cursor-paged list (measured
// 12 Dec 2026: no route answers nextCursor / next_cursor).

/** Most rows one all_pages call collects. */
export const ALL_PAGES_MAX_ROWS = 2000;
/** Most pages one all_pages call requests, whatever the page size. */
export const ALL_PAGES_MAX_PAGES = 40;

const TOTAL_KEYS = ["total", "totalCount", "total_count", "count", "totalRows", "total_rows"] as const;

export type PageShape = { rows: unknown[]; key: string | null; total: number | null };

/** The row list of one page reply: the reply itself when it is an array, else its longest top-level array. */
export function pageShape(body: unknown): PageShape | null {
  if (Array.isArray(body)) return { rows: body, key: null, total: null };
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  let key: string | null = null;
  for (const [k, v] of Object.entries(o)) {
    if (Array.isArray(v) && (key === null || v.length > (o[key] as unknown[]).length)) key = k;
  }
  if (key === null) return null;
  let total: number | null = null;
  for (const t of TOTAL_KEYS) {
    const n = o[t];
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) {
      total = n;
      break;
    }
  }
  return { rows: o[key] as unknown[], key, total };
}

export type PageRead = { ok: true; value: unknown } | { ok: false; message: string; status: number; note: string };

/** Where reading starts and how it moves on: by page number, or by row offset. */
export type Paging = { mode: "page"; start: number } | { mode: "offset"; start: number };

/** The paging a query asks for: `offset` present -> offset mode from that offset; otherwise page mode from `page` (default 1). */
export function pagingOf(query: Record<string, unknown> | undefined): Paging {
  const q = query ?? {};
  if (q.offset !== undefined && q.offset !== null && q.offset !== "") {
    return { mode: "offset", start: Math.max(0, Math.floor(Number(q.offset)) || 0) };
  }
  return { mode: "page", start: Math.max(1, Math.floor(Number(q.page ?? 1)) || 1) };
}

export type AllPagesResult =
  | { ok: true; rows: unknown[]; key: string | null; total: number | null; pagesRead: number; paging: Paging; next: number | null; stoppedBecause: string; first: unknown }
  | { ok: false; message: string; status: number; note: string };

/**
 * Read page after page and join the rows. `read(position)` gets a page number (page mode) or a row offset (offset
 * mode). Stops on an empty or short page, at the reported total, when a page repeats the first page (the endpoint
 * ignores the paging parameter), or at the row / page caps. `next` is where to continue when a cap or a failure
 * stopped it.
 */
export async function readAllPages(read: (position: number) => Promise<PageRead>, paging: Paging): Promise<AllPagesResult> {
  const rows: unknown[] = [];
  let shape: PageShape | null = null;
  let first: unknown = null;
  let firstKey = "";
  let pageSize = 0;
  let pagesRead = 0;
  let position = paging.start;
  let stoppedBecause = "last page reached";
  let next: number | null = null;
  for (;;) {
    if (pagesRead >= ALL_PAGES_MAX_PAGES) {
      stoppedBecause = `page cap (${ALL_PAGES_MAX_PAGES} pages) reached`;
      next = position;
      break;
    }
    const r = await read(position);
    if (!r.ok) {
      if (pagesRead === 0) return r;
      stoppedBecause = `reading at ${paging.mode} ${position} failed: ${r.message}`;
      next = position;
      break;
    }
    const s = pageShape(r.value);
    if (!s) {
      if (pagesRead === 0) return { ok: false, status: 400, message: "This endpoint does not return a list, so all_pages cannot page it. Call erp_get without all_pages.", note: "all_pages: not a list" };
      stoppedBecause = `the reply at ${paging.mode} ${position} was not a list`;
      break;
    }
    pagesRead++;
    if (pagesRead === 1) {
      shape = s;
      first = r.value;
      pageSize = s.rows.length;
      firstKey = s.rows.length ? JSON.stringify(s.rows[0]) : "";
    } else if (s.rows.length && JSON.stringify(s.rows[0]) === firstKey) {
      stoppedBecause = `this endpoint ignores the ${paging.mode} parameter: the first page is all it gives`;
      pagesRead--;
      break;
    }
    rows.push(...s.rows);
    position = paging.mode === "page" ? position + 1 : position + s.rows.length;
    if (rows.length >= ALL_PAGES_MAX_ROWS) {
      const over = rows.length - ALL_PAGES_MAX_ROWS;
      rows.length = ALL_PAGES_MAX_ROWS;
      stoppedBecause = `row cap (${ALL_PAGES_MAX_ROWS} rows) reached`;
      next = paging.mode === "page" ? (over > 0 ? position - 1 : position) : paging.start + ALL_PAGES_MAX_ROWS;
      break;
    }
    if (s.rows.length === 0 || s.rows.length < pageSize) break;
    if (shape?.total !== null && shape?.total !== undefined && rows.length >= shape.total) break;
  }
  return { ok: true, rows, key: shape?.key ?? null, total: shape?.total ?? null, pagesRead, paging, next, stoppedBecause, first };
}

/** The joined reply: the first page's other keys kept, the row list replaced by every row read, and a summary. */
export function joinedReply(r: Extract<AllPagesResult, { ok: true }>): Record<string, unknown> {
  const allPages: Record<string, unknown> = {
    rowsRead: r.rows.length,
    total: r.total,
    pagesRead: r.pagesRead,
    pagedBy: r.paging.mode,
    from: r.paging.start,
    next: r.next,
    stoppedBecause: r.stoppedBecause,
  };
  if (r.next !== null) allPages.continueWith = r.paging.mode === "page" ? { page: r.next } : { offset: r.next };
  if (r.key === null) return { allPages, rows: r.rows };
  const rest = { ...(r.first as Record<string, unknown>) };
  rest[r.key] = r.rows;
  return { allPages, ...rest };
}
