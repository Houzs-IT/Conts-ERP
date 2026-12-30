import { type Env, fail, json } from '../../../../../_lib/db';
import { requireSession } from '../../../../../_lib/auth';
import { resendRequest } from '../../../../../_lib/utilityResend';

/** POST /api/expenses/utilities/payment-requests/:id/resend
 *  "Send again" on Utility bills: a utility payment request that finance rejected, or that was withdrawn, goes back to
 *  finance with its bills as they are now (chew, 13 Nov 2026: change it and send it again; SOP 3.10), the same request
 *  and number (functions/_lib/utilityResend.ts). Its bills are fixed first: on the month screen, where a bill on a
 *  returned request may be replaced and keeps the request, or by scanning the new bill. Finance and management only. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Utility bills are entered by finance and management.', 403);
  const sent = await resendRequest(env, session, String(params.id ?? ''));
  return sent instanceof Response ? sent : json(sent);
};
