/**
 * One Claim to me for several POs (chew, 16 Dec 2026: tick several POs and claim them together). The claim holds a line
 * for each PO and project with what was paid there, so its amount is what those lines add up to. The engine gives the
 * POs, what is left on each and which claims or requests already pay it (GET /claims/purchase-orders?ids=, engine
 * conts/po-claims.ts posToClaim), and checks the lines again when the claim is handed in. Pure: node --test imports it.
 */
import type { NewLine } from './claims';

export interface ClaimPo {
  id: string; poNumber: string; supplierName: string; status: string; totalSen: number;
  /** The claims and payment requests that already pay it, by number. */
  coveredBy: string[];
  /** What it buys for each project (null: no project), and what is left to pay there. */
  projects: { projectId: number | null; label: string | null; leftSen: number }[];
}

/** As the engine takes them (conts/po-claims.ts MAX_CLAIM_POS, claims-files.ts MAX_CLAIM_FILES). */
export const MAX_CLAIM_POS = 50;
export const MAX_CLAIM_FILES = 20;

const PO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The POs ticked on the purchase order list, from the address's ?po=<id>,<id>. */
export const posOfAddress = (po: string | null): string[] =>
  [...new Set((po ?? '').split(',').filter(id => PO_ID.test(id)))].slice(0, MAX_CLAIM_POS);

/** The amounts typed, by PO and project. One not typed yet is what is left there, blank when nothing is. */
export type TypedAmounts = Record<string, number | null>;
export const amountKey = (poId: string, projectId: number | null) => `${poId}:${projectId ?? ''}`;
export function paidOn(po: ClaimPo, project: ClaimPo['projects'][number], typed: TypedAmounts): number | null {
  const key = amountKey(po.id, project.projectId);
  return key in typed ? typed[key] : project.leftSen || null;
}

export const totalPaidSen = (pos: readonly ClaimPo[], typed: TypedAmounts): number =>
  pos.reduce((n, po) => n + po.projects.reduce((m, p) => m + (paidOn(po, p, typed) ?? 0), 0), 0);

/** The claim's lines: one for each PO and project something was paid on. Every PO needs an amount, or it is removed. */
export function linesOnPos(pos: readonly ClaimPo[], typed: TypedAmounts): { ok: true; lines: NewLine[] } | { ok: false; message: string } {
  const lines: NewLine[] = [];
  for (const po of pos) {
    if (po.status === 'CANCELLED') return { ok: false, message: `${po.poNumber} is cancelled. Remove it from this claim.` };
    const paid = po.projects.flatMap(p => { const amountSen = paidOn(po, p, typed) ?? 0; return amountSen > 0 ? [{ purchaseOrderId: po.id, projectId: p.projectId, amountSen }] : []; });
    if (!paid.length) return { ok: false, message: `Enter what you paid on ${po.poNumber}, or remove it.` };
    lines.push(...paid);
  }
  return { ok: true, lines };
}

export type PoNote = { text: string; isWarning: boolean };
/** What the form says under a PO: cancelled, already claimed or asked for (whole or part), or its total. */
export function poNote(po: ClaimPo, money: (sen: number) => string): PoNote {
  if (po.status === 'CANCELLED') return { text: 'This purchase order is cancelled. Remove it.', isWarning: true };
  const leftSen = po.projects.reduce((n, p) => n + p.leftSen, 0);
  const on = po.coveredBy.join(', ');
  if (on && leftSen === 0) return { text: `Already on ${on}, with nothing left to pay. Remove it, or enter what else you paid.`, isWarning: true };
  if (on) return { text: `Part of it is already on ${on}: ${money(leftSen)} of ${money(po.totalSen)} is left.`, isWarning: false };
  if (leftSen === 0 && po.totalSen > 0) return { text: 'Not in ringgit: enter what you paid in RM.', isWarning: false };
  return { text: `PO total ${money(po.totalSen)}`, isWarning: false };
}
