import { parsePgrestInList } from './pgrest-in-list';

export type Row = Record<string, any>;

export interface FakeUniqueIndex {
  table: string;
  column: string;
  covers?: (r: Row) => boolean;
  name?: string;
}

export function fakeSb(
  tables: Record<string, Row[]>,
  missing: Record<string, string[]> = {},
  unique: FakeUniqueIndex[] = [],
  numericIdTables: string[] = [],
  maxRows: number | null = null,
) {
  const from = (table: string) => {
    const mintId = (n: number): string | number => (numericIdTables.includes(table) ? n : `row-${n}`);
    tables[table] ??= [];
    const filters: Array<(r: Row) => boolean> = [];
    const sorts: Array<{ col: string; asc: boolean }> = [];
    let limitN: number | null = null;
    let pendingInsert: Row | null = null;
    let pendingRows: Row[] | null = null;
    let pendingUpdate: Row | null = null;
    let pendingDelete = false;
    let columnError: { code: string; message: string } | null = null;
    let updated: Row[] | null = null;
    let wantCount = false;
    let headOnly = false;
    let selectCalled = false;
    let lastInserted: Row | null = null;
    let rangeFrom: number | null = null;
    let rangeTo: number | null = null;
    const matched = () => {
      const rs = tables[table].filter((r) => filters.every((f) => f(r)));
      for (const { col, asc } of [...sorts].reverse()) {
        rs.sort((a, b) => {
          const x = a[col];
          const y = b[col];
          if (x === y) return 0;
          if (x == null) return 1;
          if (y == null) return -1;
          const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
          return asc ? cmp : -cmp;
        });
      }
      return rs;
    };
    const rows = () => {
      const rs = matched();
      const windowed = rangeFrom != null ? rs.slice(rangeFrom, (rangeTo ?? rs.length - 1) + 1) : rs;
      const capped = limitN == null ? windowed : windowed.slice(0, limitN);
      return maxRows == null ? capped : capped.slice(0, maxRows);
    };
    const uniqueViolation = (payload: Row) => {
      for (const ix of unique) {
        if (ix.table !== table) continue;
        const value = payload[ix.column];
        if (value == null) continue;
        if (ix.covers && !ix.covers(payload)) continue;
        const clash = tables[table].some(
          (r) => r[ix.column] === value && (!ix.covers || ix.covers(r)),
        );
        if (clash) {
          return {
            code: '23505',
            message: `duplicate key value violates unique constraint "${ix.name ?? `${table}_${ix.column}_idx`}"`,
          };
        }
      }
      return null;
    };
    const settle = () => {
      if (columnError) return { data: null, error: columnError };
      if (headOnly) return { data: null, count: matched().length, error: null };
      if (pendingRows) {
        for (const row of pendingRows) {
          const violated = uniqueViolation(row);
          if (violated) return { data: null, error: violated };
        }
        const written = pendingRows.map((row, i) => ({ id: mintId(tables[table].length + i + 1), ...row }));
        tables[table].push(...written);
        lastInserted = written[0] ?? null;
        return { data: selectCalled ? written : null, error: null };
      }
      if (pendingInsert) {
        const violated = uniqueViolation(pendingInsert);
        if (violated) return { data: null, error: violated };
        const written = { id: mintId(tables[table].length + 1), ...pendingInsert };
        tables[table].push(written);
        lastInserted = written;
        return { data: null, error: null };
      }
      if (pendingDelete) {
        const doomedRows = rows();
        const doomed = new Set(doomedRows);
        tables[table] = tables[table].filter((r) => !doomed.has(r));
        updated = doomedRows;
        return { data: null, error: null };
      }
      if (pendingUpdate) {
        const touched = rows();
        for (const r of touched) Object.assign(r, pendingUpdate);
        updated = touched;
        return { data: null, error: null };
      }
      return wantCount
        ? { data: rows(), count: matched().length, error: null }
        : { data: rows(), error: null };
    };
    const builder: any = {
      select(cols?: string, opts?: { count?: string; head?: boolean }) {
        const gone = (missing[table] ?? []).filter((c) => (cols ?? '').split(',').map((x) => x.trim()).includes(c));
        if (gone.length) columnError = { code: '42703', message: `column ${table}.${gone[0]} does not exist` };
        if (opts?.count) wantCount = true;
        if (opts?.head) headOnly = true;
        selectCalled = true;
        return builder;
      },
      insert(payload: Row | Row[]) {
        if (Array.isArray(payload)) pendingRows = payload;
        else pendingInsert = payload;
        return builder;
      },
      upsert(payload: Row | Row[], opts?: { onConflict?: string }) {
        const rows = Array.isArray(payload) ? payload : [payload];
        const keys = String(opts?.onConflict ?? '').split(',').map((k) => k.trim()).filter(Boolean);
        const leftover: Row[] = [];
        for (const r of rows) {
          const hit = keys.length > 0
            ? tables[table].find((t) => keys.every((k) => String(t[k]) === String(r[k])))
            : undefined;
          if (hit) Object.assign(hit, r);
          else leftover.push(r);
        }
        if (leftover.length > 0) {
          if (Array.isArray(payload)) pendingRows = leftover;
          else pendingInsert = leftover[0]!;
        }
        return builder;
      },
      update(patch: Row) { pendingUpdate = patch; return builder; },
      delete() { pendingDelete = true; return builder; },
      eq(col: string, val: unknown) { filters.push((r) => String(r[col]) === String(val)); return builder; },
      is(col: string, val: unknown) {
        filters.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val));
        return builder;
      },
      not(col: string, op: string, val: unknown) {
        if (op !== 'is') throw new Error(`fake-postgrest: not(${op}) is not implemented`);
        filters.push((r) => !(val === null ? r[col] === null || r[col] === undefined : r[col] === val));
        return builder;
      },
      neq(col: string, val: unknown) { filters.push((r) => String(r[col]) !== String(val)); return builder; },
      in(col: string, vals: unknown[]) { filters.push((r) => vals.map(String).includes(String(r[col]))); return builder; },
      filter(col: string, op: string, val: unknown) {
        if (op !== 'in') throw new Error(`fake-postgrest: filter(${op}) is not implemented`);
        const vals = parsePgrestInList(String(val));
        filters.push((r) => vals.includes(String(r[col])));
        return builder;
      },
      gt(col: string, val: unknown) {
        filters.push((r) => r[col] != null && (typeof r[col] === 'number' ? Number(r[col]) > Number(val) : String(r[col]) > String(val)));
        return builder;
      },
      lt(col: string, val: unknown) {
        filters.push((r) => r[col] != null && (typeof r[col] === 'number' ? Number(r[col]) < Number(val) : String(r[col]) < String(val)));
        return builder;
      },
      gte(col: string, val: unknown) {
        filters.push((r) => r[col] != null && (typeof r[col] === 'number' ? Number(r[col]) >= Number(val) : String(r[col]) >= String(val)));
        return builder;
      },
      lte(col: string, val: unknown) {
        filters.push((r) => r[col] != null && (typeof r[col] === 'number' ? Number(r[col]) <= Number(val) : String(r[col]) <= String(val)));
        return builder;
      },
      like(col: string, pattern: string) {
        const rx = new RegExp(`^${String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`);
        filters.push((r) => rx.test(String(r[col] ?? '')));
        return builder;
      },
      ilike(col: string, pattern: string) {
        const rx = new RegExp(`^${String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 'i');
        filters.push((r) => rx.test(String(r[col] ?? '')));
        return builder;
      },
      or(expr: string) {
        const terms = String(expr).split(/,(?![^()]*\))/).map((t) => {
          const [col, op, ...rest] = t.split('.');
          const val = rest.join('.');
          if (op === 'in') {
            const vals = val.replace(/^\(|\)$/g, '').split(',').map((v) => v.replace(/^"|"$/g, ''));
            return (r: Row) => vals.includes(String(r[col!]));
          }
          if (op === 'ilike') {
            const rx = new RegExp(`^${val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 'i');
            return (r: Row) => rx.test(String(r[col!] ?? ''));
          }
          if (op === 'eq') return (r: Row) => String(r[col!]) === val;
          if (op === 'is' && (val === 'true' || val === 'false')) return (r: Row) => r[col!] === (val === 'true');
          if (op === 'is' && val === 'null') return (r: Row) => r[col!] === null || r[col!] === undefined;
          throw new Error(`fake-postgrest: or(${t}) is not implemented`);
        });
        filters.push((r) => terms.some((f) => f(r)));
        return builder;
      },
      order(col?: string, opts?: { ascending?: boolean }) {
        if (col) sorts.push({ col, asc: opts?.ascending !== false });
        return builder;
      },
      limit(n: number) { limitN = n; return builder; },
      range(from: number, to: number) { rangeFrom = from; rangeTo = to; return builder; },
      maybeSingle: async () => {
        const settled = settle();
        if (settled.error) return { data: null, error: settled.error };
        if (updated) return { data: updated[0] ?? null, error: null };
        return { data: lastInserted ?? rows()[0] ?? null, error: null };
      },
      single: async () => {
        const settled = settle();
        if (settled.error) return { data: null, error: settled.error };
        const row = lastInserted ?? rows()[0] ?? null;
        if (!row) {
          return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
        }
        return { data: row, error: null };
      },
      then(resolve: (v: unknown) => unknown) {
        return Promise.resolve(settle()).then((v) => resolve(updated && selectCalled && !(v as { error?: unknown }).error ? { data: updated, error: null } : v));
      },
    };
    return builder;
  };
  const schemaCalls: string[] = [];
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const api: {
    from: (t: string) => any;
    tables: Record<string, Row[]>;
    schema: (s: string) => any;
    schemaCalls: string[];
    rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>;
    rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>;
    rpcHandlers: Record<string, (args: Record<string, unknown>) => unknown>;
  } = {
    from,
    tables,
    schema: (s: string) => { schemaCalls.push(s); return api; },
    schemaCalls,
    rpcCalls,
    rpcHandlers: {},
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      rpcCalls.push({ fn, args });
      const handler = api.rpcHandlers[fn];
      if (!handler) {
        return {
          data: null,
          error: { code: 'PGRST202', message: `Could not find the function public.${fn} in the schema cache` },
        };
      }
      try {
        return { data: handler(args) ?? null, error: null };
      } catch (e) {
        return { data: null, error: { message: String((e as Error)?.message ?? e) } };
      }
    },
  };
  return api as never as typeof api;
}

export function publicTablesOnly<T extends { from: (t: string) => unknown; schema: (s: string) => unknown }>(sb: T, publicTables: readonly string[]): T {
  const only = new Set(publicTables);
  return {
    ...sb,
    from: (t: string) => {
      if (only.has(t)) throw new Error(`${t} lives in the public schema: read it through .schema('public')`);
      return sb.from(t);
    },
    schema: (s: string) => (s === 'public' ? sb : sb.schema(s)),
  } as T;
}

export function asCopies<T extends object>(sb: T): T {
  const clone = (v: unknown) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  /* eslint-disable @typescript-eslint/no-explicit-any -- a proxy over the untyped query builder */
  const wrap = (b: any): any => new Proxy(b, {
    get(t, p) {
      const v = t[p];
      if (typeof v !== 'function') return v;
      if (p === 'maybeSingle' || p === 'single') return async (...a: unknown[]) => { const r = await v.apply(t, a); return { ...r, data: clone(r.data) }; };
      if (p === 'then') return (res: any, rej: any) => v.call(t, (r: any) => res({ ...r, data: clone(r?.data) }), rej);
      return (...a: unknown[]) => { const out = v.apply(t, a); return out === t ? wrap(t) : out; };
    },
  });
  return new Proxy(sb, {
    get(t: any, p) {
      if (p === 'from') return (tbl: string) => wrap(t.from(tbl));
      if (p === 'schema') return (s: string) => asCopies(t.schema(s));
      const v = t[p];
      return typeof v === 'function' ? v.bind(t) : v;
    },
  }) as T;
  /* eslint-enable @typescript-eslint/no-explicit-any */
}
