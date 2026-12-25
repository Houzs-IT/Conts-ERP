import { describe, expect, test } from "vitest";
import { WRITE_CATALOG } from "../src/conts/mcp/write-conts/catalog.generated";
import { offered } from "../src/conts/mcp/write/flow";
import { cardText, plainError, valueWords } from "../src/conts/mcp/write/words";
import { fieldChanges } from "../src/conts/mcp/write/diff";

const CODE = /\/api\/|\b(GET|POST|PUT|PATCH|DELETE) \/|\b[a-z]+_[a-z0-9_]+\b|\b[a-z]+[A-Z][a-z]+\w*\b|HTTP \d|\bnull\b|\bundefined\b|\[object|\b[a-z]+\.(read|write|access)\b|\d{4}-\d{2}-\d{2}T/;
const sample = (key: string): unknown =>
  /(Sen|_sen|_centi)$/.test(key) ? 123450 : /date|At$|_at$/i.test(key) ? "2026-12-26" : /(status|state|type)$/i.test(key) ? "pending_approval" : /^(is|has)/.test(key) ? true : "Sample";

describe("what a person reads about a write", () => {
  test("every open action's card has no codes", () => {
    const bad: string[] = [];
    for (const e of WRITE_CATALOG.filter(offered)) {
      const body = Object.fromEntries(e.body.keys.map((k) => [k, sample(k)]));
      const card = cardText({ summary: e.summary, record: "ZZ-0001", company: "Dream Crafter", isNew: false, changes: fieldChanges("update", {}, body), next: "Nothing is saved yet. To save it, say yes here." });
      const hit = card.replace(/AutoCount|iPhone/g, "").match(CODE);
      if (hit) bad.push(`${e.id}: ${hit[0]}`);
    }
    expect(bad).toEqual([]);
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
