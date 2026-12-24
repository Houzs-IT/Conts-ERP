import { describe, expect, test, beforeEach } from 'vitest';
import { requeueOneRow, requeueSkipped, REQUEUE_PUTS_IT_ON_ITS_WAY } from './autocount-requeue';
import { enqueueEdit } from './autocount-outbox';
import { newLineTargetOf } from './autocount-line-keys';
import { fakeSb, type Row } from './fake-postgrest';
import { resetWritebackFlagCache } from './autocount-writeback-flag';

const ERP_A = 'AKEMI APEX MATT (SP)';
const ERP_B = 'AKEMI ARISTOI MATT (SP)';
const SO_DOC = 'HC-SO-013394';

const soHeader = (): Row => ({
  doc_no: SO_DOC, so_date: '2026-08-29', debtor_name: 'ACME', agent: null,
  salesperson_id: 'staff-1', sales_location: 'KL', branding: null, venue: null,
  address1: null, address2: null, address3: null, address4: null,
  phone: null, ref: null, po_doc_no: null, internal_expected_dd: null,
  linked_ac_docno: 'SO-013394', company_id: 1,
});

const soItems = (): Row[] => ([
  { id: 'row-1', doc_no: SO_DOC, item_code: ERP_A, description: 'M', qty: 1, unit_price_sen: 100, cancelled: false, warehouse_id: null, linked_ac_dtlkey: 917137 },
  { id: 'row-2', doc_no: SO_DOC, item_code: ERP_B, description: 'M', qty: 1, unit_price_sen: 200, cancelled: false, warehouse_id: null, linked_ac_dtlkey: null },
]);

const editSkip = (extra: Row = {}): Row => ({
  id: 'skip-1', company_id: 1, op: 'edit', doc_type: 'SO', doc_no: SO_DOC,
  doc_id: null, payload: { body: {} }, status: 'skipped', attempts: 0,
  dedupe_key: null,
  last_error: 'refused, nothing sent (KeylessLineError): 1 of 8 line(s) carry no AutoCount DtlKey',
  created_at: '2026-08-31T02:00:00Z',
  ...extra,
});

const world = (outbox: Row[] = [editSkip()]) => fakeSb({
  app_config: [{ key: 'scm.autocount_writeback', value: '1' }],
  autocount_outbox: outbox,
  staff: [{ id: 'staff-1', name: 'Nurul Hidayah' }],
  mfg_sales_orders: [soHeader()],
  mfg_sales_order_items: soItems(),
  supplier_material_bindings: [],
});

const rows = (sb: { tables: Record<string, Row[]> }) => sb.tables.autocount_outbox ?? [];
const queued = (sb: { tables: Record<string, Row[]> }) => rows(sb).filter((r) => r.status === 'pending');

beforeEach(() => resetWritebackFlagCache());

describe('an edit that was held back can be re-sent, as a rebuild', () => {
  test('APPLY queues an edit whose payload carries Rebuild', async () => {
    const sb = world();
    const r = await requeueOneRow(sb as never, editSkip() as never, { apply: true, resendingThisRow: false });

    expect(r.outcome).toBe('requeued');
    const [row] = queued(sb);
    expect(row, 'nothing was queued').toBeTruthy();
    expect((row.payload as { body: Record<string, unknown> }).body.Rebuild).toBe(true);
  });

  test('DRY RUN says it would, and writes nothing', async () => {
    const sb = world();
    const before = JSON.stringify(rows(sb));
    const r = await requeueOneRow(sb as never, editSkip() as never, { apply: false, resendingThisRow: false });

    expect(r.outcome).toBe('would-requeue');
    expect(r.detail).toContain('REBUILD');
    expect(JSON.stringify(rows(sb))).toBe(before);
  });
});

describe('the two refusals a rebuild must never get past', () => {
  test('a document built by conversion is refused, and the reason says why', async () => {
    const sb = world([editSkip({ doc_type: 'DO', doc_id: 'do-1' })]);
    const r = await requeueOneRow(
      sb as never,
      editSkip({ doc_type: 'DO', doc_id: 'do-1' }) as never,
      { apply: true, resendingThisRow: false },
    );

    expect(r.outcome).toBe('not-recoverable');
    expect(r.detail).toContain('converted FROM');
    expect(queued(sb)).toHaveLength(0);
  });

  test('an ordinary save of the same document does NOT rebuild - it still refuses', async () => {
    const sb = fakeSb({
      app_config: [{ key: 'scm.autocount_writeback', value: '1' }],
      autocount_outbox: [],
      staff: [{ id: 'staff-1', name: 'Nurul Hidayah' }],
      mfg_sales_orders: [soHeader()],
      mfg_sales_order_items: soItems(),
      supplier_material_bindings: [],
    });

    expect(await enqueueEdit(sb as never, { companyId: 1, docType: 'SO', docNo: SO_DOC })).toBe(false);
    const written = rows(sb);
    expect(written).toHaveLength(1);
    expect(written[0].status).toBe('skipped');
    expect(String(written[0].last_error)).toContain('DtlKey');
  });
});

describe('a rebuilt line is a NEW line, so it must carry its item code', () => {
  test('every line in a rebuild payload carries an ItemCode', async () => {
    const sb = world();
    await requeueOneRow(sb as never, editSkip() as never, { apply: true, resendingThisRow: false });

    const body = (queued(sb)[0].payload as { body: { Lines: Array<Record<string, unknown>>; Rebuild?: unknown } }).body;
    expect(body.Rebuild).toBe(true);
    expect(body.Lines.length).toBeGreaterThan(0);
    for (const [i, line] of body.Lines.entries()) {
      expect(String(line.ItemCode ?? ''), `line ${i + 1} would be added blank`).not.toBe('');
    }
  });

  test('an ordinary keyed edit still sends no ItemCode at all', async () => {
    const sb = fakeSb({
      app_config: [{ key: 'scm.autocount_writeback', value: '1' }],
      autocount_outbox: [],
      staff: [{ id: 'staff-1', name: 'Nurul Hidayah' }],
      mfg_sales_orders: [soHeader()],
      mfg_sales_order_items: soItems().map((r) => ({ ...r, linked_ac_dtlkey: r.linked_ac_dtlkey ?? 917138 })),
      supplier_material_bindings: [],
    });

    expect(await enqueueEdit(sb as never, { companyId: 1, docType: 'SO', docNo: SO_DOC })).toBe(true);
    const body = (rows(sb)[0].payload as { body: { Lines: Array<Record<string, unknown>>; Rebuild?: unknown } }).body;
    expect(body.Rebuild).toBeUndefined();
    for (const line of body.Lines) expect(line).not.toHaveProperty('ItemCode');
  });
});

describe('after a rebuild the ERP has to learn the reissued keys', () => {
  test('every rebuilt line names the ERP rows behind it', async () => {
    const sb = world();
    await requeueOneRow(sb as never, editSkip() as never, { apply: true, resendingThisRow: false });

    const body = (queued(sb)[0].payload as { body: { Lines: Array<Record<string, unknown>> } }).body;
    for (const [i, line] of body.Lines.entries()) {
      expect(Array.isArray(line.ErpLineIds), `line ${i + 1} names no ERP row`).toBe(true);
      expect((line.ErpLineIds as string[]).length, `line ${i + 1} names no ERP row`).toBeGreaterThan(0);
    }
  });

  test('newLineTargetOf treats a rebuild as all-new with no known keys', async () => {
    const sb = world();
    await requeueOneRow(sb as never, editSkip() as never, { apply: true, resendingThisRow: false });
    const payload = queued(sb)[0].payload as { body: { Lines: Array<Record<string, unknown>> } };

    const target = newLineTargetOf('SO', payload);
    expect(target, 'a rebuild names no lines to store').not.toBeNull();
    expect(target?.newIds).toHaveLength(payload.body.Lines.length);
    expect(target?.knownKeys).toEqual([]);
  });

  test('an ordinary edit still names nothing new', async () => {
    const sb = fakeSb({
      app_config: [{ key: 'scm.autocount_writeback', value: '1' }],
      autocount_outbox: [],
      staff: [{ id: 'staff-1', name: 'Nurul Hidayah' }],
      mfg_sales_orders: [soHeader()],
      mfg_sales_order_items: soItems().map((r) => ({ ...r, linked_ac_dtlkey: r.linked_ac_dtlkey ?? 917138 })),
      supplier_material_bindings: [],
    });

    expect(await enqueueEdit(sb as never, { companyId: 1, docType: 'SO', docNo: SO_DOC })).toBe(true);
    expect(newLineTargetOf('SO', rows(sb)[0].payload as { body?: unknown })).toBeNull();
  });
});

describe('a document refused many times is re-queued ONCE', () => {
  const manySkips = (n: number): Row[] => Array.from({ length: n }, (_, i) => editSkip({
    id: `skip-${i + 1}`,
    created_at: `2026-09-0${(i % 8) + 1}T02:00:00Z`,
  }));

  test('APPLY queues one pending row for twenty-one refusals', async () => {
    const sb = world(manySkips(21));
    const results = await requeueSkipped(sb as never, { docNo: SO_DOC, apply: true });

    expect(results).toHaveLength(21);
    expect(results.filter((r) => r.outcome === 'requeued')).toHaveLength(1);
    expect(results.filter((r) => r.outcome === 'already-queued')).toHaveLength(20);
    expect(queued(sb)).toHaveLength(1);
  });

  test('the DRY RUN predicts the same one, not twenty-one', async () => {
    const sb = world(manySkips(21));
    const results = await requeueSkipped(sb as never, { docNo: SO_DOC });

    expect(results.filter((r) => r.outcome === 'would-requeue')).toHaveLength(1);
    expect(results.filter((r) => r.outcome === 'already-queued')).toHaveLength(20);
    expect(queued(sb)).toHaveLength(0);
  });

  test('a PENDING row already on the document refuses the rebuild outright', async () => {
    const sb = world([
      editSkip(),
      { ...editSkip({ id: 'live-1' }), status: 'pending', last_error: null },
    ]);
    const r = await requeueOneRow(sb as never, editSkip() as never, { apply: true, resendingThisRow: false });

    expect(r.outcome).toBe('already-queued');
    expect(queued(sb)).toHaveLength(1);
  });

  test('a SENT edit in the document\'s history does NOT refuse it', async () => {
    const sb = world([
      editSkip(),
      { ...editSkip({ id: 'old-1' }), status: 'sent', last_error: null },
    ]);
    const r = await requeueOneRow(sb as never, editSkip() as never, { apply: true, resendingThisRow: false });

    expect(r.outcome).toBe('requeued');
    expect(queued(sb)).toHaveLength(1);
  });

  test('the collapse is per DOCUMENT — a second order is still re-queued', async () => {
    const OTHER = 'HC-SO-013395';
    const sb = fakeSb({
      app_config: [{ key: 'scm.autocount_writeback', value: '1' }],
      autocount_outbox: [
        editSkip({ id: 'a1' }),
        editSkip({ id: 'a2' }),
        editSkip({ id: 'b1', doc_no: OTHER }),
        editSkip({ id: 'b2', doc_no: OTHER }),
      ],
      staff: [{ id: 'staff-1', name: 'Nurul Hidayah' }],
      mfg_sales_orders: [soHeader(), { ...soHeader(), doc_no: OTHER, linked_ac_docno: 'SO-013395' }],
      mfg_sales_order_items: [
        ...soItems(),
        ...soItems().map((r, i) => ({ ...r, id: `other-${i}`, doc_no: OTHER })),
      ],
      supplier_material_bindings: [],
    });

    const results = await requeueSkipped(sb as never, { docType: 'SO', apply: true });

    expect(results.filter((r) => r.outcome === 'requeued').map((r) => r.docNo).sort())
      .toEqual([OTHER, SO_DOC].sort());
    expect(queued(sb)).toHaveLength(2);
  });
});

describe('the outcomes that mean a document is on its way', () => {
  test('every re-queue verdict is in the set the sweep dedupes on', () => {
    expect([...REQUEUE_PUTS_IT_ON_ITS_WAY].sort()).toEqual([
      'requeued', 'requeued-as-recorded', 'requeued-with-parent', 'would-requeue',
    ]);
  });
});
