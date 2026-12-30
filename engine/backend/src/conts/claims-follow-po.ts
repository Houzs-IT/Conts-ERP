// Conts only (not part of Houzs's code): a claim nobody pays yet goes with its purchase order when the PO, or a line of
// it, moves to another project, as the PO's goods receipts do (scm/lib/po-project.ts). Chew, 16 Dec 2026: seven claims
// were handed in before their POs named a project; paid as they stood, they would have counted as the company's own cost.
//   Which claims  handed in, or checked with no voucher (its voucher was cancelled). One on a voucher is paid as the
//                 voucher says, and one checked on a float is in the ledger already.
//   Which lines   those that paid for the lines of the PO that moved. One for a unit, for a maintenance job, or for a
//                 project the PO was not for stays where a person put it.
//   How much      spread over the projects those lines of the PO are for now, as when a claim is handed in. What the
//                 claim comes to never changes.
import type { Context } from 'hono';
import type { Env, Variables } from '../scm/env';
import { runScmPgCommand } from '../scm/lib/pg-supabase-transaction';
import { readPoLineProjects, sharesOfLines, spreadOverProjects, type PoLineProject } from '../scm/lib/po-project';
import { defaultLineSubs } from './claims-lines';
import { lineDepartment, type ReceiptStatus } from './petty-cash';
import { linesOf, type ReceiptLineRow, type ReceiptRow } from './petty-cash-store';
import { claimsOnPos } from './po-claims';
import { checkProjectsFit, loadSubDepartments } from './sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;
type Failure = { message: string; code?: string | null };
/** A line of the PO, or the PO itself while it has none: the project it is for, and its weight. */
type PoPart = Pick<PoLineProject, 'po_item_id' | 'project_id' | 'line_total_sen'>;
type ClaimLine = Omit<ReceiptLineRow, 'id'>;
type HeldClaim = Pick<ReceiptRow, 'id' | 'receipt_no' | 'status' | 'float_id' | 'submitter_user_id' | 'purchase_order_id'>;

/** A save that moves a PO or its lines to another project, through the client it is given. */
export type PoSave = (db: Db) => PromiseLike<{ error: Failure | null }>;

const UNPAID: readonly ReceiptStatus[] = ['HANDED_IN', 'CHECKED'];
/** Two lines alike in all of these are one line, for both amounts. */
const SAME: ReadonlyArray<keyof ClaimLine> = ['purchase_order_id', 'production_order_id', 'project_id', 'department', 'sub_department_id', 'unit_id', 'maintenance_issue_id', 'account_code', 'description'];

async function must<T>(query: PromiseLike<{ data: T; error: Failure | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

async function partsOf(db: Db, companyId: number, poId: string): Promise<PoPart[]> {
  const { lines, error } = await readPoLineProjects(db, companyId, [poId]);
  if (error) throw new Error(error);
  if (lines.length > 0) return lines;
  const po = await must<{ project_id: number | null } | null>(db.from('purchase_orders').select('id, project_id').eq('company_id', companyId).eq('id', poId).maybeSingle());
  return [{ po_item_id: poId, project_id: po?.project_id ?? null, line_total_sen: null }];
}

/** Holds a claim until the PO is saved; null when something pays it by now, such as a voucher made a moment ago. */
const hold = (db: Db, claimId: string): Promise<HeldClaim | null> => must(
  db.from('staff_receipts').update({ updated_at: new Date().toISOString() }).eq('id', claimId).in('status', UNPAID).is('payback_pv_id', null)
    .or('status.eq.HANDED_IN,float_id.is.null').select('id, receipt_no, status, float_id, submitter_user_id, purchase_order_id').maybeSingle());

/** Moves one claim to what the PO is for now (`was`: what it was for before). False when nothing on it moved. */
async function moveClaim(db: Db, companyId: number, claim: HeldClaim, poId: string, was: readonly PoPart[], now: readonly PoPart[]): Promise<boolean> {
  const moved: ClaimLine[] = [];
  const lines = ((await linesOf(db, [claim.id])).get(claim.id) ?? []).flatMap(({ id: _id, ...line }): ClaimLine[] => {
    if ((line.purchase_order_id ?? claim.purchase_order_id) !== poId || line.unit_id || line.maintenance_issue_id) return [line];
    const from = line.project_id ?? null;
    const paidFor = new Set(was.filter((part) => part.project_id === from).map((part) => part.po_item_id));
    /* For no project, when every line of the PO had one already: the PO was given it before claims followed. Finance has
       not been at this claim, so nobody chose that: it paid for all of the PO. */
    const all = paidFor.size === 0 && from === null && claim.status === 'HANDED_IN';
    if (paidFor.size === 0 && !all) return [line];
    const pieces = spreadOverProjects(Number(line.amount_sen), sharesOfLines(now.filter((part) => all || paidFor.has(part.po_item_id))))
      .map((share) => ({ ...line, project_id: share.projectId, amount_sen: share.sen }));
    moved.push(...pieces.filter((piece) => piece.project_id !== from));
    return pieces;
  });
  if (moved.length === 0) return false;

  /* A department that fits the new project stays; any other line starts again where it would on a new claim. */
  const staff = await must<{ department_id: string | null; department_side: string | null } | null>(
    db.schema('public').from('conts_staff').select('department_id, department_side').eq('id', claim.submitter_user_id).maybeSingle());
  const subs = await loadSubDepartments(db, companyId);
  if (!subs.ok) throw new Error(subs.error);
  for (const l of moved) {
    const misfit = l.project_id == null || l.sub_department_id == null
      || await checkProjectsFit(db, companyId, subs.list, [{ subDepartmentId: l.sub_department_id, department: l.department, projectId: l.project_id }]);
    if (misfit) Object.assign(l, { department: lineDepartment(staff?.department_side), sub_department_id: null });
  }
  await defaultLineSubs(db, companyId, moved, { staffDepartmentId: staff?.department_id ?? null, floatId: claim.float_id });

  /* Chosen one PO line after another, a project is still one line of the claim. Lines that did not move stay apart. */
  const together: ClaimLine[] = [];
  for (const l of lines) {
    const alike = together.find((t) => (moved.includes(t) || moved.includes(l)) && SAME.every((field) => (t[field] ?? null) === (l[field] ?? null)));
    if (alike) alike.amount_sen = Number(alike.amount_sen) + Number(l.amount_sen);
    else together.push(l);
  }
  await must(db.from('staff_receipt_lines').delete().eq('receipt_id', claim.id));
  await must(db.from('staff_receipt_lines').insert(together.map((l, sort) => ({ ...l, sort }))));
  return true;
}

/** Saves a change to the project of a PO or of its lines, and with it the claims on it that nobody pays yet: all of it,
 *  or nothing. `claims` are the numbers of those that moved. */
export async function savePoWithClaims(c: Context<{ Bindings: Env; Variables: Variables }>, companyId: number, poId: string, save: PoSave): Promise<{ error: Failure | null; claims: string[] }> {
  const sb = c.get('supabase');
  const unpaid = ((await claimsOnPos(sb, companyId, [poId])).get(poId) ?? []).filter((claim) => UNPAID.includes(claim.status))
    .sort((a, b) => a.receiptNo.localeCompare(b.receiptNo));
  if (unpaid.length === 0) return { error: (await save(sb)).error, claims: [] };

  const claims: string[] = [];
  let failure: Failure = { message: 'Nothing was saved. Please try again.' };
  const done = await runScmPgCommand(c, async (tx) => {
    try {
      /* Held first, and always in the same order: when two people change this PO at once, the second starts from what the
         first saved. */
      const held: HeldClaim[] = [];
      for (const { receiptId } of unpaid) {
        const claim = await hold(tx, receiptId);
        if (claim) held.push(claim);
      }
      const was = await partsOf(tx, companyId, poId);
      const saved = await save(tx);
      if (saved.error) throw saved.error;
      const now = await partsOf(tx, companyId, poId);
      for (const claim of held) if (await moveClaim(tx, companyId, claim, poId, was, now)) claims.push(claim.receipt_no);
      return c.json({ ok: true });
    } catch (e) {
      failure = e as Failure;
      return c.json({ error: 'save_failed' }, 500);
    }
  });
  return done.ok ? { error: null, claims } : { error: failure, claims: [] };
}

/** A PO's history note, with the claims that went with the change. */
export const noteWithClaims = (note: string | undefined, claims: readonly string[]): string | undefined =>
  [note, claims.length > 0 ? `Claims not paid yet that went with it: ${claims.join(', ')}` : undefined].filter(Boolean).join('. ') || undefined;
