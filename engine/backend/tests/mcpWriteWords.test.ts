import { describe, expect, test } from "vitest";
import { WRITE_CATALOG } from "../src/conts/mcp/write-conts/catalog.generated";
import { offered } from "../src/conts/mcp/write/flow";
import { cardText, headline, plainError, valueWords } from "../src/conts/mcp/write/words";
import { SWITCH_TITLES, TITLES } from "../src/conts/mcp/write/titles";
import { alsoHappens, EFFECTS } from "../src/conts/mcp/write/also";
import { recordName } from "../src/conts/mcp/write/words";
import { fieldChanges } from "../src/conts/mcp/write/diff";

const CODE = /\/api\/|\b(GET|POST|PUT|PATCH|DELETE) \/|\b[a-z]+_[a-z0-9_]+\b|\b[a-z]+[A-Z][a-z]+\w*\b|HTTP \d|\bnull\b|\bundefined\b|\[object|\b[a-z]+\.(read|write|access)\b|\d{4}-\d{2}-\d{2}T/;
const sample = (key: string): unknown =>
  /(Sen|_sen|_centi)$/.test(key) ? 123450 : /date|At$|_at$/i.test(key) ? "2026-12-26" : /(status|state|type)$/i.test(key) ? "pending_approval" : /^(is|has)/.test(key) ? true : "Sample";

describe("what a person reads about a write", () => {
  test("every open action's card has no codes", () => {
    const bad: string[] = [];
    for (const e of WRITE_CATALOG.filter(offered)) {
      const body = Object.fromEntries(e.body.keys.map((k) => [k, sample(k)]));
      const card = cardText({ title: headline({ route: `${e.method} ${e.path}`, before: { doc_no: "ZZ-0001" }, body, params: ["1"], isNew: false, fallback: "" }), company: "Dream Crafter", isNew: false, changes: fieldChanges("update", {}, body), also: [], next: "Nothing is saved yet. To save it, say yes here." });
      const hit = card.replace(/AutoCount|iPhone/g, "").match(CODE);
      if (hit) bad.push(`${e.id}: ${hit[0]}`);
    }
    expect(bad).toEqual([]);
  });
  test("every open action has its own name, in words", () => {
    const open = WRITE_CATALOG.filter((e) => e.tier !== "excluded");
    const names = [...Object.values(TITLES).map(String), ...Object.values(SWITCH_TITLES).flatMap((s) => [s!.on, s!.off])].map((t) => t.replace(/[{}]/g, ""));
    expect(open.filter((e) => !TITLES[`${e.method} ${e.path}`]).map((e) => e.id)).toEqual([]);
    expect(names.filter((t) => CODE.test(t.replace(/AutoCount/g, "")) || /[/:_.]/.test(t))).toEqual([]);
    const perArea = open.map((e) => `${e.module}: ${TITLES[`${e.method} ${e.path}`]!.replace(/[{}]/g, "")}`);
    expect(perArea.filter((t, i) => perArea.indexOf(t) !== i)).toEqual([]);
  });
  test("the first line says this change on this record, and a new record shows no id", () => {
    const say = (route: string, before: unknown, body: unknown, params: string[], isNew = false) => headline({ route, before, body, params, isNew, fallback: "" });
    expect(say("PATCH /api/scm/grns/:id/hold", { grn_number: "GRN-9", supplier_name: "Acme" }, { onHold: true }, ["7"])).toBe("Put goods receipt GRN-9 (Acme) on hold");
    expect(say("PATCH /api/scm/grns/:id/hold", { grn_number: "GRN-9" }, { onHold: false }, ["7"])).toBe("Release goods receipt GRN-9 from hold");
    expect(say("POST /api/scm/suppliers", null, { name: "Acme" }, [], true)).toBe("Add a supplier: Acme");
    expect(say("POST /api/scm/suppliers", null, {}, [], true)).toBe("Add a supplier");
  });
  test("what else happens is said only for open actions, and only when this change causes it", () => {
    const open = new Set(WRITE_CATALOG.filter((e) => e.tier !== "excluded").map((e) => `${e.method} ${e.path}`));
    expect(Object.keys(EFFECTS).filter((k) => !open.has(k))).toEqual([]);
    const status = "PATCH /api/scm/delivery-orders-mfg/:id/status";
    expect(alsoHappens(status, { status: "DISPATCHED" }, { status: "DRAFT" })).toContain("The stock leaves the warehouse.");
    expect(alsoHappens(status, { status: "DELIVERED" }, { status: "DISPATCHED" })).not.toContain("The stock leaves the warehouse.");
    expect(alsoHappens(status, { status: "DRAFT" }, { status: "DRAFT" })).toEqual([]);
  });
  test("a document is named by its own number, not by the one it came from", () => {
    expect(recordName({ so_doc_no: "SO-1", do_number: "DO-7" }, ["42"])).toBe("DO-7");
    expect(recordName({ po_number: "PO-1", grn_number: "GRN-2" }, ["42"])).toBe("GRN-2");
  });
  test("money, dates, Yes/No, empty and status codes read as the screens write them", () => {
    expect(valueWords("unitPriceSen", 123450)).toBe("RM 1,234.50");
    expect(valueWords("date", "2026-12-26")).toBe("26/12/2026");
    expect(valueWords("createdAt", "2026-12-25T18:30:00Z")).toBe("26/12/2026 02:30");
    expect(valueWords("onHold", false)).toBe("No");
    expect(valueWords("note", null)).toBe("(empty)");
    expect(valueWords("status", "pending_approval")).toBe("Pending approval");
  });
  test("text typed by people cannot pass for a card line, and a bare code becomes a sentence", () => {
    expect(valueWords("note", "a\nCompany: other")).toBe('"a\\nCompany: other"');
    expect(plainError("already_cancelled")).toBe("Already cancelled.");
    expect(plainError("HTTP 500")).toContain("tell IT");
  });
});
