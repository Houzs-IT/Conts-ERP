import { describe, expect, test } from "vitest";
import { ReadMeter, readScope, resultBytes, sqlTable } from "../src/lib/readMeter";
import { d1Compat } from "../src/db/d1-compat";
import { counted } from "../src/db/supabase";
import type { Sql } from "postgres";

const ROW = { a: "abcd", b: null };

function fake() {
  const rows = [ROW];
  const unsafe = async () => rows;
  const sql = { unsafe, begin: async (work: (tx: unknown) => unknown) => work({ unsafe }) };
  return { rows, db: d1Compat(() => sql as unknown as Sql) };
}

describe("what a request reads from the database", () => {
  test("a row counts its text plus 7 per row and 4 per cell, long results are sampled", () => {
    expect(resultBytes([ROW])).toBe(19);
    const n = resultBytes(Array.from({ length: 1000 }, () => ({ ...ROW })));
    expect(Math.abs(n - 19000)).toBeLessThanOrEqual(190);
    expect(sqlTable('select * from scm."Orders"')).toBe("orders");
    expect(sqlTable("UPDATE projects SET x = 1")).toBe("projects");
  });

  test("all, first and batch are counted and give the same rows", async () => {
    const { rows, db } = fake();
    const m = new ReadMeter();
    await readScope.run(m, async () => {
      expect((await db.prepare("SELECT * FROM a").all()).results).toBe(rows);
      expect(await db.prepare("SELECT * FROM b").first()).toBe(ROW);
      expect(await db.batch([db.prepare("SELECT * FROM c")])).toEqual([rows]);
    });
    expect([m.statements, m.bytes]).toEqual([3, 57]);
  });

  test("requests side by side do not mix", async () => {
    const run = (times: number) => {
      const m = new ReadMeter();
      return readScope.run(m, async () => {
        for (let i = 0; i < times; i++) await fake().db.prepare("SELECT * FROM a").all();
        return m.statements;
      });
    };
    expect(await Promise.all([run(1), run(3)])).toEqual([1, 3]);
  });

  test("a REST answer keeps its status, headers and text, and its bytes are counted", async () => {
    const text = '[{"name":"é"}]';
    const m = new ReadMeter();
    await readScope.run(m, async () => {
      const res = counted(new Response(text, { status: 206, headers: { "content-range": "0-0/1" } }));
      expect([res.status, res.headers.get("content-range")]).toEqual([206, "0-0/1"]);
      expect(await res.text()).toBe(text);
      const empty = counted(new Response(null, { status: 204 }));
      expect([empty.status, empty.body]).toEqual([204, null]);
    });
    expect([m.statements, m.bytes]).toEqual([2, new TextEncoder().encode(text).byteLength]);
  });

  test("outside a request nothing is counted and nothing changes", async () => {
    const res = new Response("x");
    expect(counted(res)).toBe(res);
    const { rows, db } = fake();
    expect((await db.prepare("SELECT * FROM a").all()).results).toBe(rows);
    expect(readScope.getStore()).toBeUndefined();
  });
});
