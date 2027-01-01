/* One question, one round trip (src/db/oneTrip.ts), counted on the line between the driver and a real Postgres, and
   compared with the driver as it comes. */
import net from "node:net";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { oneTrip } from "../src/db/oneTrip";

const databaseUrl = process.env.TEST_DATABASE_URL ?? "";
const target = new URL(databaseUrl || "postgres://postgres@127.0.0.1:5432/houzs_test");
const line = { trips: 0, asking: false };
const server = net.createServer((client) => {
  const up = net.connect(Number(target.port || 5432), target.hostname);
  client.on("data", (d) => {
    if (!line.asking) line.trips++;
    line.asking = true;
    up.write(d);
  });
  up.on("data", (d) => setTimeout(() => {
    line.asking = false;
    if (!client.destroyed) client.write(d);
  }, 4));
  for (const [a, b] of [[client, up], [up, client]] as const) {
    a.on("error", () => b.destroy());
    a.on("close", () => b.destroy());
  }
});

let url = "";
/** One client after the other: the in-memory Postgres takes a single connection. */
async function withClient<T>(teach: boolean, work: (sql: Sql) => Promise<T>): Promise<T> {
  const raw = postgres(url, { max: 1, prepare: false, fetch_types: false, idle_timeout: 0, onnotice: () => undefined, types: { bigint: { to: 20, from: [20], parse: Number, serialize: String } } }) as unknown as Sql;
  const sql = teach ? oneTrip(raw) : raw;
  try {
    return await work(sql);
  } finally {
    await raw.end({ timeout: 1 });
  }
}
const outcome = (p: PromiseLike<unknown>) =>
  p.then((rows) => ({ rows: [...(rows as unknown[])] }), (e: { code?: string; message: string }) => ({ code: e.code, error: e.message }));

beforeAll(async () => {
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const through = new URL(target);
  through.hostname = "127.0.0.1";
  through.port = String((server.address() as net.AddressInfo).port);
  url = through.href;
});
afterAll(() => { server.close(); });

describe.skipIf(!databaseUrl)("one question, one round trip", () => {
  it("a question with values takes one trip from the second time on, in order, each with its own answer", async () => {
    const run = (teach: boolean) => withClient(teach, async (sql) => {
      await sql.unsafe("SELECT $1::int AS n", [0]);
      line.trips = 0;
      const got = await Promise.all(Array.from({ length: 20 }, (_, n) => sql.unsafe("SELECT $1::int AS n", [n])));
      return { trips: line.trips, got: got.map((r) => r[0].n) };
    });
    const plain = await run(false);
    const taught = await run(true);
    expect(plain.trips).toBe(40);
    expect(taught.trips).toBe(20);
    expect(taught.got).toEqual(plain.got);
  });

  it("every value is written exactly as the plain driver writes it", async () => {
    const at = new Date("2026-12-27T03:04:05.678Z");
    const cases: Record<string, unknown[]> = {
      text: ["", "a'b\"c\\", "中文", 5, true, at, null], int: [1, "2", 1.5, "", "abc", true, null], bigint: [1, "9007199254740993", 12n, null],
      "numeric(14,4)": ["1.23456", 7, 0.1 + 0.2, "x"], boolean: [true, false, 1, 0, "true", "maybe", null],
      jsonb: [{ a: [1, "é"] }, "text", '{"a":1}', 5, true, [], [1, 2], null], date: ["2026-12-27", at, "not a day", null],
      timestamptz: ["2026-12-27 08:00:00+08", at, "soon", null], "text[]": ["{a,b}", ["a", 'b,c"d'], null], uuid: ["6f1c1a52-3f0e-4f6e-9d53-0d4f4d1a2b3c", "nope"],
    };
    const run = (teach: boolean, times: number) => withClient(teach, async (sql) => {
      const all: unknown[] = [];
      for (const [type, values] of Object.entries(cases)) {
        for (const value of values) {
          let last: unknown;
          for (let i = 0; i < times; i++) last = await outcome(sql.unsafe(`SELECT ($1::${type})::text AS stored`, [value as never]));
          all.push([type, String(value), last]);
        }
      }
      return all;
    });
    expect(await run(true, 2)).toEqual(await run(false, 1));
  });

  it("good and bad questions sent together never get each other's answer", async () => {
    await withClient(true, async (sql) => {
      const kinds = [
        (n: number) => ({ ask: () => sql.unsafe("SELECT $1::int AS n", [n]), want: n }),
        (n: number) => ({ ask: () => sql.unsafe("SELECT 10 / $1::int AS n", [n - n]), code: "22012" }),
        (n: number) => ({ ask: () => sql.unsafe("SELECT $1::int AS n", [`${n}x`]), code: "22P02" }),
        () => ({ ask: () => sql.unsafe("SELECT $1::int AS n", [undefined as never]), code: "UNDEFINED_VALUE" }),
        (n: number) => ({ ask: () => sql.unsafe(`SELECT ${n} AS n`), want: n }),
      ];
      const asked = Array.from({ length: 150 }, (_, i) => kinds[(i * 7 + ((i * i) % 3)) % kinds.length](i + 1));
      const got = await Promise.all(asked.map((a) => outcome(a.ask())));
      got.forEach((g, i) => {
        const { want, code } = asked[i] as { want?: number; code?: string };
        if (code) expect(g).toMatchObject({ code });
        else expect(g).toEqual({ rows: [{ n: want }] });
      });
    });
  });

  it("a transaction is kept whole or not at all", async () => {
    await withClient(true, async (sql) => {
      await sql.unsafe("CREATE TEMP TABLE one_trip_rows (i int)");
      const add = (tx: { unsafe: Sql["unsafe"] }, i: unknown) => tx.unsafe("INSERT INTO one_trip_rows (i) VALUES ($1)", [i as never]);
      await sql.begin((tx) => Promise.all([1, 2, 3].map((i) => add(tx, i))));
      await expect(sql.begin(async (tx) => { await add(tx, 9); await add(tx, "bad"); })).rejects.toThrow();
      expect((await sql.unsafe("SELECT i FROM one_trip_rows ORDER BY i")).map((r) => r.i)).toEqual([1, 2, 3]);
    });
  });
});
