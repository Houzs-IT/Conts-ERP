// PostgREST finds a function by the names of its arguments. The app sent p_item_code where the SQL says p_product_code, so goods
// shipped before they were received never got their cost on a one-line receipt, and the error was hidden as "function not created yet".
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { reconcileDropshipBatches } from '../src/scm/lib/inventory-movements';
import { reconcileUncostedOuts } from '../src/scm/lib/oversell-retrocost';

const schema = readFileSync(new URL('../../../migrations-pg/0044_scm_schema.sql', import.meta.url), 'utf8');
const argumentsOf = (fn: string): string[] => {
  const found = new RegExp(`FUNCTION scm\\.${fn}\\(([^)]*)\\)`).exec(schema);
  if (!found) throw new Error(`${fn} is not in the schema`);
  return found[1]!.split(',').map((a) => a.trim().split(/\s+/)[0]!).sort();
};

const bucket = { warehouse_id: 'w1', item_code: 'P1', variant_key: '', batch_no: 'PO-1' };
const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
const sb = (error: { message: string } | null) => ({ rpc: async (name: string, args: Record<string, unknown>) => { calls.push({ name, args }); return { data: 0, error }; }, from: () => { throw new Error('not read here'); } });
const run = {
  fn_reconcile_dropship_batch: (error: { message: string } | null) => reconcileDropshipBatches(sb(error), [bucket], 'u1'),
  fn_reconcile_uncosted_out: (error: { message: string } | null) => reconcileUncostedOuts(sb(error), [bucket], '2026-07-15T12:00:00.000Z', 'u1'),
};

afterEach(() => { calls.length = 0; vi.restoreAllMocks(); });

describe.each(Object.keys(run) as Array<keyof typeof run>)('%s', (fn) => {
  test('is called with the names the SQL declares', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await run[fn](null);
    expect(calls.map((c) => c.name)).toEqual([fn]);
    expect(Object.keys(calls[0]!.args).sort()).toEqual(argumentsOf(fn));
  });

  test('a failure is logged, also when it names the function', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await run[fn]({ message: `Could not find the function scm.${fn}` });
    expect(log).toHaveBeenCalled();
  });
});
