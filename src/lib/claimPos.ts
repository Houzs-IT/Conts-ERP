/**
 * One Claim to me for several POs (chew, 16 Dec 2026: tick several POs and claim them together). The claim holds a line
 * for each PO and project with what was paid there, so its amount is what those lines add up to. The engine gives the
 * POs, what is left on each and which claims or requests already pay it (GET /claims/purchase-orders?ids=, engine
 * conts/po-claims.ts posToClaim), and checks the lines again when the claim is handed in. Pure: node --test imports it.
 *
 * Production orders ticked on their own list are claimed the same way (finance, 30 Dec 2026: outside workers' Grab trips,
 * one order each), but each once: one already on a claim is removed first (engine conts/production-claims.ts).
 */
import type { NewLine } from './claims';

/** What the claim is for: purchase orders, or production orders. Never both on one claim. */
export type OrderKind = 'po' | 'pro';
export const ORDER_WORD: Record<OrderKind, { one: string; many: string }> = {
  po: { one: 'purchase order', many: 'purchase orders' }, pro: { one: 'production order', many: 'production orders' },
};

export interface ClaimPo {
  /** On a production order, supplierName is the work it is for. */
  id: string; poNumber: string; supplierName: string; status: string; totalSen: number;
  /** The claims and payment requests that already pay it, by number. */
  coveredBy: string[];
  /** What it buys for each project (null: no project), and what is left to pay there. */
  projects: { projectId: number | null; label: string | null; leftSen: number }[];
}

/** As the engine takes them (conts/po-claims.ts MAX_CLAIM_POS, claims-files.ts MAX_CLAIM_FILES). */
export const MAX_CLAIM_POS = 50;
export const MAX_CLAIM_FILES = 20;
export const MAX_REQUEST_FILES = 8;
export const MAX_READ_FILES = 8;

const PO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The orders ticked on their list, from the address's ?po=<id>,<id> (or ?pro= for production orders). */
export const posOfAddress = (po: string | null): string[] =>
  [...new Set((po ?? '').split(',').filter(id => PO_ID.test(id)))].slice(0, MAX_CLAIM_POS);

/** The amounts typed, by PO and project. One not typed yet is what is left there, blank when nothing is. */
export type TypedAmounts = Record<string, number | null>;
export const amountKey = (poId: string, projectId: number | null) => `${poId}:${projectId ?? ''}`;
export function paidOn(po: ClaimPo, project: ClaimPo['projects'][number], typed: TypedAmounts): number | null {
  const key = amountKey(po.id, project.projectId);
  return key in typed ? typed[key] : project.leftSen || null;
}

/** Whether nothing can be claimed on it: cancelled, or a production order already on a claim. */
export const isClosed = (po: ClaimPo, kind: OrderKind = 'po'): boolean => po.status === 'CANCELLED' || (kind === 'pro' && po.coveredBy.length > 0);

/** What the claim comes to. A closed order shows no amount, so it adds none. */
export const totalPaidSen = (pos: readonly ClaimPo[], typed: TypedAmounts, kind: OrderKind = 'po'): number =>
  pos.filter(po => !isClosed(po, kind)).reduce((n, po) => n + po.projects.reduce((m, p) => m + (paidOn(po, p, typed) ?? 0), 0), 0);

/** The claim's lines: one for each PO and project something was paid on. Every PO needs an amount, or it is removed. */
export function linesOnPos(pos: readonly ClaimPo[], typed: TypedAmounts, kind: OrderKind = 'po'): { ok: true; lines: NewLine[] } | { ok: false; message: string } {
  const lines: NewLine[] = [];
  for (const po of pos) {
    if (po.status === 'CANCELLED') return { ok: false, message: `${po.poNumber} is cancelled. Remove it from this claim.` };
    if (isClosed(po, kind)) return { ok: false, message: `${po.poNumber} is already on ${po.coveredBy.join(', ')}. Remove it from this claim.` };
    const paid = po.projects.flatMap(p => { const amountSen = paidOn(po, p, typed) ?? 0; return amountSen > 0 ? [{ ...(kind === 'pro' ? { productionOrderId: po.id } : { purchaseOrderId: po.id }), projectId: p.projectId, amountSen }] : []; });
    if (!paid.length) return { ok: false, message: `Enter what you paid on ${po.poNumber}, or remove it.` };
    lines.push(...paid);
  }
  return { ok: true, lines };
}

/** Where the cost goes when one PO is picked and the line names no project, unit or job: to the PO's projects, as the
 *  engine puts it (conts/claims-lines.ts linesOnPo), or to none, which is how two claims came to show as Company. */
export function poGoesTo(po: ClaimPo): string {
  if (po.projects.every(p => p.projectId == null)) return `${po.poNumber} has no project, so this counts as a department's own cost. If it was for a project, choose the project on the purchase order first.`;
  const names = po.projects.map(p => p.label ?? 'no project');
  return names.length === 1 ? `${po.poNumber} is for ${names[0]}: the cost goes to that project.` : `${po.poNumber} is for several projects, and the cost is split between them: ${names.join('; ')}.`;
}

export type PoNote = { text: string; isWarning: boolean };
/** What the form says under a PO: cancelled, already claimed or asked for (whole or part), or its total. */
export function poNote(po: ClaimPo, money: (sen: number) => string, kind: OrderKind = 'po'): PoNote {
  if (po.status === 'CANCELLED') return { text: `This ${ORDER_WORD[kind].one} is cancelled. Remove it.`, isWarning: true };
  if (isClosed(po, kind)) return { text: `Already claimed on ${po.coveredBy.join(', ')}. Remove it.`, isWarning: true };
  if (kind === 'pro') return po.totalSen > 0 ? { text: `Production order total ${money(po.totalSen)}`, isWarning: false } : { text: 'It has no amount yet: enter what was paid.', isWarning: false };
  const leftSen = po.projects.reduce((n, p) => n + p.leftSen, 0);
  const on = po.coveredBy.join(', ');
  if (on && leftSen === 0) return { text: `Already on ${on}, with nothing left to pay. Remove it, or enter what else you paid.`, isWarning: true };
  if (on) return { text: `Part of it is already on ${on}: ${money(leftSen)} of ${money(po.totalSen)} is left.`, isWarning: false };
  if (leftSen === 0 && po.totalSen > 0) return { text: 'Not in ringgit: enter what you paid in RM.', isWarning: false };
  return { text: `PO total ${money(po.totalSen)}`, isWarning: false };
}
