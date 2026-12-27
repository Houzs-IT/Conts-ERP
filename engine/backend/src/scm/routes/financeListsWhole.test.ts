import { describe, expect, test } from 'vitest';
import { listDepositInvoicesHandler } from './deposit-invoices';
import { listReceiptsHandler } from './receipts';

/* Finance reads these lists as the whole story and adds them up, and the database hands out at most a thousand rows a
   read without saying so. Both lists must come back whole past that. */

type Row = Record<string, unknown>;
const MOST = 1000;

/** A stand-in for the database client: filters are ignored, and every read stops at a thousand rows. */
function clientOf(tables: Record<string, Row[]>) {
  const reads: Record<string, number> = {};
  const from = (table: string) => {
    let window: [number, number] = [0, MOST - 1];
    const q: Record<string, unknown> = {};
    for (const verb of ['select', 'eq', 'neq', 'in', 'is', 'not', 'gte', 'lte', 'lt', 'gt', 'or', 'order']) q[verb] = () => q;
    q.limit = (n: number) => { window = [0, n - 1]; return q; };
    q.range = (a: number, b: number) => { window = [a, b]; return q; };
    q.then = (done: (r: unknown) => unknown) => {
      reads[table] = (reads[table] ?? 0) + 1;
      return Promise.resolve({ data: (tables[table] ?? []).slice(window[0], Math.min(window[1] + 1, window[0] + MOST)), error: null }).then(done);
    };
    return q;
  };
  return { reads, sb: { from, schema: () => ({ from }) } };
}

const contextOf = (sb: unknown) => ({
  get: (k: string) => (k === 'supabase' ? sb : k === 'companyId' ? 1 : undefined),
  req: { query: () => undefined },
  json: (body: unknown, status = 200) => ({ body, status }),
}) as unknown as Parameters<typeof listDepositInvoicesHandler>[0];

const many = (n: number, row: (i: number) => Row) => Array.from({ length: n }, (_, i) => row(i));

describe('finance lists past a thousand rows', () => {
  test('every deposit invoice is listed', async () => {
    const { sb } = clientOf({ acc_deposit_invoices: many(2300, (i) => ({ id: `d${i}`, di_number: `DI-${i}`, credit_note_id: null })) });
    const res = await listDepositInvoicesHandler(contextOf(sb)) as unknown as { status: number; body: { rows: Row[] } };
    expect(res.status).toBe(200);
    expect(new Set(res.body.rows.map((r) => r.id)).size).toBe(2300);
  });

  test('every general and debtor receipt is listed', async () => {
    const receipt = (kind: string) => (i: number) => ({ id: `${kind}${i}`, receipt_number: `${kind}-${i}`, receipt_date: '2026-12-01', total_sen: 100, status: 'POSTED' });
    const { sb } = clientOf({ acc_receipts: many(1500, receipt('g')), acc_debtor_receipts: many(1001, receipt('d')) });
    const res = await listReceiptsHandler(contextOf(sb)) as unknown as { status: number; body: { receipts: Row[] } };
    expect(res.status).toBe(200);
    expect(res.body.receipts.filter((r) => r.kind === 'GENERAL')).toHaveLength(1500);
    expect(res.body.receipts.filter((r) => r.kind === 'DEBTOR')).toHaveLength(1001);
  });
});
