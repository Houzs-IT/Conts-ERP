// The first figures of the page Property OS opens are asked for while the sign-in is still being checked: the page
// itself starts only after that and after its files are drawn, and until then its request waited for nothing
// (Sales orders, 29 Dec 2026: the list was asked for 2 s after the session was already in hand).
import { queryClient } from "../lib/queryClient";
import { getActiveCompanyId, hasStoredCompanySelection } from "../lib/activeCompany";
import { soDetailQuery, soListQuery } from "../vendor/scm/lib/sales-order-queries";

const SO_LIST_KEY = "conts:so-list-opening";
const SORT = /^[a-z_]{1,40}:(asc|desc)$/;

export type SoListOpening = { sort?: string; pageSize: number };

/** Keeps how the Sales orders list opens on this browser, so the next opening can ask for the same page of it. null =
 *  it opens narrowed by a column filter, which is not kept here: nothing is asked for early. */
export function rememberSoListOpening(opening: SoListOpening | null): void {
  try {
    if (opening) localStorage.setItem(SO_LIST_KEY, JSON.stringify(opening));
    else localStorage.removeItem(SO_LIST_KEY);
  } catch { /* storage is off: the list asks later, as before */ }
}

function readSoListOpening(): SoListOpening | null {
  try {
    const saved = JSON.parse(localStorage.getItem(SO_LIST_KEY) ?? "null") as SoListOpening | null;
    if (!saved || !Number.isInteger(saved.pageSize) || saved.pageSize < 1 || saved.pageSize > 100) return null;
    if (saved.sort !== undefined && !SORT.test(saved.sort)) return null;
    return saved;
  } catch { return null; }
}

/** A failure is left for the page's own request to report. */
export function startOpeningRequest(path: string): void {
  // Which company is asked for is not known yet: a page of the wrong one must never be kept.
  if (getActiveCompanyId() === null && hasStoredCompanySelection()) return;
  if (path === "/scm/sales-orders") {
    const opening = readSoListOpening();
    if (opening) void queryClient.prefetchQuery(soListQuery({ page: 0, status: "all", q: "", ...opening, thenStatus: true }));
    return;
  }
  const order = /^\/scm\/sales-orders\/([A-Za-z0-9-]+)(?:\?|$)/.exec(path)?.[1];
  if (order && order !== "new") void queryClient.prefetchQuery(soDetailQuery(order));
}
