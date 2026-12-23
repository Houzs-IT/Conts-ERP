/* A connection that asks again when it is refused, for code that opens its own instead of using env.DB.

   The session pooler turns a new connection away while all of its 15 are taken. env.DB has waited and asked again since
   3 Nov 2026 (d1-compat); a request on its own connection failed at once, so an order page now and then opened with
   "Something went wrong" while the rest of the screen loaded (21 Dec 2026).

   Nothing is ever written twice: a transaction starts over only while its first line has not run, a read whenever the
   connection failed, and any other statement only when the pooler refused it, so it never ran. Only a read is given up on
   when it hangs: a write that has not answered may still go through. */

import type { ParameterOrJSON, Row, Sql } from "postgres";
import { isConnFailure, isPoolFull, tryAgain, withinFirstAttempt } from "./d1-compat";

/** What such code needs of postgres.js: one statement, or one transaction. */
export interface RetryingSql {
  unsafe(text: string, params?: ParameterOrJSON<never>[]): Promise<Row[]>;
  begin<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
}

const isRead = (text: string): boolean => /^\s*select\b/i.test(text);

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
      return run((sql) => sql.unsafe(text, params), canRepeat ? isConnFailure : isPoolFull, canRepeat);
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
