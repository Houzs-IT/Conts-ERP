import { describe, expect, test } from "vitest";
import { evidenceFiles, evidenceFilesFor } from "../src/scm/lib/doc-attachments";
import type { Db } from "../src/services/renovation/load";

const file = (doc_id: string, id: string) => ({
  doc_id, id, file_key: `k/${id}`, file_name: `${id}.pdf`, mime: "application/pdf", size_bytes: 10, created_at: "2026-12-01T00:00:00Z",
});
// In the order the statement gives them.
const ROWS = [file("v1", "a"), file("v2", "b"), file("v1", "c")];

function standIn() {
  const calls: Array<{ sql: string; args: unknown[] }> = [];
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => ({
        all: async () => {
          calls.push({ sql, args });
          const wanted = String(args[0]);
          return { results: ROWS.filter((r) => wanted === r.doc_id || wanted.includes(`"${r.doc_id}"`)) };
        },
      }),
    }),
  } as unknown as Db;
  return { db, calls };
}

describe("evidence files of many documents in one read", () => {
  test("three vouchers send one statement and get what asking one by one gives, in the same order", async () => {
    const { db, calls } = standIn();
    const many = await evidenceFilesFor(db, "payment_voucher", ["v1", "v2", "v3"], 7);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[1]).toBe(7);
    for (const id of ["v1", "v2", "v3"]) {
      expect(many.get(id) ?? []).toEqual(await evidenceFiles(db, { type: "payment_voucher", id, no: id, companyId: 7 }));
    }
    expect(many.get("v1")!.map((f) => f.id)).toEqual(["ev-a", "ev-c"]);
    expect(many.has("v3")).toBe(false);
  });

  test("a type without evidence, or no ids, sends nothing", async () => {
    const { db, calls } = standIn();
    expect((await evidenceFilesFor(db, "sales_order", ["x"], 7)).size).toBe(0);
    expect((await evidenceFilesFor(db, "ap_invoice", [], 7)).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
