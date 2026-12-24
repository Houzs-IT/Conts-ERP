/** A bill the owner pays is issued with its receipt (staff comment sheet, Oct 2026: "issue with receipt together"):
 *  every utility bill and additional deduction charged to the owner. Cleaning arrives from cleaning jobs and repairs
 *  from maintenance jobs, which carry their own proof, and a bill the company, a tenant or a guest pays is not on the
 *  owner's statement, so none of those need one. An additional deduction (category 'other') needs none either (owner,
 *  4 Nov 2026: workbook lines are typed in without one). Bills recorded before this rule stay valid and are flagged "No receipt".
 *  Shared by functions/api/expenses and the bill forms. */
export const RECEIPT_EXEMPT_CATEGORIES = ['cleaning', 'housekeeping', 'other'];

export function receiptRequired(category: string | null | undefined, chargeTo: string | null | undefined, recordOnly = false): boolean {
  return !recordOnly && (chargeTo ?? 'owner') === 'owner' && !RECEIPT_EXEMPT_CATEGORIES.includes(String(category ?? ''));
}

export function missingReceipt(e: { category: string; chargeTo: string; receiptDocumentId: string | null; taskId?: string | null; maintenanceId?: string | null; recordOnly?: boolean }): boolean {
  return !e.receiptDocumentId && !e.taskId && !e.maintenanceId && receiptRequired(e.category, e.chargeTo, e.recordOnly);
}

export const RECEIPT_REQUIRED = 'Attach the receipt: the owner pays this bill.';
