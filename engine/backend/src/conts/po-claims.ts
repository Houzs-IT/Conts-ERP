// Conts only (not part of Houzs's code): staff claims on POs. A claim names the PO it paid for (migration 0424; chew,
// 2 Dec 2026), or, when one claim pays several, each of its lines names its own (migration 0491; chew, 16 Dec 2026:
// "我要可以勾选多张po proceed claim to me").
import { poProjectLabel, poProjectShares, projectsById, spreadOverProjects, type ProjectShare } from '../scm/lib/po-project';
import type { ReceiptStatus } from './petty-cash';
import { inChunks } from './petty-cash-store';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;

export type PoClaim = { receiptId: string; receiptNo: string; status: ReceiptStatus; sen: number };

/** A claim pays its PO until it is turned down for good or another takes its place. */
export const PAYS_NOTHING: ReadonlySet<ReceiptStatus> = new Set(['REJECTED', 'REPAID', 'WRITTEN_OFF', 'REPLACED']);

type Head = { id: string; receipt_no: string; status: ReceiptStatus };

/** The standing claims on each of these POs and what each paid there. Throws when a read does not answer. */
export async function claimsOnPos(sb: Db, companyId: number, poIds: readonly string[]): Promise<Map<string, PoClaim[]>> {
  const ids = [...new Set(poIds)];
  const [whole, lines] = await Promise.all([
    inChunks<Head & { purchase_order_id: string; amount_sen: number }>(ids, (part, f, t) => sb.from('staff_receipts')
      .select('id, receipt_no, status, purchase_order_id, amount_sen').eq('company_id', companyId).in('purchase_order_id', part).order('id').range(f, t)),
    inChunks<{ receipt_id: string; purchase_order_id: string; amount_sen: number }>(ids, (part, f, t) => sb.from('staff_receipt_lines')
      .select('id, receipt_id, purchase_order_id, amount_sen').in('purchase_order_id', part).order('id').range(f, t)),
  ]);
  const heads = new Map((await inChunks<Head>([...new Set(lines.map((l) => l.receipt_id))], (part, f, t) => sb.from('staff_receipts')
    .select('id, receipt_no, status').eq('company_id', companyId).in('id', part).order('id').range(f, t))).map((r) => [r.id, r]));

  const out = new Map<string, PoClaim[]>();
  const add = (poId: string, r: Head, sen: number) => {
    if (PAYS_NOTHING.has(r.status)) return;
    const on = out.get(poId) ?? [];
    const same = on.find((x) => x.receiptId === r.id);
    if (same) same.sen += sen;
    else on.push({ receiptId: r.id, receiptNo: r.receipt_no, status: r.status, sen });
    out.set(poId, on);
  };
  for (const r of whole) add(r.purchase_order_id, r, Number(r.amount_sen));
  for (const l of lines) { const r = heads.get(l.receipt_id); if (r) add(l.purchase_order_id, r, Number(l.amount_sen)); }
  return out;
}

export const claimedSen = (claims: readonly PoClaim[] | undefined): number => (claims ?? []).reduce((s, c) => s + c.sen, 0);

export type NamedPo = {
  id: string; poNumber: string; supplierId: string; supplierName: string; status: string; currency: string; totalSen: number;
  /** What it buys for each project. */
  shares: ProjectShare[];
};
/** The POs a claim or a payment request names, by number; one not in this company is left out. Throws when a read does not answer. */
export async function posNamed(sb: Db, companyId: number, poIds: readonly string[]): Promise<NamedPo[]> {
  const ids = [...new Set(poIds)];
  const pos = await inChunks<{ id: string; po_number: string; supplier_id: string; status: string; currency: string; total_sen: number }>(ids, (part, f, t) => sb.from('purchase_orders')
    .select('id, po_number, supplier_id, status, currency, total_sen').eq('company_id', companyId).in('id', part).order('id').range(f, t));
  const [suppliers, buys] = await Promise.all([
    inChunks<{ id: string; name: string }>([...new Set(pos.map((p) => p.supplier_id))], (part, f, t) => sb.from('suppliers').select('id, name').eq('company_id', companyId).in('id', part).order('id').range(f, t)),
    poProjectShares(sb, companyId, pos.map((p) => p.id)),
  ]);
  if (buys.error) throw new Error(buys.error);
  const names = new Map(suppliers.map((s) => [s.id, s.name]));
  return pos.map((p) => ({
    id: p.id, poNumber: p.po_number, supplierId: p.supplier_id, supplierName: names.get(p.supplier_id) ?? '', status: p.status, currency: p.currency,
    totalSen: Number(p.total_sen), shares: buys.shares.get(p.id) ?? [],
  })).sort((a, b) => a.poNumber.localeCompare(b.poNumber));
}

export const MAX_CLAIM_POS = 50;
type SentLine = Record<string, unknown>;
/** One claim for several POs: each line names its PO and what was paid there for one of the projects it buys for. */
export async function claimOnPos(sb: Db, companyId: number, sent: readonly SentLine[]): Promise<{ ok: true; pos: NamedPo[]; lines: SentLine[] } | { ok: false; message: string }> {
  const ids = [...new Set(sent.map((l) => String(l.purchaseOrderId ?? '')))];
  if (ids.includes('')) return { ok: false, message: 'Every line needs its purchase order.' };
  if (ids.length > MAX_CLAIM_POS) return { ok: false, message: `${MAX_CLAIM_POS} purchase orders at most on one claim.` };
  const pos = await posNamed(sb, companyId, ids);
  if (pos.length < ids.length) return { ok: false, message: 'A purchase order was not found.' };
  const lines: SentLine[] = [];
  for (const l of sent) {
    const po = pos.find((p) => p.id === String(l.purchaseOrderId))!;
    if (po.status === 'CANCELLED') return { ok: false, message: `${po.poNumber} is cancelled.` };
    const project = l.projectId == null ? null : Number(l.projectId);
    if (!po.shares.some((s) => s.projectId === project)) return { ok: false, message: `The projects on ${po.poNumber} have changed. Open the claim again.` };
    lines.push({ ...l, description: [po.poNumber, po.supplierName].filter(Boolean).join(' · ') });
  }
  return { ok: true, pos, lines };
}

/** A payment request pays its PO from the day it is asked until it is turned down. */
const REQUESTS_PAYING = ['RENO_REVIEW', 'SUBMITTED', 'PART_PAID', 'PAID'];
/** These POs as the claim form opens them: who each is from, what claims and payment requests already cover, and what is
 *  left for each of its projects (blank on a PO in another currency: what was paid in ringgit is on the receipt). */
export async function posToClaim(sb: Db, companyId: number, poIds: readonly string[]) {
  const pos = await posNamed(sb, companyId, poIds);
  const ids = pos.map((p) => p.id);
  const [claims, requests, named] = await Promise.all([
    claimsOnPos(sb, companyId, ids),
    inChunks<{ request_no: string; purchase_order_id: string; amount_sen: number }>(ids, (part, f, t) => sb.from('payment_requests')
      .select('id, request_no, purchase_order_id, amount_sen').eq('company_id', companyId).in('purchase_order_id', part).in('status', REQUESTS_PAYING).order('id').range(f, t)),
    projectsById(sb, pos.flatMap((p) => p.shares.map((s) => s.projectId))),
  ]);
  if (named.error) throw new Error(named.error);
  return pos.map(({ shares, currency, ...po }) => {
    const on = [...(claims.get(po.id) ?? []).map((c) => ({ no: c.receiptNo, sen: c.sen })),
      ...requests.filter((r) => r.purchase_order_id === po.id).map((r) => ({ no: r.request_no, sen: Number(r.amount_sen) }))];
    const leftSen = currency === 'MYR' ? Math.max(0, po.totalSen - on.reduce((n, x) => n + x.sen, 0)) : 0;
    const left = new Map(spreadOverProjects(leftSen, shares).map((s) => [s.projectId, s.sen]));
    return {
      ...po, coveredBy: on.map((x) => x.no),
      projects: shares.map(({ projectId }) => {
        const project = projectId == null ? undefined : named.projects.get(projectId);
        return { projectId, label: project ? poProjectLabel(project) : null, leftSen: left.get(projectId) ?? 0 };
      }),
    };
  });
}
