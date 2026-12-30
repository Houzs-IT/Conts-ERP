// Conts only (not part of Houzs's code): staff claims on production orders (migration 0585; finance, 30 Dec 2026: a Grab
// trip for outside workers is a production order of its own, and one claim pays several of them). Each line of the claim
// names the order it paid, as it does for a PO (po-claims.ts), but an order is claimed once: while a claim stands on it,
// no other can name it. One turned down or withdrawn sets it free.
import { poProjectLabel, projectsById, sharesOfLines, spreadOverProjects, type ProjectShare } from '../scm/lib/po-project';
import { readProductionLineProjects } from '../scm/lib/production-project';
import type { ReceiptStatus } from './petty-cash';
import { inChunks } from './petty-cash-store';
import { MAX_CLAIM_POS, PAYS_NOTHING } from './po-claims';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;

export type ProductionClaim = { receiptId: string; receiptNo: string };

/** The standing claims on each of these production orders. Throws when a read does not answer. */
export async function claimsOnProductionOrders(sb: Db, companyId: number, orderIds: readonly string[]): Promise<Map<string, ProductionClaim[]>> {
  const lines = await inChunks<{ receipt_id: string; production_order_id: string }>([...new Set(orderIds)], (part, f, t) => sb.from('staff_receipt_lines')
    .select('id, receipt_id, production_order_id').in('production_order_id', part).order('id').range(f, t));
  const heads = new Map((await inChunks<{ id: string; receipt_no: string; status: ReceiptStatus }>([...new Set(lines.map((l) => l.receipt_id))], (part, f, t) => sb.from('staff_receipts')
    .select('id, receipt_no, status').eq('company_id', companyId).in('id', part).order('id').range(f, t))).map((r) => [r.id, r]));
  const out = new Map<string, ProductionClaim[]>();
  for (const l of lines) {
    const r = heads.get(l.receipt_id);
    if (!r || PAYS_NOTHING.has(r.status)) continue;
    const on = out.get(l.production_order_id) ?? [];
    if (!on.some((x) => x.receiptId === r.id)) out.set(l.production_order_id, [...on, { receiptId: r.id, receiptNo: r.receipt_no }]);
  }
  return out;
}

type NamedOrder = {
  id: string; poNumber: string; status: string; currency: string; totalSen: number;
  /** What it makes, in a few words: its first item, and how many more. */
  work: string;
  shares: ProjectShare[];
};
async function ordersNamed(sb: Db, companyId: number, orderIds: readonly string[]): Promise<NamedOrder[]> {
  const orders = await inChunks<{ id: string; po_number: string; status: string; currency: string | null; total_sen: number; project_id: number | null }>([...new Set(orderIds)], (part, f, t) => sb.from('production_orders')
    .select('id, po_number, status, currency, total_sen, project_id').eq('company_id', companyId).in('id', part).order('id').range(f, t));
  const ids = orders.map((o) => o.id);
  const [items, projects] = await Promise.all([
    inChunks<{ id: string; production_order_id: string; line_no: number | null; item_code: string | null; material_name: string | null; line_total_sen: number | null }>(ids, (part, f, t) => sb.from('production_order_items')
      .select('id, production_order_id, line_no, item_code, material_name, line_total_sen').in('production_order_id', part).order('id').range(f, t)),
    readProductionLineProjects(sb, companyId, ids),
  ]);
  if (projects.error) throw new Error(projects.error);
  const projectOf = new Map(projects.lines.map((l) => [l.production_item_id, l.project_id]));
  return orders.map((o) => {
    const own = items.filter((i) => i.production_order_id === o.id).sort((a, b) => (a.line_no ?? 0) - (b.line_no ?? 0));
    const first = own.at(0);
    const name = first?.material_name?.trim() || first?.item_code?.trim() || '';
    const shares = sharesOfLines(own.map((i) => ({ project_id: projectOf.get(i.id) ?? null, line_total_sen: i.line_total_sen })));
    return {
      id: o.id, poNumber: o.po_number, status: o.status, currency: o.currency ?? 'MYR', totalSen: Number(o.total_sen),
      work: name && own.length > 1 ? `${name} and ${own.length - 1} more` : name,
      shares: shares.length ? shares : [{ projectId: o.project_id == null ? null : Number(o.project_id), sen: 1 }],
    };
  }).sort((a, b) => a.poNumber.localeCompare(b.poNumber));
}

const alreadyOn = (order: string, claims: readonly ProductionClaim[]) =>
  `${order} is already on ${claims.map((x) => x.receiptNo).join(', ')}. Remove it from this claim.`;

type SentLine = Record<string, unknown>;
/** One claim for several production orders: each line names its order and what was paid there for one of its projects. */
export async function claimOnProductionOrders(sb: Db, companyId: number, sent: readonly SentLine[]): Promise<{ ok: true; lines: SentLine[] } | { ok: false; message: string }> {
  const ids = [...new Set(sent.map((l) => String(l.productionOrderId ?? '')))];
  if (ids.includes('')) return { ok: false, message: 'Every line needs its production order.' };
  if (ids.length > MAX_CLAIM_POS) return { ok: false, message: `${MAX_CLAIM_POS} production orders at most on one claim.` };
  const [orders, claims] = await Promise.all([ordersNamed(sb, companyId, ids), claimsOnProductionOrders(sb, companyId, ids)]);
  if (orders.length < ids.length) return { ok: false, message: 'A production order was not found.' };
  const lines: SentLine[] = [];
  for (const l of sent) {
    const order = orders.find((o) => o.id === String(l.productionOrderId))!;
    if (order.status === 'CANCELLED') return { ok: false, message: `${order.poNumber} is cancelled.` };
    const on = claims.get(order.id);
    if (on) return { ok: false, message: alreadyOn(order.poNumber, on) };
    const project = l.projectId == null ? null : Number(l.projectId);
    if (!order.shares.some((s) => s.projectId === project)) return { ok: false, message: `The projects on ${order.poNumber} have changed. Open the claim again.` };
    lines.push({ ...l, description: [order.poNumber, order.work].filter(Boolean).join(' · ') });
  }
  return { ok: true, lines };
}

/** The claim just saved, when another one took one of its orders in the same moment: what to say, or null. */
export async function claimedMeanwhile(sb: Db, companyId: number, receiptId: string, orderIds: readonly string[]): Promise<string | null> {
  for (const claims of (await claimsOnProductionOrders(sb, companyId, orderIds)).values()) {
    const others = claims.filter((x) => x.receiptId !== receiptId);
    if (others.length) return `One of these production orders was just claimed on ${others.map((x) => x.receiptNo).join(', ')}. Open the claim again.`;
  }
  return null;
}

/** These production orders as the claim form opens them, in the shape it reads POs in (posToClaim): an order already on
 *  a claim has nothing left. */
export async function productionOrdersToClaim(sb: Db, companyId: number, orderIds: readonly string[]) {
  const orders = await ordersNamed(sb, companyId, orderIds);
  const [claims, named] = await Promise.all([
    claimsOnProductionOrders(sb, companyId, orders.map((o) => o.id)),
    projectsById(sb, orders.flatMap((o) => o.shares.map((s) => s.projectId))),
  ]);
  if (named.error) throw new Error(named.error);
  return orders.map(({ shares, currency, work, ...order }) => {
    const on = claims.get(order.id) ?? [];
    const left = new Map(spreadOverProjects(on.length || currency !== 'MYR' ? 0 : order.totalSen, shares).map((s) => [s.projectId, s.sen]));
    return {
      ...order, supplierName: work, coveredBy: on.map((x) => x.receiptNo),
      projects: shares.map(({ projectId }) => {
        const project = projectId == null ? undefined : named.projects.get(projectId);
        return { projectId, label: project ? poProjectLabel(project) : null, leftSen: left.get(projectId) ?? 0 };
      }),
    };
  });
}
