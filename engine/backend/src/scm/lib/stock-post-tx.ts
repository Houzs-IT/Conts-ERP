/* A document's status and its stock written as ONE transaction (ported from Houzs #5624). Written one by one, a failure
   part-way left a goods receipt POSTED with nothing in stock. */
import { resolveDatabaseUrl, getSql } from '../../db/pg';
import { isConnFailure, retryingSql } from '../../db/retryingSql';
import type { Sql } from 'postgres';
import { pgTransactionSupabase } from './pg-supabase-transaction';

export const STOCK_TX_ROLLED_BACK = 'stock_tx_rolled_back';

type StockTxClient = ReturnType<typeof pgTransactionSupabase>;
export type StockTxFailure = { ok: false; reason: string; status: number; detail?: string };

/** `{ ok: true }` commits; `{ ok: false }` rolls back and is handed back as it was; a throw rolls back and answers a failure. */
export type StockTx = <R extends { ok: boolean }>(work: (tx: StockTxClient) => Promise<R>) => Promise<R | StockTxFailure>;

class Rollback<R> {
  constructor(readonly outcome: R) {}
}

const failure = (detail: string): StockTxFailure => ({ ok: false, reason: STOCK_TX_ROLLED_BACK, status: 503, detail });

export function stockTxOver(sql: Pick<Sql, 'begin'>): StockTx {
  return async <R extends { ok: boolean }>(work: (tx: StockTxClient) => Promise<R>): Promise<R | StockTxFailure> => {
    try {
      return await sql.begin(async (tx) => {
        const out = await work(pgTransactionSupabase(tx as unknown as Sql));
        if (!out.ok) throw new Rollback(out);
        return out;
      }) as unknown as R;
    } catch (error) {
      if (error instanceof Rollback) return error.outcome as R;
      console.error('[stock-post-tx] rolled back:', error);
      return failure(isConnFailure(error) ? 'the database is busy' : error instanceof Error ? error.message : String(error));
    }
  };
}

/** This request's runner. Without a database address the post refuses: it never falls back to writing step by step. */
export function stockTxFor(env: Parameters<typeof resolveDatabaseUrl>[0]): StockTx {
  return async (work) => {
    const url = resolveDatabaseUrl(env);
    if (!url) return failure('the PostgreSQL transaction service is not configured');
    return stockTxOver(retryingSql(() => getSql(url)))(work);
  };
}

export const isStockTxFailure = (r: { reason?: string }): boolean => r.reason === STOCK_TX_ROLLED_BACK;

/** Why a receipt was not posted, in words staff can read. */
export const postRefusalWords = (r: { reason: string }): string =>
  isStockTxFailure(r) ? 'its stock could not be saved, so nothing was posted. Please try again.' : r.reason;

/** What staff read when nothing was written. */
export const STOCK_TX_REFUSAL = {
  error: STOCK_TX_ROLLED_BACK,
  message: 'Nothing was posted: the goods receipt and its stock are saved together, and one of them could not be saved. Please try again.',
};
