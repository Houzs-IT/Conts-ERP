import { type Env, audit, fail, inDemo, one } from './db';
import type { Session } from './auth';
import { DEMO_NOTHING_SENT, forwardClaims } from './claimsForward';
import { billPages, billsOnRequest, requestState, RETURNED, unlinkRequest } from './utilityRequests';

type Upload = { name: string; mime: string; dataBase64: string };
export type Resent = { id: string; requestNo: string | null; amountSen: number | null; bills: number; unlinked: number };

/** A bill's page the request does not have yet: uploaded after the request was made (a bill replaced on Scan bills whose
 *  sending failed, or given another receipt on the month screen). All its bills' pages go then, as they take the place of
 *  the files it has; `at` is when the newest came, and the engine keeps its files when it was given them after that. */
async function newPages(env: Env, requestId: string, expenseIds: string[]): Promise<{ files: Upload[]; at: string | null }> {
  const r = await one<{ at: string | null }>(env, `SELECT max(d.created_at) AS at FROM expenses e JOIN documents d ON d.id = e.receipt_document_id
    JOIN utility_payment_requests() q ON q.id = e.payment_request_id WHERE e.payment_request_id = ? AND d.created_at::timestamptz > q.created_at`, requestId);
  if (!r?.at) return { files: [], at: null };
  const files = [...(await billPages(env, expenseIds)).values()];
  return files.length && files.length <= 8 ? { files, at: r.at } : { files: [], at: null };
}

/** A utility payment request that came back goes to finance again with its bills as they are now (chew, 13 Nov 2026):
 *  the same request and number (engine conts/utility-bill-routes.ts resubmitUtilityRequestHandler), a line per bill the
 *  company still pays; a bill the owner now pays is let go of it. `files` are the new bill's, sent in place of the ones
 *  the request has (owner, 30 Dec 2026); with none given, its bills' own pages when the request does not have them yet.
 *  Used by "Send again" and by a bill replaced on Scan bills. Answers with what was sent, or the refusal to pass on. */
export async function resendRequest(env: Env, session: Session, id: string, files: Upload[] = []): Promise<Resent | Response> {
  if (inDemo()) return fail('DEMO_MODE', DEMO_NOTHING_SENT, 409);
  const state = await requestState(env, id);
  if (!state) return fail('NOT_FOUND', 'No utility bill is on that payment request.', 404);
  if (!RETURNED.has(state.status)) return fail('NOT_RETURNED', `${state.requestNo ?? 'This request'} is still with finance. Only a withdrawn or rejected request is sent again.`, 409);
  const { bills, off } = await billsOnRequest(env, id);
  // Bills the owner now pays are never sent: they let go of the request first, so a request left with none of the
  // company's leaves "Sent back to fix" instead of staying there for good (review, 13 Nov 2026).
  const unlinked = await unlinkRequest(env, off);
  if (!bills.length) return fail('VALIDATION', `No bill on ${state.requestNo ?? 'this request'} is left for the company to pay, so it is not sent again.`, 422);
  const fresh = files.length ? { files, at: null } : await newPages(env, id, bills.map(x => x.expenseId));
  const res = await forwardClaims(env, session, 'POST', `/utility-bills/payment-request/${encodeURIComponent(id)}/resubmit`, {
    bills: bills.map(({ unitId, kind, billMonth, billDate, dueDate, accountNo, amountSen }) => ({ unitId, kind, billMonth, billDate, dueDate, accountNo, amountSen })),
    ...(fresh.files.length ? { files: fresh.files, ...(fresh.at ? { filesAt: fresh.at } : {}) } : {}),
  });
  if (!res.ok) return res;
  const sent = await res.json<{ requestNo?: string; amountSen?: number }>().catch(() => null);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.utility_payment_request_resent', entityTable: 'expenses', entityId: id,
    before: { status: state.status, reason: state.reason, decidedBy: state.decidedBy },
    after: { requestNo: state.requestNo, bills: bills.length, unlinked, files: fresh.files.length, amountSen: bills.reduce((n, x) => n + x.amountSen, 0) } });
  return { id, requestNo: sent?.requestNo ?? state.requestNo, amountSen: sent?.amountSen ?? null, bills: bills.length, unlinked };
}
