import { type Env, one, json, fail, audit, nowIso, mytToday, transaction } from '../../_lib/db';
import { costNotice } from '../../_lib/lockGuards';
import { rmText } from '../../_lib/format';
import { requireSession } from '../../_lib/auth';
import { isIsoDate } from '../../_lib/validate';
import { resolveUnit } from '../../_lib/ops';
import { EXPENSE_CATEGORIES, CHARGE_TO, isPeriodLocked, isUtility, utilityDeduction, expenseCategoryLabel, expenseDayLabel } from '../../_lib/expenses';
import { approvalSettings, approvalsEnabled, stage } from '../../_lib/approvals';
import { receiptRequired, RECEIPT_REQUIRED } from '../../../src/lib/receipts';
import { billsToRequest, ownerOwnPart, ownerPaidCredit } from '../../_lib/utilityRequests';

/** POST /api/expenses { unitId | unitNumber (+propertyName), category, amount, incurredOn, description, reference, chargeTo, receiptDocumentId, ownerPaid?, paidAt? }
 *  Every deduction needs a category, an amount and a date: that is what makes an owner statement explainable. A bill
 *  the owner pays also needs its receipt (src/lib/receipts.ts). A utility bill for a month whose statement is final is
 *  deducted on the next open statement; anything else needs an open month. A utility bill may be marked "Owner paid this
 *  bill" (chew, 5 Nov 2026; SOP 3.10): the full bill goes back to the owner as an O2 credit, as on Scan bills; one the
 *  company pays comes back in `toPay`, for POST /api/expenses/utilities/payment-requests, unless it is "Already paid"
 *  (`paidAt`, the day it was paid, today or before; chew, 8 Dec 2026): then it is charged as usual and nothing goes to
 *  finance. A cost dated in a month whose
 *  deductions are locked (owner statement close) goes on the next open statement; `notice` says so. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'You can view expenses but cannot add them. Ask a Finance Admin for access.', 403);

  const b = await request.json<any>().catch(() => null);
  const fields: Record<string, string> = {};
  if (!b?.unitId && !b?.unitNumber) fields.unitId = 'A unit is required.';
  if (!EXPENSE_CATEGORIES.includes(b?.category)) fields.category = 'Choose a category.';
  if (!Number.isInteger(b?.amount) || b.amount < 0) fields.amount = 'Enter an amount of RM 0.00 or more.';
  if (!isIsoDate(String(b?.incurredOn ?? ''))) fields.incurredOn = 'A date is required.';
  if (b?.chargeTo !== undefined && !CHARGE_TO.includes(b.chargeTo)) fields.chargeTo = 'Choose who pays.';
  if (b?.receiptDocumentId !== undefined && b.receiptDocumentId !== null && typeof b.receiptDocumentId !== 'string') fields.receipt = 'Upload the receipt again.';
  if (b?.ownerPaid !== undefined && typeof b.ownerPaid !== 'boolean') fields.ownerPaid = 'Tick or untick "Owner paid this bill".';
  if (b?.ownerPaid === true && !isUtility(b?.category)) fields.ownerPaid = 'Only a utility bill can be marked as paid by the owner.';
  /* "Already paid" (chew, 8 Dec 2026): the company paid the bill already, so it is recorded and charged as usual with the
     day it was paid, and no payment request goes to finance for it (billsToRequest leaves paid bills out). */
  const paidAt = b?.paidAt == null || b.paidAt === '' ? null : String(b.paidAt);
  if (paidAt && (!isIsoDate(paidAt) || paidAt > mytToday())) fields.paidAt = 'Pick the day the bill was paid: today or before.';
  else if (paidAt && b?.ownerPaid === true) fields.paidAt = 'The owner paid this bill, so the company has nothing to pay.';
  /* The part the owner bears alone, after the share (chew, 19 Nov 2026): a shared utility bill only, up to the bill. */
  const ownerPart = b?.ownerPartSen == null || b.ownerPartSen === 0 ? 0 : b.ownerPartSen;
  if (ownerPart && (!Number.isInteger(ownerPart) || ownerPart < 0 || ownerPart > b?.amount)) fields.ownerPartSen = "The owner's own part must be between RM 0.00 and the bill.";
  else if (ownerPart && (!isUtility(b?.category) || (b?.chargeTo ?? 'owner') !== 'owner' || b?.ownerPaid === true)) fields.ownerPartSen = "Only a utility bill the owner shares can have an owner's own part.";
  if (Object.keys(fields).length) return fail('VALIDATION', 'Every expense needs a category, amount and date.', 422, fields);

  const unit = await resolveUnit(env, b.unitId ?? b.unitNumber, b.propertyName);
  if (unit === 'ambiguous') return fail('VALIDATION', 'More than one unit has that number. Say which building.', 422, { unitId: 'Pick the building too.' });
  if (!unit) return fail('NOT_FOUND', 'That unit does not exist.', 404, { unitId: 'Pick a unit that exists.' });
  const deduction = isUtility(b.category) ? await utilityDeduction(env, unit.id, b.incurredOn) : null;
  const ownerPaid = b.ownerPaid === true;
  const ownerId = ownerPaid || ownerPart ? (await one<{ owner_id: string | null }>(env, 'SELECT owner_id FROM units WHERE id = ?', unit.id))?.owner_id ?? null : null;
  if (ownerPaid && !ownerId) return fail('VALIDATION', 'This unit has no owner to give the bill back to.', 422, { ownerPaid: 'This unit has no owner.' });
  if (ownerPart && !ownerId) return fail('VALIDATION', "This unit has no owner to charge the owner's own part to.", 422, { ownerPartSen: 'This unit has no owner.' });
  if (!deduction && await isPeriodLocked(env, unit.id, b.incurredOn)) return fail('PERIOD_LOCKED', 'That month\'s owner statement is already final, so nothing can be added to it.', 409, { incurredOn: 'This period is locked.' });

  if (!b.receiptDocumentId && receiptRequired(b.category, b.chargeTo)) return fail('RECEIPT_REQUIRED', RECEIPT_REQUIRED, 422, { receipt: RECEIPT_REQUIRED });
  if (b.receiptDocumentId && !(await one(env, "SELECT 1 AS x FROM documents WHERE id = ? AND kind = 'receipt'", b.receiptDocumentId))) {
    return fail('VALIDATION', 'That receipt was not found. Upload it again.', 422, { receipt: 'Upload the receipt again.' });
  }
  const { expenseThreshold } = await approvalSettings(env);
  if (b.amount > expenseThreshold && await approvalsEnabled(env)) {
    // With approvals on, above Settings > Approvals' threshold the expense waits for a second person (functions/_lib/approvals.ts).
    const label = await one<{ name: string }>(env, `SELECT p.name || ' ' || COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS name FROM units u JOIN properties p ON p.id = u.property_id WHERE u.id = ?`, unit.id);
    const staged = await stage(env, session, {
      kind: 'expense', entity: 'units', entityId: unit.id, amount: b.amount,
      reason: String(b.reason ?? '').trim() || String(b.description ?? '').trim() || `${expenseCategoryLabel(b.category)} expense`,
      summary: `Expense ${rmText(b.amount)} on ${label?.name ?? 'unit'} (${expenseCategoryLabel(b.category)}, ${expenseDayLabel(b.incurredOn)})${b.description ? `: ${String(b.description).slice(0, 120)}` : ''}`,
      payload: { op: 'create', unitId: unit.id, category: b.category, description: String(b.description ?? '').slice(0, 300), amount: b.amount, incurredOn: b.incurredOn,
        reference: b.reference ?? null, chargeTo: b.chargeTo ?? 'owner', receiptDocumentId: b.receiptDocumentId ?? null, ownerPaid, ownerPartSen: ownerPart, paidAt,
        maintenanceId: b.maintenanceId ?? null, taskId: b.taskId ?? null, parentExpenseId: b.parentExpenseId ?? null },
    });
    return json(staged, 202);
  }
  const id = crypto.randomUUID();
  // parent_expense_id is optional: a line item (e.g. labour or parts under a
  // maintenance rollup) points at its parent so the L2→L3 drill-down can nest it.
  // Manually added monthly expenses leave it null and stay top-level.
  const now = nowIso();
  const saved = await transaction(env, async tx => {
    const row = await one<{ deduct_month: string; rolled: boolean }>(tx, `
      INSERT INTO expenses (id, unit_id, maintenance_id, task_id, parent_expense_id, category, description, amount, currency, incurred_on, deduct_month, rolled, reference, charge_to, receipt_document_id, created_by, created_at, owner_paid, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'MYR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING deduct_month, rolled`,
      id, unit.id, b.maintenanceId ?? null, b.taskId ?? null, b.parentExpenseId ?? null, b.category, String(b.description ?? '').slice(0, 300), b.amount - ownerPart,
      b.incurredOn, deduction?.deductMonth ?? null, deduction?.rolled ?? false, b.reference ?? null, b.chargeTo ?? 'owner', b.receiptDocumentId ?? null, session.userId, now, ownerPaid, paidAt);
    if (ownerPaid && b.amount > 0) {
      await ownerPaidCredit(tx, { expenseId: id, unitId: unit.id, ownerId: ownerId!, kind: b.category, label: String(b.description ?? '').trim() || expenseCategoryLabel(b.category),
        amountSen: b.amount, deductMonth: row?.deduct_month ?? b.incurredOn.slice(0, 7), accountNo: b.reference ?? null }, session.userId, now);
    }
    if (ownerPart) {
      await ownerOwnPart(tx, { expenseId: id, unitId: unit.id, ownerId: ownerId!, label: String(b.description ?? '').trim() || expenseCategoryLabel(b.category),
        amountSen: ownerPart, deductMonth: row?.deduct_month ?? b.incurredOn.slice(0, 7), accountNo: b.reference ?? null }, session.userId, now);
    }
    await audit(tx, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.create', entityTable: 'expenses', entityId: id, after: { unitId: unit.id, category: b.category, amount: b.amount, incurredOn: b.incurredOn, chargeTo: b.chargeTo ?? 'owner', ownerPaid, paidAt } });
    return { deductMonth: row?.deduct_month ?? b.incurredOn.slice(0, 7), rolled: !!row?.rolled };
  });
  const toPay = isUtility(b.category) ? (await billsToRequest(env, [id])).map(g => ({ provider: g.provider, count: g.bills.length, amountSen: g.bills.reduce((n, x) => n + x.amountSen, 0), expenseIds: g.bills.map(x => x.expenseId) })) : [];
  const notice = (b.chargeTo ?? 'owner') === 'owner' ? await costNotice(env, { unitId: unit.id, incurredOn: b.incurredOn, deductMonth: saved.deductMonth, category: b.category, description: b.description ?? null }) : null;
  return json({ id, deductMonth: saved.deductMonth, rolled: saved.rolled, toPay, notice }, 201);
};
