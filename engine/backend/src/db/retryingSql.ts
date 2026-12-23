/* A connection that asks again when it is refused: behind env.DB (d1-compat), and for code that opens its own.

   The session pooler turns a new connection away while all of its 15 are taken. env.DB has waited and asked again since
   3 Nov 2026 (d1-compat); a request on its own connection failed at once, so an order page now and then opened with
   "Something went wrong" while the rest of the screen loaded (21 Dec 2026).

   Nothing is ever written twice: a transaction starts over only while its first line has not run, a read whenever the
   connection failed, and any other statement only when the connection was refused, so it never ran. Only a read is given up on
   when it hangs: a write that has not answered may still go through. */

import type { ParameterOrJSON, Row, Sql } from "postgres";

// Cap the FIRST query attempt at ~12s so a hung Hyperdrive connection (one
// where the socket never errors, the postgres.js promise just never settles —
// the failure mode behind the recurring "Failed to fetch / server took too long
// to respond" reports) gets retried on a fresh client instead of riding the
// Workers runtime's ~30s hang-detector to a kill. The marker message is matched
// by isConnFailure so the existing retry path catches it. The retry attempt
// is intentionally NOT timed — a genuinely slow-but-healthy query still
// completes; Workers' own cap is the backstop.
const FIRST_ATTEMPT_TIMEOUT_MS = 12_000;
const FIRST_ATTEMPT_TIMEOUT_MARKER =
  "d1-compat first attempt timed out — connection appears hung";

// Hyperdrive pools connections to the Supabase pooler origin-side. After a
// deploy (fresh pool) or a quiet period (pooler reaps idle conns) the first
// query can hit a dead/cold connection and fail with one of these. We retry
// on a FRESH client (a new postgres.js instance with its own slot, never the
// stuck one, which is what caused the old "waiting for an open slot" hang).
// Real query errors (constraints, syntax) don't match and propagate unchanged.
//
// A lost connection does NOT prove the statement never ran: the server may have
// done it and only the answer was lost. So a read is asked again on any of
// these, and a write only on the ones in NEVER_RAN_RE.
//
// "Cannot perform I/O on behalf of a different request" is also retried here as
// belt-and-suspenders: the root cause (a DB client shared across request
// contexts) is fixed in middleware/db.ts, but if any residual cross-context use
// slips through, the retry runs makeSql() to open a FRESH socket in the CURRENT
// request's context — which resolves it instead of surfacing a generic 500.
//
// SINGLE SOURCE OF TRUTH for "transient connection failure" — exported so
// index.ts humanizeError() classifies the SAME strings as a retryable 503
// (not a generic 500). The retry layer and the user-facing classifier must
// never drift apart.
// NEVER add a real SQL/logic error (constraint/syntax/column does not exist) —
// those must stay non-retryable so genuine bugs surface immediately.
// "(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15": the Supabase
// session pooler behind Hyperdrive refusing a new connection while a burst of reads holds all 15 (3 Nov 2026: a
// project workspace's ten parallel reads failed this way about one in five times). Refused before it ran: safe to retry.
export const TRANSIENT_CONN_RE =
  /CONNECTION_CLOSED|Network connection lost|ECONNRESET|ECONNREFUSED|connection closed|terminating connection|server closed the connection|EPIPE|Timed out .*pool|d1-compat first attempt timed out|Cannot perform I\/O on behalf of a different request|too many clients already|remaining connection slots are reserved|Connection terminated|ETIMEDOUT|fetch failed|socket hang up|MaxClientsInSessionMode|EMAXCONNSESSION|max clients reached/i;

// The connection was refused before anything could be sent on it.
const NEVER_RAN_RE =
  /EMAXCONNSESSION|max clients reached|MaxClientsInSessionMode|too many clients already|remaining connection slots are reserved|ECONNREFUSED/i;

const messageOf = (e: unknown): string => String((e as { message?: unknown } | null | undefined)?.message ?? e ?? "");

/** The connection failed (refused, dropped or hung), not the query. */
export const isConnFailure = (e: unknown): boolean => TRANSIENT_CONN_RE.test(messageOf(e));

const neverRan = (e: unknown): boolean => NEVER_RAN_RE.test(messageOf(e));

// A hung connection never errors by itself, so it is given up on here.
async function withinFirstAttempt<T>(work: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(FIRST_ATTEMPT_TIMEOUT_MARKER)), FIRST_ATTEMPT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timedOut]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const RETRIES = 3;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Run `attempt` after `first` failed on the connection: up to 3 tries with a short backoff, each on a client of its
 * own. An error that is not `retryable` (a real query error) is thrown at once; after the last try, the last error. */
async function tryAgain<T>(
  first: unknown,
  attempt: () => PromiseLike<T>,
  retryable: (e: unknown) => boolean,
): Promise<T> {
  let lastErr = first;
  for (let i = 0; i < RETRIES; i++) {
    console.warn(`[db-retry ${i + 1}/${RETRIES}] ${messageOf(lastErr).slice(0, 70)}`);
    // A full pool frees up as the burst's other reads finish: wait a moment (spread out, so the waiting requests do
    // not all come back at once) instead of asking again straight away.
    if (i === 0 && neverRan(lastErr)) await pause(150 + Math.random() * 250);
    try {
      return await attempt();
    } catch (e) {
      lastErr = e;
      if (!retryable(e)) throw e;
      if (i < RETRIES - 1) await pause(250 + i * 400);
    }
  }
  throw lastErr;
}

/** What such code needs of postgres.js: one statement, or one transaction. */
export interface RetryingSql {
  unsafe(text: string, params?: ParameterOrJSON<never>[]): Promise<Row[]>;
  begin<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
}

const WRITES_IN_WITH_RE = /\b(insert\s+into|update|delete\s+from|merge\s+into)\s/i;
const isRead = (text: string): boolean => /^\s*select\b/i.test(text) || (/^\s*with\b/i.test(text) && !WRITES_IN_WITH_RE.test(text));

export function retryingSql(open: () => Sql): RetryingSql {
  let client = open();
  async function run<T>(work: (sql: Sql) => PromiseLike<T>, retryable: (e: unknown) => boolean, canTimeOut = false): Promise<T> {
    let used = client;
    try {
      return await (canTimeOut ? withinFirstAttempt(work(used)) : work(used));
    } catch (e) {
      if (!retryable(e)) throw e;
      return tryAgain(e, () => {
        /* Statements sent together fail together: the first to come back opens a new client, and the others share it. */
        if (client === used) client = open();
        used = client;
        return work(used);
      }, retryable);
    }
  }
  return {
    unsafe: (text, params) => {
      const canRepeat = isRead(text);
      return run((sql) => sql.unsafe(text, params), canRepeat ? isConnFailure : neverRan, canRepeat);
    },
    begin: <T>(fn: (tx: Sql) => Promise<T>) => {
      let started = false;
      return run<T>(
        (sql) => sql.begin((tx) => { started = true; return fn(tx as unknown as Sql); }) as Promise<T>,
        (e) => !started && isConnFailure(e),
      );
    },
  };
}
