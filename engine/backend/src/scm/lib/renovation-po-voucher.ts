/* Pay on a PO schedule is one press (owner, 7 Nov 2026): it records, and the voucher and journal are made behind it. Nobody
   attaches anything. The voucher pays the supplier's own control from the default bank and goes through every door a voucher
   does, the same "Post now" finance uses, carrying the three keys for this one purpose only. A voucher that is made but not
   posted (the ledger not open, the bank's voucher letter not set) stays a draft for finance and the payment stands. A
   voucher that cannot be made at all, or not tied to the payment, leaves `tied` false: the route takes the payment back
   (owner, 22 Nov 2026: no paid without a voucher). */

import type { Context } from 'hono';
import { apControlOf, resolveRoles, type RoleCodes } from '../../acc/rules';
import { activeCompanyId } from './companyScope';
import { spreadOverProjects, type ProjectShare } from './po-project';

/* eslint-disable @typescript-eslint/no-explicit-any -- the same loosely typed client as payment-vouchers.ts */

export interface PoPaymentFacts {
  paidOn: string; amountSen: number; label: string; poNumber: string;
  /** What the PO buys for each project: the payment is put on each in proportion. */
  projects: ProjectShare[];
  supplier: { id: string; name: string; code: string | null; control_account: string | null };
}

const KEYS = ['scm.payment_voucher.write', 'scm.payment_voucher.check', 'scm.payment_voucher.approve', 'scm.payment_voucher.post'];

/** What the voucher says: Dr the supplier's control, Cr the default paying bank (BANK_PAY_DEFAULT). One project is the
    voucher's own; a PO that buys for several has a line for each. */
export function voucherBody(p: PoPaymentFacts, roles: RoleCodes): Record<string, unknown> {
  const description = `${p.poNumber} ${p.label}`;
  const line = { debitAccountCode: apControlOf(roles, p.supplier), description };
  const parts = spreadOverProjects(p.amountSen, p.projects);
  return {
    payeeName: p.supplier.name, supplierId: p.supplier.id, purpose: 'SUPPLIER_PAYMENT', creditAccountCode: roles.BANK_PAY_DEFAULT, voucherDate: p.paidOn, notes: description,
    ...(parts.length === 1
      ? { projectId: parts[0].projectId, lines: [{ ...line, amountSen: p.amountSen }] }
      : { lines: parts.map((part) => ({ ...line, amountSen: part.sen, projectId: part.projectId })) }),
  };
}

/** The request as one for this voucher's steps, from someone holding the voucher keys. With no `keys`: whoever asks. */
export function withVoucherKeys(c: any, pvId: string, keys: readonly string[] = KEYS): any {
  const hu = c.get('houzsUser');
  const req = new Proxy(c.req, { get(t, k) {
    if (k === 'param') return (n: string) => (n === 'id' ? pvId : t.param(n));
    if (k === 'json') return async () => ({});
    const v = (t as any)[k];
    return typeof v === 'function' ? v.bind(t) : v;
  } });
  return new Proxy(c, { get(t, k) {
    if (k === 'req') return req;
    if (k === 'get') return (key: string) => (key === 'houzsUser' ? { ...hu, permissions: [...(hu?.permissions ?? []), ...keys], permissions_set: [...(hu?.permissions_set ?? hu?.permissions ?? []), ...keys] } : t.get(key));
    const v = (t as any)[k];
    return typeof v === 'function' ? v.bind(t) : v;
  } });
}

/** Replaceable in tests. */
export const poVoucherDeps = {
  create: async (c: any, body: Record<string, unknown>): Promise<Response> => {
    const { createPaymentVoucherCore } = await import('../routes/payment-vouchers');
    return createPaymentVoucherCore(c, body) as Promise<Response>;
  },
  post: async (c: any): Promise<Response> => {
    const { postNowHandler } = await import('../../conts/pv-post-now');
    return postNowHandler(c as Context<any>);
  },
  roles: resolveRoles,
};

export interface PoVoucherAnswer { pvNumber: string | null; posted: boolean; problem: string | null; tied: boolean }

const words = (j: Record<string, unknown>, fallback: string): string => String(j.message ?? j.reason ?? j.error ?? fallback);

export async function voucherForPoPayment(c: any, paymentId: string, p: PoPaymentFacts): Promise<PoVoucherAnswer> {
  const sb = c.get('supabase');
  try {
    const roles = await poVoucherDeps.roles(sb, activeCompanyId(c) ?? null);
    const made = await poVoucherDeps.create(c, voucherBody(p, roles));
    const pv = (await made.json()) as Record<string, unknown>;
    if (made.status !== 201) return { pvNumber: null, posted: false, problem: words(pv, 'The voucher could not be made.'), tied: false };
    const pvId = String(pv.id);
    const { error: tieErr } = await sb.from('reno_po_instalment_payments').update({ payment_voucher_id: pvId }).eq('id', paymentId);
    if (tieErr) return { pvNumber: String(pv.pvNumber), posted: false, problem: `${String(pv.pvNumber)} was made but could not be tied to the payment (${tieErr.message}); cancel it before paying again.`, tied: false };
    const posted = await poVoucherDeps.post(withVoucherKeys(c, pvId));
    const out = (await posted.clone().json().catch(() => ({}))) as Record<string, unknown>;
    if (!posted.ok) return { pvNumber: String(pv.pvNumber), posted: false, problem: words(out, 'The voucher was made but not posted.'), tied: true };
    return { pvNumber: String(pv.pvNumber), posted: true, problem: null, tied: true };
  } catch (e) {
    console.error('[po-schedule] voucher failed', e);
    return { pvNumber: null, posted: false, problem: e instanceof Error ? e.message : 'The voucher could not be made.', tied: false };
  }
}
