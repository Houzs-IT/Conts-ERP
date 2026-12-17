import { mayWork } from '../../../../../_lib/access';
import { type Env, fail, json } from '../../../../../_lib/db';
import { requireSession } from '../../../../../_lib/auth';
import { billsOnRequest, requestState } from '../../../../../_lib/utilityRequests';

/** GET /api/expenses/utilities/payment-requests/:id — one utility payment request with the bills on it now (the AI
 *  Connector's "before" for Send again and Split). Finance and management only, like those: the same edit level in
 *  finance the session middleware asks of those writes, as well as the manage power they check. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayWork(session, ['management', 'finance_admin']) || !session.manage) return fail('FORBIDDEN', 'Utility bills are entered by finance and management.', 403);
  const id = String(params.id ?? '');
  const state = await requestState(env, id);
  if (!state) return fail('NOT_FOUND', 'No utility bill is on that payment request.', 404);
  const { bills, off } = await billsOnRequest(env, id);
  return json({ ...state, bills, ownerPaidBills: off.length });
};
