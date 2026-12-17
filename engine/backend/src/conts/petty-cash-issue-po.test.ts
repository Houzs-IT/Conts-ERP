/* Issuing a purchase order from a petty cash receipt (finance, 11 Dec 2026): a setting per float that only Full turns on,
 * and the receipt naming the PO finance issued from it. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import { linkReceiptPoHandler, listFloatsHandler, updateFloatHandler, EDIT_KEY, FULL_KEY } from './petty-cash-routes';

const CO = 1;
const receipt = (over: Record<string, unknown>) => ({
  company_id: CO, receipt_no: 'CLM-2612-001', submitter_user_id: 'u-alex', float_id: 'F1', spend_date: '2026-12-03', amount_sen: 4500,
  vendor_name: 'HARDWARE SHOP', note: null, status: 'CHECKED', reject_reason: null, checked_at: null, checked_by: null, topup_pv_id: null,
  payback_pv_id: null, replaces_id: null, source: 'field_app', created_at: '2026-12-03T00:00:00Z', supplier_id: null, purchase_order_id: null, ...over,
});
const world = (canIssuePo: boolean) => publicTablesOnly(fakeSb({
  petty_cash_floats: [
    { id: 'F1', company_id: CO, department_id: 'reno', keeper_user_id: 'u-alex', float_sen: 100000, warn_pct: 20, active: true, topup_requested_at: null, account_code: '315-0100', opening_sen: 0, opening_on: null, can_issue_po: canIssuePo },
  ],
  petty_cash_events: [], payment_requests: [], accounts: [],
  staff_receipts: [receipt({ id: 'R1' }), receipt({ id: 'R2', receipt_no: 'CLM-2612-002', status: 'REJECTED' }), receipt({ id: 'R3', receipt_no: 'CLM-2612-003', purchase_order_id: 'PO-OLD' }), receipt({ id: 'R4', receipt_no: 'CLM-2612-004' })],
  staff_receipt_lines: [{ id: 'L4', receipt_id: 'R4', purchase_order_id: 'PO-1', sort: 0 }, { id: 'L5', receipt_id: 'R4', purchase_order_id: 'PO-2', sort: 1 }],
  purchase_orders: [{ id: 'PO-1', company_id: CO, po_number: 'TC-PO-2612-001', supplier_id: 'S-1' }, { id: 'PO-X', company_id: 2, po_number: 'OTHER-001', supplier_id: null }],
  conts_staff: [{ id: 'u-alex', full_name: 'Alex' }], conts_departments: [{ id: 'reno', name: 'Renovation', kind: 'team', side: 'supply' }],
}), ['conts_staff', 'conts_departments']);

const app = (sb: ReturnType<typeof world>, perms: string[]) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Finance', permissions_set: new Set(perms) }); await next(); });
  a.get('/floats', listFloatsHandler);
  a.patch('/floats/:id', updateFloatHandler);
  a.put('/receipts/:id/purchase-order', linkReceiptPoHandler);
  return a;
};
const send = (a: ReturnType<typeof app>, method: string, path: string, body: unknown) =>
  a.request(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const receiptOf = async (sb: ReturnType<typeof world>, id: string) =>
  ((await sb.from('staff_receipts').select('*').eq('id', id).maybeSingle()) as { data: Record<string, unknown> }).data;

describe('the float setting', () => {
  test('Full turns it on; the floats list says so', async () => {
    const sb = world(false);
    expect((await send(app(sb, [EDIT_KEY]), 'PATCH', '/floats/F1', { canIssuePo: true })).status).toBe(403);
    expect((await send(app(sb, [FULL_KEY]), 'PATCH', '/floats/F1', { canIssuePo: true })).status).toBe(200);
    const body = await (await app(sb, [EDIT_KEY]).request('/floats')).json() as { floats: Array<{ canIssuePo: boolean }> };
    expect(body.floats[0]!.canIssuePo).toBe(true);
  });
});

describe('a receipt naming the PO issued from it', () => {
  test('finance links it, and the receipt takes the PO supplier when it named none', async () => {
    const sb = world(true);
    expect((await send(app(sb, [EDIT_KEY]), 'PUT', '/receipts/R1/purchase-order', { purchaseOrderId: 'PO-1' })).status).toBe(200);
    expect(await receiptOf(sb, 'R1')).toMatchObject({ purchase_order_id: 'PO-1', supplier_id: 'S-1' });
  });
  test('refused on a float without the setting, a rejected receipt, one naming another PO, or a PO of another company', async () => {
    expect((await send(app(world(false), [EDIT_KEY]), 'PUT', '/receipts/R1/purchase-order', { purchaseOrderId: 'PO-1' })).status).toBe(409);
    const sb = world(true);
    expect((await send(app(sb, [EDIT_KEY]), 'PUT', '/receipts/R2/purchase-order', { purchaseOrderId: 'PO-1' })).status).toBe(409);
    expect((await send(app(sb, [EDIT_KEY]), 'PUT', '/receipts/R3/purchase-order', { purchaseOrderId: 'PO-1' })).status).toBe(409);
    expect((await send(app(sb, [EDIT_KEY]), 'PUT', '/receipts/R4/purchase-order', { purchaseOrderId: 'PO-1' })).status).toBe(409);
    expect((await send(app(sb, [EDIT_KEY]), 'PUT', '/receipts/R1/purchase-order', { purchaseOrderId: 'PO-X' })).status).toBe(404);
    expect((await send(app(sb, []), 'PUT', '/receipts/R1/purchase-order', { purchaseOrderId: 'PO-1' })).status).toBe(403);
  });
});
