/* Cancelling a SALES ORDER, a PURCHASE ORDER or a DELIVERY ORDER needs a
 * reason and nothing else (owner 2026-09-09 for the PO, 2026-09-14 for the DO,
 * and now the SO) - each carries the reason on the cancel call itself. This
 * suite drives the request routes and the guard in front of the existing cancel
 * endpoints over the in-memory PostgREST fake, with the audit + notify +
 * downstream-lock collaborators stubbed: what is under test is the wiring - that
 * no request can be raised, and that every cancel is refused until somebody has
 * said why. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
/* `?raw`, not node:fs — backend/tsconfig.json types Workers only. */
import rawScmIndex from '../index.ts?raw';
import { Hono } from 'hono';
import type { SupabaseClient, User } from '@supabase/supabase-js';

import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const notify = vi.fn(async () => undefined);
vi.mock('../../services/cancelRequestNotify', () => ({ notifyCancelRequest: (...a: unknown[]) => notify(...(a as [])) }));
const soAudit = vi.fn(async (_sb: unknown, _args: unknown) => undefined);
vi.mock('../lib/so-audit', () => ({ recordSoAudit: (sb: unknown, args: unknown) => soAudit(sb, args) }));
const poAudit = vi.fn(async (_sb: unknown, _args: unknown) => ({ ok: true }));
vi.mock('../lib/entity-audit', () => ({ recordEntityAudit: (sb: unknown, args: unknown) => poAudit(sb, args) }));
let downstream: { error: string; message: string } | null = null;
vi.mock('../lib/downstream-lock', () => ({
  soHasDownstream: async () => downstream,
  poHasDownstream: async () => downstream,
  doHasDownstream: async () => downstream,
}));
vi.mock('../middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next() }));

const CO = 1;
let sb: ReturnType<typeof fakeSb>;
let tables: Record<string, Array<Record<string, unknown>>>;

const CALLER = { id: 'staff-uuid', email: 'x@houzs.test', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' } as unknown as User;

const {
  cancelApprovalGuard, soCancelRequests, poCancelRequests, cancelRequestsInbox,
  cancelApproverWriteBypass, CANCEL_REQUEST_OPEN_READ_PATH,
} = await import('./document-cancel-routes');

type Who = { id: number; name: string; perms: string[] };
const REQUESTER: Who = { id: 11, name: 'Sales Amy', perms: ['scm.access', 'scm.so.view_all'] };
const L1: Who = { id: 21, name: 'Ops Ben', perms: ['scm.access', 'scm.so.view_all', 'scm.so_cancel.approve_l1'] };
const L2: Who = { id: 31, name: 'MD Cara', perms: ['*'] };
const BOTH: Who = { id: 41, name: 'IT Dan', perms: ['*'] };
const NOBODY: Who = { id: 51, name: 'Eve', perms: ['scm.access', 'scm.so.view_all'] };

/** A handler standing in for the real cancel routes: it answers 200 when
 *  reached, so the test can tell "the guard let it through" from "refused". */
const reached = vi.fn();

function app(who: Who) {
  const a = new Hono<{ Bindings: Env; Variables: Variables }>();
  a.use('*', async (c, next) => {
    c.set('user', CALLER);
    c.set('companyId', CO);
    c.set('supabase', sb as unknown as SupabaseClient);
    c.set('houzsUser', { id: who.id, name: who.name, permissions_set: new Set(who.perms), permissions: who.perms });
    await next();
  });
  a.use('/mfg-sales-orders/:docNo/status', cancelApprovalGuard('SO'));
  a.use('/mfg-purchase-orders/:id/cancel', cancelApprovalGuard('PO'));
  a.use('/delivery-orders-mfg/:id/status', cancelApprovalGuard('DO'));
  a.route('/mfg-sales-orders', soCancelRequests);
  a.route('/mfg-purchase-orders', poCancelRequests);
  /* The stand-ins echo the flag the real area guard's writeBypass reads, so a
     test can see whether the guard admitted THIS write for an approver. */
  a.patch('/mfg-sales-orders/:docNo/status', async (c) => { reached((await c.req.json()).status); return c.json({ ok: true, admitted: c.get('cancelExecutionAdmitted') === true }); });
  a.patch('/mfg-purchase-orders/:id/cancel', (c) => { reached('po'); return c.json({ ok: true, admitted: c.get('cancelExecutionAdmitted') === true }); });
  /* Like the real DO status handler, this answers 200 for an already-cancelled
     delivery order too ("Already cancelled → echo back"). */
  a.patch('/delivery-orders-mfg/:id/status', async (c) => { reached(`do:${(await c.req.json()).status}`); return c.json({ ok: true }); });
  a.route('/cancel-requests', cancelRequestsInbox);
  return a;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- response bodies in a test are read loosely on purpose
type J = Record<string, any>;
const body = async (res: Response): Promise<J> => (await res.json()) as J;
const json = (body: unknown) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const ENV = {} as Env;
const post = (who: Who, path: string, body?: unknown) => app(who).request(path, { method: 'POST', ...(body === undefined ? {} : json(body)) }, ENV);
const patch = (who: Who, path: string, body?: unknown) => app(who).request(path, { method: 'PATCH', ...(body === undefined ? {} : json(body)) }, ENV);
const get = (who: Who, path: string) => app(who).request(path, undefined, ENV);

beforeEach(() => {
  tables = {
    mfg_sales_orders: [
      { doc_no: 'SO-1', status: 'CONFIRMED', company_id: CO, salesperson_id: 11, ref: 'MR TAN / SUNWAY', customer_so_no: null },
      { doc_no: 'SO-DRAFT', status: 'DRAFT', company_id: CO, salesperson_id: 11 },
      { doc_no: 'SO-DONE', status: 'CANCELLED', company_id: CO, salesperson_id: 11, ref: null, customer_so_no: 'CUST-PO-7' },
      { doc_no: 'SO-OTHER', status: 'CONFIRMED', company_id: 2, salesperson_id: 11 },
    ],
    purchase_orders: [
      { id: 'po-1', po_number: 'PO-1', status: 'SUBMITTED', company_id: CO },
      { id: 'po-draft', po_number: 'PO-D', status: 'DRAFT', company_id: CO },
    ],
    delivery_orders: [
      { id: 'do-1', do_number: 'DO-1', status: 'LOADED', company_id: CO },
      { id: 'do-draft', do_number: 'DO-D', status: 'DRAFT', company_id: CO },
      { id: 'do-gone', do_number: 'DO-G', status: 'CANCELLED', company_id: CO },
      { id: 'do-other', do_number: 'DO-O', status: 'LOADED', company_id: 2 },
    ],
    document_cancel_requests: [],
  };
  sb = fakeSb(tables);
  downstream = null;
  notify.mockClear(); soAudit.mockClear(); poAudit.mockClear(); reached.mockClear();
});

const rows = () => tables.document_cancel_requests;

const leftoverSoRequest = (over: Record<string, unknown> = {}) => ({
  id: 'req-1', company_id: CO, doc_type: 'SO', doc_key: 'SO-1', doc_number: 'SO-1', doc_status_at_request: 'CONFIRMED',
  status: 'REQUESTED', reason: 'Customer cancelled the order', requested_by: 11, requested_by_name: 'Sales Amy',
  requested_at: '2026-09-20T00:00:00.000Z', ...over,
});

describe('raising a request', () => {
  it('is refused on a sales order and a purchase order at every status, and writes nothing', async () => {
    for (const path of ['/mfg-sales-orders/SO-1', '/mfg-sales-orders/SO-DRAFT', '/mfg-purchase-orders/po-1']) {
      const res = await post(REQUESTER, `${path}/cancel-request`, { reason: 'Customer cancelled the order' });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: 'no_approval_needed' });
    }
    expect(rows()).toHaveLength(0);
    expect(soAudit).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('still asks for a reason first', async () => {
    const res = await post(REQUESTER, '/mfg-sales-orders/SO-1/cancel-request', { reason: 'no' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'reason_required' });
  });
});

describe('a request left open from when the sales order needed signatures', () => {
  beforeEach(() => { rows().push(leftoverSoRequest()); });

  it('can no longer be approved or rejected by anyone', async () => {
    expect(await body(await post(L1, '/mfg-sales-orders/SO-1/cancel-request/approve'))).toMatchObject({ error: 'not_pending' });
    expect((await post(BOTH, '/mfg-sales-orders/SO-1/cancel-request/approve')).status).toBe(409);
    expect(await body(await post(BOTH, '/mfg-sales-orders/SO-1/cancel-request/reject', { reason: 'Production already started' }))).toMatchObject({ error: 'reject_forbidden' });
    expect(rows()[0]).toMatchObject({ status: 'REQUESTED' });
  });

  it('may still be withdrawn by the requester; a stranger may not', async () => {
    expect(await body(await post(NOBODY, '/mfg-sales-orders/SO-1/cancel-request/withdraw'))).toMatchObject({ error: 'withdraw_forbidden' });
    const res = await post(REQUESTER, '/mfg-sales-orders/SO-1/cancel-request/withdraw');
    expect(res.status).toBe(200);
    expect((await body(res)).request).toMatchObject({ status: 'WITHDRAWN' });
  });

  it('the document answers its open request and history; the inbox lists open ones', async () => {
    const detail = await body(await get(NOBODY, '/mfg-sales-orders/SO-1/cancel-request'));
    expect(detail.open).toMatchObject({ status: 'REQUESTED' });
    expect(detail.history).toHaveLength(1);
    expect(detail.needsApproval).toBe(false);
    /* A cancelled PO lands in the same inbox as an EXECUTED row - that is
       where "why was this purchase order cancelled" is answered - but it is
       never OPEN, so the default scope does not carry it. */
    await patch(NOBODY, '/mfg-purchase-orders/po-1/cancel', { reason: 'Supplier cannot deliver' });
    const inbox = await body(await get(NOBODY, '/cancel-requests'));
    expect(inbox.requests.map((r: { doc_number: string }) => r.doc_number)).toEqual(['SO-1']);
    expect((await body(await get(NOBODY, '/cancel-requests?scope=all'))).requests.map((r: { doc_number: string }) => r.doc_number).sort()).toEqual(['PO-1', 'SO-1']);
    await post(REQUESTER, '/mfg-sales-orders/SO-1/cancel-request/withdraw');
    expect((await body(await get(NOBODY, '/cancel-requests'))).requests).toHaveLength(0);
    expect((await body(await get(NOBODY, '/cancel-requests?scope=all'))).requests).toHaveLength(2);
  });

  /* Owner 2026-09-24, on the SO Amendment queue: 「为什么 ref 不会出现?每个 SO 都
     会有的」 - the queue lists cancellation requests beside the amendments, so the
     inbox has to send the Sales Order's reference the way GET /so-amendments
     does. RAW, both columns: the frontend picks between them with one rule. */
  it('carries the Sales Order reference - raw, and only for SO rows', async () => {
    await patch(NOBODY, '/mfg-purchase-orders/po-1/cancel', { reason: 'Supplier cannot deliver' });
    const { requests } = await body(await get(NOBODY, '/cancel-requests?scope=all'));
    const byDoc = Object.fromEntries(requests.map((r: { doc_number: string }) => [r.doc_number, r]));
    expect(byDoc['SO-1']).toMatchObject({ doc_ref: 'MR TAN / SUNWAY', doc_customer_so_no: null });
    // A purchase order has no such field - null, never another document's ref.
    expect(byDoc['PO-1']).toMatchObject({ doc_ref: null, doc_customer_so_no: null });
  });

  /* Owner 2026-09-25: every search finds a record by its SO's reference - a
     Delivery Order's cancellation carries its ORDER's pair, via so_doc_no. */
  it("carries a Delivery Order's Sales Order reference", async () => {
    tables.delivery_orders[0].so_doc_no = 'SO-DONE';
    await patch(NOBODY, '/delivery-orders-mfg/do-1/status', { status: 'CANCELLED', reason: 'Customer postponed the delivery' });
    const { requests } = await body(await get(NOBODY, '/cancel-requests?scope=all'));
    const doRow = requests.find((r: { doc_type: string }) => r.doc_type === 'DO');
    expect(doRow).toMatchObject({ doc_ref: null, doc_customer_so_no: 'CUST-PO-7' });
  });
});

describe('the area-guard bypass for approvers', () => {
  const ctx = (method: string, path: string, perms: string[]) => ({
    req: { method, path },
    get: (k: 'user' | 'houzsUser' | 'cancelExecutionAdmitted') => (k === 'user' ? { permissions_set: new Set(perms) } : undefined),
  });
  it('admits nobody on any document, now that none has an approve key', () => {
    for (const docType of ['SO', 'PO', 'DO'] as const) {
      const bypass = cancelApproverWriteBypass(docType);
      for (const verb of ['approve', 'reject', 'withdraw']) {
        expect(bypass(ctx('POST', `/api/scm/mfg-sales-orders/SO-1/cancel-request/${verb}`, ['*', 'scm.so_cancel.approve_l2', 'scm.po_cancel.approve']))).toBe(false);
      }
    }
    expect(CANCEL_REQUEST_OPEN_READ_PATH).toBe('/cancel-request');
  });
});

describe('the guard in front of the cancel', () => {
  it('lets every non-cancel status transition through untouched', async () => {
    const res = await patch(NOBODY, '/mfg-sales-orders/SO-1/status', { status: 'IN_PRODUCTION' });
    expect(res.status).toBe(200);
    expect(reached).toHaveBeenCalledWith('IN_PRODUCTION');
  });

  /* THE SALES ORDER RULE. No approval, no request, no second person - and no
     silent cancel either: without a reason the SO is never reached. */
  it('a sales order cancels on its reason alone, and not without one', async () => {
    const bare = await patch(NOBODY, '/mfg-sales-orders/SO-1/status', { status: 'CANCELLED' });
    expect(bare.status).toBe(400);
    expect(await body(bare)).toMatchObject({ error: 'reason_required' });
    expect((await patch(NOBODY, '/mfg-sales-orders/SO-1/status', { status: 'CANCELLED', reason: 'no' })).status).toBe(400);
    expect(reached).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);

    const ok = await patch(NOBODY, '/mfg-sales-orders/SO-1/status', { status: 'CANCELLED', reason: '  Customer   cancelled the order  ' });
    expect(ok.status).toBe(200);
    expect(reached).toHaveBeenCalledWith('CANCELLED');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      doc_type: 'SO', doc_key: 'SO-1', doc_number: 'SO-1', status: 'EXECUTED',
      reason: 'Customer cancelled the order', requested_by: 51, requested_by_name: 'Eve',
      executed_by: 51, doc_status_at_request: 'CONFIRMED', company_id: CO,
    });
    expect(rows()[0]?.l1_by ?? null).toBeNull();
    expect(notify).not.toHaveBeenCalled();
    expect(soAudit).toHaveBeenCalledTimes(1);
  });

  it('closes a leftover open sales order request as EXECUTED instead of adding a second row', async () => {
    rows().push(leftoverSoRequest({ status: 'L1_APPROVED', l1_by: 21 }));
    const res = await patch(NOBODY, '/mfg-sales-orders/SO-1/status', { status: 'CANCELLED', reason: 'Customer cancelled the order' });
    expect(res.status).toBe(200);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ id: 'req-1', status: 'EXECUTED', executed_by: 51, requested_by: 11, reason: 'Customer cancelled the order' });
    expect(rows()[0]?.executed_at).toEqual(expect.any(String));
  });

  it('a sales order cancel the handler REFUSED leaves a leftover open request untouched', async () => {
    rows().push(leftoverSoRequest());
    const refusing = new Hono<{ Bindings: Env; Variables: Variables }>();
    refusing.use('*', async (c, next) => {
      c.set('user', CALLER); c.set('companyId', CO);
      c.set('supabase', sb as unknown as SupabaseClient);
      c.set('houzsUser', { id: NOBODY.id, name: NOBODY.name, permissions_set: new Set(NOBODY.perms), permissions: NOBODY.perms });
      await next();
    });
    refusing.use('/mfg-sales-orders/:docNo/status', cancelApprovalGuard('SO'));
    refusing.patch('/mfg-sales-orders/:docNo/status', (c) => c.json({ error: 'so_locked_downstream' }, 409));
    const res = await refusing.request('/mfg-sales-orders/SO-1/status', { method: 'PATCH', ...json({ status: 'CANCELLED', reason: 'Customer cancelled the order' }) }, ENV);
    expect(res.status).toBe(409);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ status: 'REQUESTED' });
  });

  /* patchMfgSalesOrderStatusHandler reads `String(body.status).trim().toUpperCase()`,
     so "CANCELLED " IS a cancel there. The guard must agree, or a spelling the
     handler accepts walks past the reason check. */
  it('reads the status the way the handler does - whitespace does not dodge the reason', async () => {
    for (const status of ['CANCELLED ', ' cancelled', '\tCancelled\n', ['CANCELLED']]) {
      const res = await patch(NOBODY, '/mfg-sales-orders/SO-1/status', { status });
      expect(res.status).toBe(400);
      expect(await body(res)).toMatchObject({ error: 'reason_required' });
    }
    expect(reached).not.toHaveBeenCalled();
  });

  it('a sales order that is ALREADY cancelled records no second cancellation', async () => {
    const res = await patch(NOBODY, '/mfg-sales-orders/SO-DONE/status', { status: 'CANCELLED', reason: 'Second tab, same click' });
    expect(res.status).toBe(200);
    expect(rows()).toHaveLength(0);
    expect(soAudit).not.toHaveBeenCalled();
  });

  /* THE 2026-09-09 RULE. No approval, no request, no second person — and no
     silent cancel either: without a reason the PO is never reached. */
  it('a purchase order cancels on its reason alone, and not without one', async () => {
    const bare = await patch(NOBODY, '/mfg-purchase-orders/po-1/cancel');
    expect(bare.status).toBe(400);
    expect(await body(bare)).toMatchObject({ error: 'reason_required' });
    expect(reached).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);

    /* Too short is the same refusal — 'no' is not a remark. */
    expect((await patch(NOBODY, '/mfg-purchase-orders/po-1/cancel', { reason: 'no' })).status).toBe(400);
    expect(reached).not.toHaveBeenCalled();

    const ok = await patch(NOBODY, '/mfg-purchase-orders/po-1/cancel', { reason: '  Supplier   cannot deliver  ' });
    expect(ok.status).toBe(200);
    expect(reached).toHaveBeenCalledWith('po');
    /* The ledger row is written by the guard, already EXECUTED: whitespace
       collapsed, the real caller on both the request and the execution. */
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      doc_type: 'PO', doc_key: 'po-1', doc_number: 'PO-1', status: 'EXECUTED',
      reason: 'Supplier cannot deliver', requested_by: 51, requested_by_name: 'Eve',
      executed_by: 51, doc_status_at_request: 'SUBMITTED', company_id: CO,
    });
    expect(rows()[0]?.l1_by ?? null).toBeNull();
    expect(rows()[0]?.l2_by ?? null).toBeNull();
    /* Nobody was asked to approve anything. */
    expect(notify).not.toHaveBeenCalled();
    /* The history row carries the reason and NOT the status change: the PO's
       own cancel handler writes that row itself. */
    expect(poAudit).toHaveBeenCalledTimes(1);
    const hist = poAudit.mock.calls[0]![1] as Record<string, unknown>;
    expect(hist).toMatchObject({ entityType: 'PURCHASE_ORDER', entityId: 'po-1', action: 'CANCEL', note: 'Cancellation: Supplier cannot deliver', statusSnapshot: 'SUBMITTED' });
    expect(hist.fieldChanges).toBeUndefined();
  });

  it('a DRAFT purchase order is asked why too — one rule, whatever the status', async () => {
    expect((await patch(NOBODY, '/mfg-purchase-orders/po-draft/cancel')).status).toBe(400);
    expect((await patch(NOBODY, '/mfg-purchase-orders/po-draft/cancel', { reason: 'Raised against the wrong supplier' })).status).toBe(200);
    expect(rows()[0]).toMatchObject({ doc_key: 'po-draft', status: 'EXECUTED', doc_status_at_request: 'DRAFT' });
  });

  /* The real PO cancel handler does not refuse an already-cancelled PO — it
     answers 200 and echoes the cancelled state (cancelPurchaseOrderHandler,
     `if (curStatus === 'CANCELLED') return c.json(...)`), which is what the
     stand-in answers too. Nothing was cancelled by that call. */
  it('a purchase order that is ALREADY cancelled records no second cancellation', async () => {
    tables.purchase_orders[0]!.status = 'CANCELLED';
    const res = await patch(NOBODY, '/mfg-purchase-orders/po-1/cancel', { reason: 'Second tab, same click' });
    expect(res.status).toBe(200);
    expect(rows()).toHaveLength(0);
    expect(poAudit).not.toHaveBeenCalled();
  });

  it('a cancel the handler REFUSED writes no ledger row claiming it happened', async () => {
    const a = app(NOBODY);
    /* Stand in for the real handler refusing (a GRN on the PO, a drop-ship DO,
       an already-received order): the guard must not record a cancellation. */
    const refusing = new Hono<{ Bindings: Env; Variables: Variables }>();
    refusing.use('*', async (c, next) => {
      c.set('user', CALLER); c.set('companyId', CO);
      c.set('supabase', sb as unknown as SupabaseClient);
      c.set('houzsUser', { id: NOBODY.id, name: NOBODY.name, permissions_set: new Set(NOBODY.perms), permissions: NOBODY.perms });
      await next();
    });
    refusing.use('/mfg-purchase-orders/:id/cancel', cancelApprovalGuard('PO'));
    refusing.patch('/mfg-purchase-orders/:id/cancel', (c) => c.json({ error: 'po_locked_downstream' }, 409));
    const res = await refusing.request('/mfg-purchase-orders/po-1/cancel', { method: 'PATCH', ...json({ reason: 'Supplier cannot deliver' }) }, ENV);
    expect(res.status).toBe(409);
    expect(rows()).toHaveLength(0);
    expect(a).toBeDefined();
  });

  it('cancelExecutionBypass admits only the flag, never an approver verb', async () => {
    const { cancelExecutionBypass } = await import('./document-cancel-routes');
    const so = cancelExecutionBypass('SO');
    const ctx = (method: string, path: string, perms: string[], admitted = false) => ({
      req: { method, path },
      get: (k: 'user' | 'houzsUser' | 'cancelExecutionAdmitted') =>
        k === 'cancelExecutionAdmitted' ? admitted : k === 'user' ? { permissions_set: new Set(perms) } : undefined,
    });
    expect(so(ctx('PATCH', '/api/scm/mfg-sales-orders/SO-1/status', [], true))).toBe(true);
    expect(so(ctx('PATCH', '/api/scm/mfg-sales-orders/SO-1/status', ['scm.so_cancel.approve_l2']))).toBe(false);
    expect(so(ctx('POST', '/api/scm/mfg-sales-orders/SO-1/cancel-request/approve', ['scm.so_cancel.approve_l2']))).toBe(false);
  });

  it('an unknown sales order is still asked why, and the handler then gives its own answer', async () => {
    expect((await patch(NOBODY, '/mfg-sales-orders/NOPE/status', { status: 'CANCELLED' })).status).toBe(400);
    const res = await patch(NOBODY, '/mfg-sales-orders/NOPE/status', { status: 'CANCELLED', reason: 'Customer cancelled the order' });
    expect(res.status).toBe(200);
    expect(reached).toHaveBeenCalledWith('CANCELLED');
    expect(rows()).toHaveLength(0);
  });
});

/* THE 2026-09-14 RULE — 「DO cancel need pop out window for reason」. The
 * Purchase Order's shape on the delivery order's STATUS route: every other
 * transition rides the same PATCH and must not be asked anything. */
describe('the guard in front of a delivery order cancel', () => {
  it('cancels on its reason alone, and not without one', async () => {
    const bare = await patch(NOBODY, '/delivery-orders-mfg/do-1/status', { status: 'CANCELLED' });
    expect(bare.status).toBe(400);
    expect(await body(bare)).toMatchObject({ error: 'reason_required' });
    expect((await patch(NOBODY, '/delivery-orders-mfg/do-1/status', { status: 'CANCELLED', reason: 'no' })).status).toBe(400);
    expect(reached).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);

    const ok = await patch(NOBODY, '/delivery-orders-mfg/do-1/status', { status: 'CANCELLED', reason: '  Customer   postponed the delivery ' });
    expect(ok.status).toBe(200);
    expect(reached).toHaveBeenCalledWith('do:CANCELLED');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      doc_type: 'DO', doc_key: 'do-1', doc_number: 'DO-1', status: 'EXECUTED',
      reason: 'Customer postponed the delivery', requested_by: 51, requested_by_name: 'Eve',
      executed_by: 51, doc_status_at_request: 'LOADED', company_id: CO,
    });
    expect(rows()[0]?.l1_by ?? null).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  /* The DO status handler writes NO history of its own, so the guard's row is
     the whole record of the cancel: who, why, and the status it left. */
  it('writes the delivery order\'s history row with the reason AND the status change', async () => {
    await patch(NOBODY, '/delivery-orders-mfg/do-1/status', { status: 'CANCELLED', reason: 'Customer postponed the delivery' });
    expect(poAudit).toHaveBeenCalledTimes(1);
    expect(poAudit.mock.calls[0]![1]).toMatchObject({
      entityType: 'DELIVERY_ORDER', entityId: 'do-1', entityDocNo: 'DO-1', action: 'CANCEL',
      actor: { id: 51, name: 'Eve' }, companyId: CO, statusSnapshot: 'CANCELLED',
      note: 'Cancellation: Customer postponed the delivery',
      fieldChanges: [{ field: 'status', from: 'LOADED', to: 'CANCELLED' }],
    });
    expect(soAudit).not.toHaveBeenCalled();
  });

  it('asks nothing of any other delivery-order transition', async () => {
    for (const status of ['LOADED', 'DISPATCHED', 'in_transit', 'DELIVERED']) {
      expect((await patch(NOBODY, '/delivery-orders-mfg/do-draft/status', { status })).status).toBe(200);
    }
    expect(reached).toHaveBeenCalledTimes(4);
    expect(rows()).toHaveLength(0);
    expect(poAudit).not.toHaveBeenCalled();
  });

  it('reads the status the way the DO handler does — case, whitespace or an array still asks why', async () => {
    for (const status of ['cancelled', ' CANCELLED\n', ['Cancelled']]) {
      const res = await patch(NOBODY, '/delivery-orders-mfg/do-1/status', { status });
      expect(res.status).toBe(400);
      expect(await body(res)).toMatchObject({ error: 'reason_required' });
    }
    expect(reached).not.toHaveBeenCalled();
  });

  it('a DRAFT delivery order is asked why too — one rule, whatever the status', async () => {
    expect((await patch(NOBODY, '/delivery-orders-mfg/do-draft/status', { status: 'CANCELLED' })).status).toBe(400);
    expect((await patch(NOBODY, '/delivery-orders-mfg/do-draft/status', { status: 'CANCELLED', reason: 'Raised for the wrong order' })).status).toBe(200);
    expect(rows()[0]).toMatchObject({ doc_key: 'do-draft', status: 'EXECUTED', doc_status_at_request: 'DRAFT' });
  });

  it('a delivery order that is ALREADY cancelled records nothing new', async () => {
    const res = await patch(NOBODY, '/delivery-orders-mfg/do-gone/status', { status: 'CANCELLED', reason: 'Clicked again from a stale list' });
    expect(res.status).toBe(200);
    expect(rows()).toHaveLength(0);
    expect(poAudit).not.toHaveBeenCalled();
  });

  it('another company\'s delivery order is never recorded', async () => {
    await patch(NOBODY, '/delivery-orders-mfg/do-other/status', { status: 'CANCELLED', reason: 'Wrong company entirely' });
    expect(rows()).toHaveLength(0);
    expect(poAudit).not.toHaveBeenCalled();
  });

  it('a cancel the DO handler REFUSED (an invoice or return on it) writes nothing', async () => {
    const refusing = new Hono<{ Bindings: Env; Variables: Variables }>();
    refusing.use('*', async (c, next) => {
      c.set('user', CALLER); c.set('companyId', CO);
      c.set('supabase', sb as unknown as SupabaseClient);
      c.set('houzsUser', { id: NOBODY.id, name: NOBODY.name, permissions_set: new Set(NOBODY.perms), permissions: NOBODY.perms });
      await next();
    });
    refusing.use('/delivery-orders-mfg/:id/status', cancelApprovalGuard('DO'));
    refusing.patch('/delivery-orders-mfg/:id/status', (c) => c.json({ error: 'do_locked_downstream' }, 409));
    const res = await refusing.request('/delivery-orders-mfg/do-1/status', { method: 'PATCH', ...json({ status: 'CANCELLED', reason: 'Customer postponed the delivery' }) }, ENV);
    expect(res.status).toBe(409);
    expect(rows()).toHaveLength(0);
    expect(poAudit).not.toHaveBeenCalled();
  });

  /* Every test above mounts the guard itself. The rule only exists in
     production if scm/index.ts mounts it too — after the DO area guard, and
     before the router it guards (Hono runs handlers in registration order, so
     a guard registered after the router would never see the request). */
  it('is mounted on the real DO status route, between the area guard and the router', () => {
    const src = rawScmIndex;
    const area = src.search(/scm\.use\(\s*"\/delivery-orders-mfg\/\*",\s*scmAreaGuard\(/);
    const guard = src.indexOf('scm.use("/delivery-orders-mfg/:id/status", cancelApprovalGuard("DO"));');
    const router = src.indexOf('scm.route("/delivery-orders-mfg", deliveryOrdersMfg);');
    expect(area).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(area);
    expect(router).toBeGreaterThan(guard);
  });

  it('identifies the caller from `user` at its mount point, where houzsUser does not exist yet', async () => {
    const a = new Hono<{ Bindings: Env; Variables: Variables }>();
    a.use('*', async (c, next) => {
      c.set('user', { id: L2.id, name: L2.name, email: 'x@houzs.test', permissions: L2.perms, permissions_set: new Set(L2.perms) } as unknown as User);
      c.set('companyId', CO);
      c.set('supabase', sb as unknown as SupabaseClient);
      await next();
    });
    a.use('/delivery-orders-mfg/:id/status', cancelApprovalGuard('DO'));
    a.patch('/delivery-orders-mfg/:id/status', (c) => c.json({ ok: true }));
    const res = await a.request('/delivery-orders-mfg/do-1/status', { method: 'PATCH', ...json({ status: 'CANCELLED', reason: 'Customer postponed the delivery' }) }, ENV);
    expect(res.status).toBe(200);
    expect(rows()[0]).toMatchObject({ doc_type: 'DO', requested_by: 31, executed_by: 31 });
  });
});

/* THE MOUNT-ORDER TRAP — the guard runs BEFORE the sub-router's supabaseAuth.
 *
 * Owner, 2026-09-10, after purchasing tried to cancel a purchase order:
 * "Could not identify who is cancelling this document." Not her session (she
 * had written successfully hours earlier) and not her permissions (that 403
 * fires before any permission is read).
 *
 * `cancelApprovalGuard` is mounted at the SCM level — `scm.use("/mfg-purchase-
 * orders/:id/cancel", …)` in scm/index.ts, ahead of `scm.route(…)`. `houzsUser`
 * is set by each SUB-ROUTER's own `supabaseAuth`, so at this mount point it does
 * not exist yet and the REAL Houzs user is still sitting in `user` — which is
 * exactly what write-freeze.ts's `callerBypasses` comment records, from the same
 * bug on 2026-08-11.
 *
 * EVERY TEST ABOVE SETS BOTH, so the suite never saw production's shape. This
 * one sets only what the request actually carries at that point.
 *
 * The identity rule the module header states is NOT relaxed: after the bridge
 * `user` is the pinned scm.staff uuid and must never be used as an actor id
 * (it would name one actor on every row). Accepting `user` is gated on it still
 * being the Houzs shape — a numeric public.users.id — which is only true BEFORE
 * the bridge runs. The last test pins that. */
describe('the guard runs before supabaseAuth: identify the caller from `user` too', () => {
  /** Production's shape at the guard's mount point: the Houzs session user is in
   *  `user` (numeric public.users.id) and `houzsUser` does not exist yet. */
  function appPreBridge(who: Who) {
    const a = new Hono<{ Bindings: Env; Variables: Variables }>();
    a.use('*', async (c, next) => {
      c.set('user', { id: who.id, name: who.name, email: 'x@houzs.test',
        permissions: who.perms, permissions_set: new Set(who.perms) } as unknown as User);
      c.set('companyId', CO);
      c.set('supabase', sb as unknown as SupabaseClient);
      await next();
    });
    a.use('/mfg-purchase-orders/:id/cancel', cancelApprovalGuard('PO'));
    a.patch('/mfg-purchase-orders/:id/cancel', (c) => { reached('po'); return c.json({ ok: true }); });
    return a;
  }

  it('a purchase order cancel is NOT refused as caller_unknown', async () => {
    const res = await appPreBridge(L2).request('/mfg-purchase-orders/po-1/cancel',
      { method: 'PATCH', ...json({ reason: 'customer cancelled the order' }) }, ENV);
    const b = await body(res);
    expect(b.error).not.toBe('caller_unknown');
    expect(res.status).not.toBe(403);
  });

  it('the pinned scm.staff identity is still refused — it names nobody', async () => {
    /* AFTER the bridge `user.id` is the system staff uuid. Reading it as the
       actor is the bug the module header forbids (one actor on every row), so a
       context carrying ONLY that must still be caller_unknown. */
    const a = new Hono<{ Bindings: Env; Variables: Variables }>();
    a.use('*', async (c, next) => {
      c.set('user', CALLER);                    // id: 'staff-uuid'
      c.set('companyId', CO);
      c.set('supabase', sb as unknown as SupabaseClient);
      await next();
    });
    a.use('/mfg-purchase-orders/:id/cancel', cancelApprovalGuard('PO'));
    a.patch('/mfg-purchase-orders/:id/cancel', (c) => c.json({ ok: true }));
    const res = await a.request('/mfg-purchase-orders/po-1/cancel',
      { method: 'PATCH', ...json({ reason: 'customer cancelled the order' }) }, ENV);
    expect(res.status).toBe(403);
    expect((await body(res)).error).toBe('caller_unknown');
  });
});
