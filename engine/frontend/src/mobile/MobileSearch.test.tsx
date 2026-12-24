import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/* MobileSearch — the phone's global search palette.
 *
 * The rule these tests pin: EVERY hit the server returns is accounted for on
 * screen. The five SCM documents (purchase order, GRN, delivery order, sales
 * invoice, purchase invoice) used to be dropped silently.
 * Dropped silently is the defect: the "No matches" line is gated on
 * the RAW hit count, so a search for a DO number returned hits, suppressed the
 * empty state, filtered every hit out, and rendered a BLANK screen. */

/** The slice of a SearchHit these tests build. */
type Hit = {
  type: string;
  id: string;
  title: string;
  subtitle: string;
  date: string;
};

const { searchResult } = vi.hoisted(() => ({
  searchResult: {
    current: {
      term: "",
      hits: [] as Hit[],
      loading: false,
      error: null as unknown,
      degradedNotice: null as string | null,
    },
  },
}));

vi.mock("../lib/globalSearch", () => ({
  GLOBAL_SEARCH_MIN_LENGTH: 2,
  useGlobalSearchResults: () => searchResult.current,
}));

import { MobileSearch, type SearchNav } from "./MobileSearch";

afterEach(cleanup);

function hit(type: string, id: string, title: string): Hit {
  return { type, id, title, subtitle: "Acme Sdn Bhd", date: "2026-08-14" };
}

function show(hits: Hit[], term = "DO-2607", canOpen = true) {
  const onNavigate = vi.fn<(nav: SearchNav) => void>();
  searchResult.current = { term, hits, loading: false, error: null, degradedNotice: null };
  render(<MobileSearch onBack={() => {}} canOpen={() => canOpen} onNavigate={onNavigate} />);
  return onNavigate;
}

/* HighlightedText wraps the matched keyword in its own <mark>, so a doc number
   is split across nodes. Match on the whole title element's textContent. */
function title(docNo: string): HTMLElement {
  return screen.getByText((_t, el) => {
    if (!el || el.tagName !== "SPAN") return false;
    return el.textContent === docNo;
  });
}

describe("MobileSearch accounts for every hit", () => {
  it("shows documents this position may not open, says so, and offers no tap", () => {
    show([
      hit("delivery_order", "do-uuid", "DO-2607-005"),
      hit("grn", "grn-uuid", "GRN-2607-001"),
    ], "DO-2607", false);

    expect(title("DO-2607-005").closest("button")).toBeNull();
    expect(title("GRN-2607-001").closest("button")).toBeNull();
    expect(screen.getAllByText("Your position can't open this")).toHaveLength(2);
  });

  it("never renders an empty screen when the server returned hits", () => {
    show([hit("sales_invoice", "SI-2608-011", "SI-2608-011")]);

    const body = String(document.body.textContent);
    // Either the hit renders or an explanation does — silence is the bug.
    expect(body).toContain("SI-2608-011");
    expect(body.trim().length).toBeGreaterThan(0);
  });

  it.each([
    ["purchase_order", "mfg-purchase-orders"],
    ["grn", "grns"],
    ["delivery_order", "delivery-orders-mfg"],
    ["sales_invoice", "sales-invoices"],
    ["purchase_invoice", "purchase-invoices"],
  ])("opens a %s hit in its own detail screen", (type, moduleKey) => {
    const onNavigate = show([hit(type, "record-uuid", "DOC-1")]);
    title("DOC-1").closest("button")?.click();
    expect(onNavigate).toHaveBeenCalledWith({ kind: "module", moduleKey, id: "record-uuid" });
  });

  it("still shows the honest empty state when there are genuinely no hits", () => {
    show([], "zzzz");
    expect(screen.getByText(/No matches for "zzzz"/)).toBeTruthy();
  });

  it("keeps routing sales orders by document number", () => {
    const onNavigate = show([hit("sales_order", "SO-2608-001", "SO-2608-001")], "SO-2608");
    title("SO-2608-001").closest("button")?.click();
    expect(onNavigate).toHaveBeenCalledWith({ kind: "sales_order", docNo: "SO-2608-001" });
  });
});
