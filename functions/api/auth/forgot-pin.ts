import { type Env, one, json, fail } from '../../_lib/db';
import { hasReachedResetLinkLimit, sendPasswordReset } from '../../_lib/auth';
import { addressRefusal, logLogin, takeResetRequest } from '../../_lib/twoFactor';
import { PIN_ROLES, employeeIdOf, hasEmployeeIds, hasRealEmail } from '../../_lib/fieldPin';
import { listEmployees } from '../../_lib/hr';
import { hasPinRequests, openPinRequest } from '../../_lib/pinRequests';
import { accountOrigin } from '../../_lib/door';
import { isReviewEmployeeId } from '../../_lib/reviewSide';
import { reviewUnavailable } from '../../_lib/review';

interface PinAccount { id: string; email: string; is_active: number }

const NO_STORE = { 'cache-control': 'no-store' };

async function findPinAccount(env: Env, employeeId: string): Promise<PinAccount | null> {
  if (!(await hasEmployeeIds(env))) return null;
  return one<PinAccount>(env,
    `SELECT id, email, is_active FROM users WHERE employee_id = ? AND role IN (${PIN_ROLES.map(() => '?').join(', ')}) LIMIT 1`,
    employeeId, ...PIN_ROLES);
}

/** The one answer to every number, used or not, switched on or off: asked before sign-in, so it must not say which
 *  employee numbers exist, nor anything of the worker's email or phone. */
const sent = () => json({ outcome: 'sent' }, 200, NO_STORE);

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const tooMany = () => fail('TOO_MANY_ATTEMPTS', 'Too many tries from this connection. Wait 15 minutes, or call the office now.', 429);
  if (await addressRefusal(env, request)) return tooMany();

  const body = await request.json<{ employeeId?: unknown; toOffice?: unknown }>().catch(() => null);
  const employeeId = employeeIdOf(body?.employeeId);
  if (!employeeId) return fail('VALIDATION', 'Enter your employee ID.', 422);
  if (isReviewEmployeeId(employeeId)) return reviewUnavailable();

  if (await takeResetRequest(env, request)) return tooMany();
  if (!(await hasPinRequests(env))) return fail('NOT_MIGRATED', 'The office cannot take PIN requests in the app yet. Call or WhatsApp them instead.', 503);
  const account = await findPinAccount(env, employeeId);
  if (!account) {
    await logLogin(env, request, { userId: null, email: employeeId, result: 'wrong_password', method: 'pin' });
    return sent();
  }
  const person = (await listEmployees(env)).find(employee => employee.userId === account.id);
  if (!account.is_active || !person?.isActive) return sent();
  await logLogin(env, request, { userId: account.id, email: employeeId, result: 'pin_requested', method: 'pin' });

  if (hasRealEmail(account.email) && body?.toOffice !== true) {
    // Three links in 15 minutes is enough; saying so would tell a stranger the number is real.
    if (await hasReachedResetLinkLimit(env, account.id)) return sent();
    const link = await sendPasswordReset(env, accountOrigin(request, 'staff'), account);
    if (link.state !== 'failed') return sent();
  }
  await openPinRequest(env, account.id);
  return sent();
};
