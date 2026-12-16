/* Pay is one press: no voucher asked for, the journal made behind it. A refused post leaves a draft and the payment
   stands; a voucher that cannot be made, or tied, leaves tied false and the route takes the payment back. */
import { beforeEach, describe, expect, it } from 'vitest';
import { poVoucherDeps, voucherBody, voucherForPoPayment, withVoucherKeys, type PoPaymentFacts } from './renovation-po-voucher';

const facts: PoPaymentFacts = { paidOn: '2026-11-07', amountSen: 30000, label: 'Mobilise', poNumber: 'TC-PO-1', projects: [{ projectId: 7, sen: 1 }], supplier: { id: 's1', name: 'Kim Hup', code: '400-K001', control_account: null } };
const roles = { BANK_DEFAULT: '310-0010', BANK_PAY_DEFAULT: '310-0020', AP: '400-0000', AP_OTHER: '405-0000' } as never;
const updates: unknown[] = [];
let tieError: { message: string } | null = null;
const c = { req: { param: () => '' }, get: (k: string) => {
  if (k === 'supabase') return { from: () => ({ update: (r: unknown) => { updates.push(r); return { eq: async () => ({ error: tieError }) }; } }) };
  if (k === 'houzsUser') return { permissions: ['x'] };
  return 1;
} };

describe('voucherForPoPayment', () => {
  beforeEach(() => {
    updates.length = 0;
    tieError = null;
    poVoucherDeps.roles = async () => roles;
    poVoucherDeps.create = async () => new Response(JSON.stringify({ id: 'pv1', pvNumber: 'PV-1' }), { status: 201 });
    poVoucherDeps.post = async () => new Response('{"ok":true}', { status: 200 });
  });
  it('pays the supplier control from the default paying bank', () => {
    expect(voucherBody(facts, roles)).toMatchObject({ creditAccountCode: '310-0020', supplierId: 's1', voucherDate: '2026-11-07', projectId: 7, lines: [{ debitAccountCode: '400-0000', amountSen: 30000 }] });
  });
  it('puts the payment on each project the PO buys for, adding up to the sen (chew, 16 Dec 2026)', () => {
    const body = voucherBody({ ...facts, amountSen: 10_000, projects: [{ projectId: 7, sen: 200 }, { projectId: null, sen: 100 }] }, roles);
    expect(body.projectId).toBeUndefined();
    expect(body.lines).toEqual([
      { debitAccountCode: '400-0000', description: 'TC-PO-1 Mobilise', amountSen: 6_667, projectId: 7 },
      { debitAccountCode: '400-0000', description: 'TC-PO-1 Mobilise', amountSen: 3_333, projectId: null },
    ]);
  });
  it('makes the voucher, ties it to the payment and posts it', async () => {
    expect(await voucherForPoPayment(c, 'p1', facts)).toEqual({ pvNumber: 'PV-1', posted: true, problem: null, tied: true });
    expect(updates).toEqual([{ payment_voucher_id: 'pv1' }]);
  });
  it('a refused post leaves the voucher a draft and says why', async () => {
    poVoucherDeps.post = async () => new Response('{"message":"No series letter"}', { status: 409 });
    expect(await voucherForPoPayment(c, 'p1', facts)).toEqual({ pvNumber: 'PV-1', posted: false, problem: 'No series letter', tied: true });
  });
  it('never throws; a voucher that could not be made is not tied, so the payment is taken back', async () => {
    poVoucherDeps.create = async () => { throw new Error('down'); };
    expect(await voucherForPoPayment(c, 'p1', facts)).toEqual({ pvNumber: null, posted: false, problem: 'down', tied: false });
  });
  it('a refused create is not tied', async () => {
    poVoucherDeps.create = async () => new Response('{"message":"Ledger not open"}', { status: 409 });
    expect(await voucherForPoPayment(c, 'p1', facts)).toMatchObject({ tied: false, problem: 'Ledger not open' });
  });
  it('a voucher made but not tied to the payment is not tied, and names the voucher to cancel', async () => {
    tieError = { message: 'connection reset' };
    const r = await voucherForPoPayment(c, 'p1', facts);
    expect(r).toMatchObject({ tied: false, posted: false, pvNumber: 'PV-1' });
    expect(r.problem).toContain('PV-1');
  });
  it('carries the voucher keys and its id for this voucher only', () => {
    const inner = withVoucherKeys(c, 'pv1');
    expect(inner.req.param('id')).toBe('pv1');
    expect(inner.get('houzsUser').permissions).toContain('scm.payment_voucher.approve');
  });
});
