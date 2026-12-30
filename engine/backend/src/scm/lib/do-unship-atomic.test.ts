// Cancelling a shipped delivery flipped it to cancelled first and put its goods back afterwards: a failure in between freed
// the order for a new delivery while the goods were still out of stock.
import { expect, test, vi } from 'vitest';
import { unshipDoAtomically } from './do-ship-atomic';
import { pgTransactionSupabase } from './pg-supabase-transaction';
import type { StockTx } from './stock-post-tx';

const ended: boolean[] = [];
const tx: StockTx = async (work) => {
  const out = await work({} as Parameters<Parameters<StockTx>[0]>[0]);
  ended.push(out.ok);
  return out;
};
const row = { id: 'do-1', status: 'CANCELLED' };

test('the status and the goods are kept together', async () => {
  const out = await unshipDoAtomically(tx, async () => ({ data: row, error: null }), async () => ({ errors: [], moved: ['back'] }));
  expect(out).toEqual({ ok: true, data: row, moved: ['back'] });
  expect(ended.at(-1)).toBe(true);
});

test('goods that cannot come back take the status with them', async () => {
  const out = await unshipDoAtomically(tx, async () => ({ data: row, error: null }), async () => ({ errors: ['lot locked'], moved: [] }));
  expect(out).toMatchObject({ ok: false, detail: 'lot locked' });
  expect(ended.at(-1)).toBe(false);
});

test('a status somebody else moved first, or the database refused, moves no stock and is handed back', async () => {
  const putBack = vi.fn();
  expect(await unshipDoAtomically(tx, async () => ({ data: null, error: null }), putBack)).toMatchObject({ reason: 'status_not_written' });
  const refused = Object.assign(new Error('invoiced'), { code: '23514' });
  const out = await unshipDoAtomically(tx, () => Promise.reject(refused), putBack);
  expect('write' in out && out.write.error?.code).toBe('23514');
  expect(putBack).not.toHaveBeenCalled();
});

test('the reversal function runs inside the transaction with its own arguments', async () => {
  const asked: Array<[string, unknown[]]> = [];
  const sql = { unsafe: async (text: string, args: unknown[]) => { asked.push([text, args]); return [{ n: 2 }]; } };
  const db = pgTransactionSupabase(sql as unknown as Parameters<typeof pgTransactionSupabase>[0]);
  expect(await db.rpc('fn_reverse_do_out', { p_do_id: 'do-1', p_performed_by: undefined, p_batched_only: false })).toEqual({ data: 2, error: null });
  expect(asked).toEqual([['SELECT scm.fn_reverse_do_out(p_do_id => $1::uuid, p_performed_by => $2::uuid, p_batched_only => $3::boolean) AS n', ['do-1', null, false]]]);
});
