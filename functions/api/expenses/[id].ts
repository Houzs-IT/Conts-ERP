import { type Env, one, run, json, fail, audit, transaction } from '../../_lib/db';
import { rmText } from '../../_lib/format';
import { requireSession } from '../../_lib/auth';
import { isIsoDate } from '../../_lib/validate';
import { EXPENSE_CATEGORIES, CHARGE_TO, EXPENSE_FROM, LOCKED_SQL, expenseOut, isPeriodLocked, isExpenseLocked, isUtility, utilityDeduction, expenseCategoryLabel, expenseDayLabel } from '../../_lib/expenses';
import { approvalSettings, approvalsEnabled, stage } from '../../_lib/approvals';
import { receiptRequired, RECEIPT_REQUIRED } from '../../../src/lib/receipts';
import { OWN_STAY_PAYER } from '../../../src/lib/cleanPayer';
import { OWN_STAY_COST_SQL } from '../../_lib/ownStay';
import { costNotice, editNotices, keptCostProblem, ownerLinesOf } from '../../_lib/lockGuards';
import { costStageOf } from '../../_lib/stageLocks';
import { requestState, RETURNED } from '../../_lib/utilityRequests';

/** GET /api/expenses/:id — one expense as the Accounts payable list shows it, for a link that opens it (the top-bar search). */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Expenses are visible to finance and management roles.', 403);
  const row = await one<any>(env, `SELECT e.*, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS property_name, ${LOCKED_SQL} AS locked ${EXPENSE_FROM} WHERE e.id = ?`, String(params.id));
  if (!row) return fail('NOT_FOUND', 'That expense no longer exists.', 404);
  return json(expenseOut(row));
};

/** PATCH /api/expenses/:id { category?, description?, amount?, incurredOn?, reference?, chargeTo?, receiptDocumentId? }
 *  Refused once the statement that deducts the expense is final, and for anything but a utility bill also if the new
 *  date would land in a final statement; a utility bill moved into a final month goes on the next open statement.
 *  Attaching a receipt alone is allowed on a final month: it changes no figure, and an older bill without one is
 *  flagged "No receipt" until someone adds it. Turning a bill into one the owner pays needs its receipt; the cost of the
 *  clean after the owner's own stay never becomes one (src/lib/cleanPayer.ts payerFor). A cost on a month whose deductions
 *  are locked (owner statement close) can be changed: that month keeps it as locked and the difference goes to the next
 *  open month as an owner adjustment; `notice` says so. */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Only finance and management can change expenses.', 403);

  const id = String(params.id);
  const b = await request.json<any>().catch(() => null);
  if (!b) return fail('VALIDATION', 'Nothing to change.', 422);
  const fields: Record<string, string> = {};
  if (b.category !== undefined && !EXPENSE_CATEGORIES.includes(b.category)) fields.category = 'Choose a category.';
  if (b.amount !== undefined && (!Number.isInteger(b.amount) || b.amount < 0)) fields.amount = 'Enter an amount of RM 0.00 or more.';
  if (b.incurredOn !== undefined && !isIsoDate(String(b.incurredOn))) fields.incurredOn = 'A date is required.';
  if (b.chargeTo !== undefined && !CHARGE_TO.includes(b.chargeTo)) fields.chargeTo = 'Choose who pays.';
  if (b.receiptDocumentId !== undefined && (typeof b.receiptDocumentId !== 'string' || !b.receiptDocumentId)) fields.receipt = 'Upload the receipt again.';
  if (b.paidAt !== undefined && b.paidAt !== null && b.paidAt !== '' && !isIsoDate(String(b.paidAt))) fields.paidAt = 'Pick the day the bill was paid, or leave it empty.';
  if (Object.keys(fields).length) return fail('VALIDATION', 'Check the highlighted fields.', 422, fields);

  const cur = await one<any>(env, `SELECT e.id, e.unit_id, e.category, e.amount, e.incurred_on, e.deduct_month, e.rolled, e.description, e.reference, e.charge_to, e.receipt_document_id,
      ${OWN_STAY_COST_SQL('e')} AS own_stay FROM expenses e WHERE e.id = ?`, id);
  if (!cur) return fail('NOT_FOUND', 'That expense no longer exists.', 404);
  if (b.chargeTo === 'owner' && cur.charge_to !== 'owner' && cur.own_stay) return fail('VALIDATION', OWN_STAY_PAYER, 422, { chargeTo: OWN_STAY_PAYER });
  if (b.receiptDocumentId !== undefined && !(await one(env, "SELECT 1 AS x FROM documents WHERE id = ? AND kind = 'receipt' AND (unit_id IS NULL OR unit_id = ?)", b.receiptDocumentId, cur.unit_id))) {
    return fail('VALIDATION', 'That receipt was not found. Upload it again.', 422, { receipt: 'Upload the receipt again.' });
  }
  const changesMoney = ['category', 'description', 'amount', 'incurredOn', 'reference', 'chargeTo'].some(k => b[k] !== undefined);
  /* The paid date (owner, 24 Nov 2026; migration 0369) changes no figure, so it saves on its own, a final month included. */
  if (b.paidAt !== undefined) {
    const paidAt = b.paidAt ? String(b.paidAt) : null;
    const was = await one<{ paid_at: string | null }>(env, 'SELECT paid_at FROM expenses WHERE id = ?', id);
    if ((was?.paid_at ?? null) !== paidAt) {
      await run(env, 'UPDATE expenses SET paid_at = ? WHERE id = ?', paidAt, id);
      await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.paid_at', entityTable: 'expenses', entityId: id,
        before: { paidAt: was?.paid_at ?? null }, after: { paidAt } });
    }
    if (!changesMoney && !b.receiptDocumentId) return json({ ok: true });
  }
  if (!changesMoney && b.receiptDocumentId) {
    await run(env, 'UPDATE expenses SET receipt_document_id = ? WHERE id = ?', b.receiptDocumentId, id);
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.receipt', entityTable: 'expenses', entityId: id,
      before: { receiptDocumentId: cur.receipt_document_id ?? null }, after: { receiptDocumentId: b.receiptDocumentId } });
    return json({ ok: true });
  }
  const becomesOwnerBill = !receiptRequired(cur.category, cur.charge_to) && receiptRequired(b.category ?? cur.category, b.chargeTo ?? cur.charge_to);
  if (becomesOwnerBill && !cur.receipt_document_id && !b.receiptDocumentId) return fail('RECEIPT_REQUIRED', RECEIPT_REQUIRED, 422, { receipt: RECEIPT_REQUIRED });
  if (await isExpenseLocked(env, cur)) return fail('PERIOD_LOCKED', 'The owner statement for that month is final, so this expense is locked.', 409);
  // A utility bill's statement follows its date: its own month, or the next open one when that month is final.
  const category = b.category ?? cur.category, day = b.incurredOn ?? cur.incurred_on;
  const deduction = isUtility(category) && (b.incurredOn !== undefined || b.category !== undefined) ? await utilityDeduction(env, cur.unit_id, day) : null;
  if (!deduction && b.incurredOn && await isPeriodLocked(env, cur.unit_id, b.incurredOn)) return fail('PERIOD_LOCKED', 'That month\'s owner statement is already final.', 409, { incurredOn: 'This period is locked.' });

  const { expenseThreshold } = await approvalSettings(env);
  if (b.amount !== undefined && b.amount > expenseThreshold && b.amount > Number(cur.amount) && await approvalsEnabled(env)) {
    // With approvals on, raising an expense above the threshold needs the same second person as adding one that size.
    const changes = { category: b.category ?? null, description: typeof b.description === 'string' ? b.description.slice(0, 300) : null, amount: b.amount,
      incurredOn: b.incurredOn ?? null, reference: typeof b.reference === 'string' ? b.reference : null, chargeTo: b.chargeTo ?? null };
    const staged = await stage(env, session, {
      kind: 'expense', entity: 'units', entityId: cur.unit_id, amount: b.amount,
      reason: String(b.reason ?? '').trim() || `Expense raised from RM ${(Number(cur.amount) / 100).toFixed(2)} to RM ${(b.amount / 100).toFixed(2)}`,
      summary: `${expenseCategoryLabel(cur.category)} expense of ${expenseDayLabel(cur.incurred_on)} raised from ${rmText(Number(cur.amount))} to ${rmText(b.amount)}`,
      payload: { op: 'update', expenseId: id, unitId: cur.unit_id, changes },
    });
    return json(staged, 202);
  }

  const after = await one<{ unit_id: string; incurred_on: string; deduct_month: string; charge_to: string; category: string; description: string | null }>(env, `
    UPDATE expenses SET category = COALESCE(?, category), description = COALESCE(?, description), amount = COALESCE(?, amount),
                        incurred_on = COALESCE(?, incurred_on), reference = COALESCE(?, reference), charge_to = COALESCE(?, charge_to),
                        receipt_document_id = COALESCE(?, receipt_document_id), deduct_month = COALESCE(?, deduct_month), rolled = COALESCE(?, rolled) WHERE id = ?
    RETURNING unit_id, incurred_on, deduct_month, charge_to, category, description`,
    b.category ?? null, typeof b.description === 'string' ? b.description.slice(0, 300) : null, b.amount ?? null, b.incurredOn ?? null,
    typeof b.reference === 'string' ? b.reference : null, b.chargeTo ?? null, b.receiptDocumentId ?? null, deduction?.deductMonth ?? null, deduction?.rolled ?? null, id);
  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: 'expense.update', entityTable: 'expenses', entityId: id,
    before: { category: cur.category, amount: cur.amount, incurredOn: cur.incurred_on, chargeTo: cur.charge_to },
    after: { category: b.category ?? cur.category, amount: b.amount ?? cur.amount, incurredOn: b.incurredOn ?? cur.incurred_on, chargeTo: b.chargeTo ?? cur.charge_to },
  });
  // A cost the owner was charged in a month whose category is locked, before the change or after it (a cost moved into a
  // locked category): the month keeps its figures as locked. A cost whose deduction month moved because of this change
  // (into a locked or final month): where it went.
  const notice = (await editNotices(env,
    cur.charge_to === 'owner' ? { unitId: cur.unit_id, deductMonth: cur.deduct_month, stage: costStageOf(cur.category, cur.description) } : null,
    after && after.charge_to === 'owner' ? { unitId: after.unit_id, deductMonth: after.deduct_month, stage: costStageOf(after.category, after.description) } : null))
    ?? (after && after.charge_to === 'owner' && after.deduct_month !== cur.deduct_month
      ? await costNotice(env, { unitId: after.unit_id, incurredOn: String(after.incurred_on).slice(0, 10), deductMonth: after.deduct_month, category: after.category, description: after.description }) : null);
  return json({ ok: true, notice });
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  // Management only (owner, 24 Nov 2026).
  if (session.role !== 'management') return fail('FORBIDDEN', 'Only management can delete an expense.', 403);

  const id = String(params.id);
  const cur = await one<{ unit_id: string; deduct_month: string; category: string; amount: number; incurred_on: string; description: string | null; charge_to: string; payment_request_id: string | null }>(env,
    'SELECT unit_id, deduct_month, category, amount, incurred_on, description, charge_to, payment_request_id FROM expenses WHERE id = ?', id);
  if (!cur) return fail('NOT_FOUND', 'That expense no longer exists.', 404);
  if (await isExpenseLocked(env, cur)) return fail('PERIOD_LOCKED', 'The owner statement for that month is final, so this expense is locked.', 409);
  // A bill on a payment request finance still has would be paid with nothing behind it (19 Nov 2026): it comes back first.
  const req = cur.payment_request_id ? await requestState(env, cur.payment_request_id) : null;
  if (req && !RETURNED.has(req.status)) {
    return fail('ON_REQUEST', `This bill is on ${req.requestNo ?? 'a payment request'}, which finance has. Change the amount on Utility bills, or have the request rejected or withdrawn first.`, 409);
  }
  // What a Cleaning, Utilities or Add. ded. lock keeps cannot be removed until it is unlocked, whatever its category is now.
  const locked = await keptCostProblem(env, id);
  if (locked) return fail('PERIOD_LOCKED', locked, 409);
  if (await one(env, 'SELECT 1 AS x FROM expenses WHERE parent_expense_id = ? LIMIT 1', id)) return fail('HAS_LINE_ITEMS', 'This bill has line items under it. Remove those first.', 409);

  // Its owner lines go with it: left behind, a bill the owner paid, taken out and entered again, was given back twice.
  const lines = await ownerLinesOf(env, id);
  if (lines.closed) return fail('PERIOD_LOCKED', "The owner's line for this bill is on a closed owner statement, so the bill stays.", 409);

  await transaction(env, async tx => {
    if (lines.n) await run(tx, 'DELETE FROM owner_adjustments WHERE expense_id = ?', id);
    await run(tx, 'DELETE FROM expenses WHERE id = ?', id);
  });
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.delete', entityTable: 'expenses', entityId: id,
    before: { unitId: cur.unit_id, category: cur.category, amount: cur.amount, incurredOn: cur.incurred_on, description: cur.description, chargeTo: cur.charge_to, ownerLines: lines.n || undefined }, after: null });
  return json({ ok: true });
};
