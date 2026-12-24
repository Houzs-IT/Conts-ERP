import { describe, expect, test } from "vitest";

type SiHeader = { do_number?: string | null; delivery_order_id?: string | null };

const doOf = (h: SiHeader): string => h.do_number || "—";

describe("the invoice names its delivery order", () => {
  test("shows the document number when the server stamped one", () => {
    expect(doOf({ do_number: "HC-DO-2608-004", delivery_order_id: "065c5051-aaaa-bbbb-cccc-ddddeeeeffff" }))
      .toBe("HC-DO-2608-004");
  });

  test("NEVER prints a uuid fragment — a dash is the honest answer", () => {
    const shown = doOf({ delivery_order_id: "065c5051-aaaa-bbbb-cccc-ddddeeeeffff" });
    expect(shown).toBe("—");
    expect(shown).not.toContain("065c5051");
    expect(shown).not.toMatch(/^[0-9a-f]{8}$/);
  });

  test("a manual invoice with no delivery order shows a dash", () => {
    expect(doOf({})).toBe("—");
    expect(doOf({ do_number: null, delivery_order_id: null })).toBe("—");
  });

  test("an empty stamp is a dash, not an empty cell", () => {
    expect(doOf({ do_number: "" })).toBe("—");
  });

  test("does not read the delivery-return field name", () => {
    const wrongShape = { do_doc_no: "HC-DO-2608-004" } as unknown as SiHeader;
    expect(doOf(wrongShape)).toBe("—");
  });
});
