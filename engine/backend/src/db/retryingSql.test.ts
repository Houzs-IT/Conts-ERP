import type { Sql } from "postgres";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { retryingSql } from "./retryingSql";

const FULL = new Error("(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15");
const LOST = new Error("write CONNECTION_CLOSED");

/** Clients in the order they are opened; each one's statements fail with its errors in turn, then answer. */
function clients(...failures: Error[][]) {
  const asked: string[][] = [];
  const open = () => {
    const mine: string[] = [];
    const errors = [...(failures[asked.length] ?? [])];
    asked.push(mine);
    const unsafe = async (text: string) => {
      mine.push(text);
      const e = errors.shift();
      if (e) throw e;
      return [{ client: asked.indexOf(mine) + 1 }];
    };
    return { unsafe, begin: async (fn: (tx: unknown) => Promise<unknown>) => { await unsafe("begin"); return fn({ unsafe }); } } as unknown as Sql;
  };
  return { asked, sql: retryingSql(open) };
}

const settle = async <T>(work: Promise<T>): Promise<T | string> => {
  const out = work.catch((e: unknown) => String((e as Error).message));
  await vi.runAllTimersAsync();
  return out;
};

describe("a connection that asks again (21 Dec 2026)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, "warn").mockImplementation(() => undefined); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("answers a refused read from a new client", async () => {
    const { asked, sql } = clients([FULL]);
    expect(await settle(sql.unsafe("select 1"))).toEqual([{ client: 2 }]);
    expect(asked).toEqual([["select 1"], ["select 1"]]);
  });

  it("opens one new client for reads that were refused together", async () => {
    const { asked, sql } = clients([FULL, FULL, FULL]);
    await settle(Promise.all([sql.unsafe("select 1"), sql.unsafe("select 2"), sql.unsafe("select 3")]));
    expect(asked[0]).toHaveLength(3);
    expect(asked[1]!.sort()).toEqual(["select 1", "select 2", "select 3"]);
    expect(asked).toHaveLength(2);
  });

  it("sends a write again when the pooler refused it, not when the connection was lost", async () => {
    const refused = clients([FULL]);
    expect(await settle(refused.sql.unsafe("update t set a = 1"))).toEqual([{ client: 2 }]);
    const lost = clients([LOST]);
    expect(await settle(lost.sql.unsafe("update t set a = 1"))).toBe(LOST.message);
    expect(lost.asked).toEqual([["update t set a = 1"]]);
  });

  it("starts a transaction over only while its first line has not run", async () => {
    const work = vi.fn(async (tx: Sql) => tx.unsafe("insert into t values (1)"));
    const refused = clients([LOST]);
    expect(await settle(refused.sql.begin(work))).toEqual([{ client: 2 }]);
    expect(work).toHaveBeenCalledTimes(1);

    work.mockClear();
    work.mockImplementationOnce(async () => { throw FULL; });
    const inside = clients();
    expect(await settle(inside.sql.begin(work))).toBe(FULL.message);
    expect(work).toHaveBeenCalledTimes(1);
    expect(inside.asked).toEqual([["begin"]]);
  });

  it("gives up on a read that hangs and asks a new client, but waits for a write", async () => {
    const HANG_LIMIT_MS = 12_000;
    let opened = 0;
    const open = () => {
      const isHung = opened++ === 0;
      return { unsafe: () => (isHung ? new Promise(() => undefined) : Promise.resolve([{ client: opened }])) } as unknown as Sql;
    };
    const read = retryingSql(open).unsafe("select 1");
    await vi.advanceTimersByTimeAsync(HANG_LIMIT_MS);
    expect(await read).toEqual([{ client: 2 }]);

    opened = 0;
    let hasAnswered = false;
    void retryingSql(open).unsafe("update t set a = 1").finally(() => { hasAnswered = true; });
    await vi.advanceTimersByTimeAsync(HANG_LIMIT_MS * 2);
    expect(hasAnswered).toBe(false);
    expect(opened).toBe(1);
  });

  it("gives up after three more tries, and never repeats a query error", async () => {
    const full = clients([FULL], [FULL], [FULL], [FULL], []);
    expect(await settle(full.sql.unsafe("select 1"))).toBe(FULL.message);
    expect(full.asked).toHaveLength(4);
    const wrong = clients([new Error('column "a" does not exist')]);
    expect(await settle(wrong.sql.unsafe("select a"))).toBe('column "a" does not exist');
    expect(wrong.asked).toHaveLength(1);
  });
});
