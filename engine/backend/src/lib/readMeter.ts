// @ts-expect-error -- node:async_hooks comes from the nodejs_compat flag; the backend has no @types/node.
import { AsyncLocalStorage } from "node:async_hooks";

const SAMPLE = 200;

export function listBytes(list: readonly unknown[], sample: number, size: (v: unknown) => number): number {
  const n = Math.min(list.length, sample);
  let sum = 0;
  // Uneven steps: lists repeat (every order's cards in department order), and
  // a fixed step would keep landing on the same department.
  for (let i = 0; i < n; i++) {
    const at = list.length === n ? i : ((i + ((i * 0.618034) % 1)) * list.length) / n;
    sum += size(list[Math.floor(at)]);
  }
  return n === 0 ? 0 : (sum / n) * list.length;
}

export function valueBytes(v: unknown, sample: number): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "string") return v.length;
  if (typeof v === "boolean") return 1;
  if (typeof v !== "object") return String(v).length;
  if (v instanceof Date) return 24;
  if (ArrayBuffer.isView(v)) return v.byteLength;
  // A JSON column, already parsed by the driver.
  const inner = Math.max(5, Math.floor(sample / 4));
  if (Array.isArray(v)) return 2 + v.length + listBytes(v, sample, (x) => valueBytes(x, inner));
  let sum = 2;
  for (const [k, x] of Object.entries(v)) sum += k.length + 4 + valueBytes(x, inner);
  return sum;
}

/** Bytes of a result as Postgres sends it: 7 per row and 4 per cell on top of the text. */
export function resultBytes(rows: unknown): number {
  if (!Array.isArray(rows)) return 0;
  return Math.round(
    listBytes(rows, SAMPLE, (row) => {
      let sum = 7;
      for (const v of Object.values((row ?? {}) as Record<string, unknown>)) sum += 4 + valueBytes(v, SAMPLE);
      return sum;
    }),
  );
}

/** The first table a statement touches. */
export function sqlTable(sql: string): string {
  const m = /\b(?:from|into|update|join)\s+"?(?:\w+"?\."?)?(\w+)/i.exec(sql);
  return m ? m[1].toLowerCase() : "-";
}

/** What one request read from the database. An estimate: long results are sampled, never copied. */
export class ReadMeter {
  bytes = 0;
  statements = 0;
  ms = 0;
  private tables = new Map<string, number>();
  /** Never throws: counting must not fail a query that worked. */
  add(sql: string, rows: unknown): void {
    try {
      const n = resultBytes(rows);
      this.bytes += n;
      this.statements += 1;
      const t = sqlTable(sql);
      this.tables.set(t, (this.tables.get(t) ?? 0) + n);
    } catch { /* uncounted */ }
  }
  largest(count: number): [string, number][] {
    return [...this.tables].sort((a, b) => b[1] - a[1]).slice(0, count);
  }
}

/** The meter of the request being answered; empty outside one. */
export const readScope: { run<R>(store: ReadMeter, fn: () => R): R; getStore(): ReadMeter | undefined } = new AsyncLocalStorage();
