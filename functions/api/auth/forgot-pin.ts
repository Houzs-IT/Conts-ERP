import { type Env, one, json, fail } from '../../_lib/db';
import { hasReachedResetLinkLimit, sendPasswordReset } from '../../_lib/auth';
import { addressRefusal, logLogin, takeResetRequest } from '../../_lib/twoFactor';
import { PIN_ROLES, employeeIdOf, hasEmployeeIds, hasRealEmail } from '../../_lib/fieldPin';
import { listEmployees } from '../../_lib/hr';
import { hasPinRequests, maskedEmail, openPinRequest } from '../../_lib/pinRequests';
import { accountOrigin } from '../../_lib/door';
import { parsePhone } from '../../../src/lib/phone';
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

async function askOffice(env: Env, account: PinAccount, phone: string | null): Promise<Response> {
  if (!(await hasPinRequests(env))) return fail('NOT_MIGRATED', 'The office cannot take PIN requests in the app yet. Call or WhatsApp them instead.', 503);
  await openPinRequest(env, account.id);
  const parsed = parsePhone(phone);
  return json({ outcome: 'office', phoneEnding: parsed?.possible ? parsed.digits.slice(-3) : null }, 200, NO_STORE);
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const tooMany = () => fail('TOO_MANY_ATTEMPTS', 'Too many tries from this connection. Wait 15 minutes, or call the office now.', 429);
  if (await addressRefusal(env, request)) return tooMany();

  const body = await request.json<{ employeeId?: unknown; toOffice?: unknown }>().catch(() => null);
  const employeeId = employeeIdOf(body?.employeeId);
  if (!employeeId) return fail('VALIDATION', 'Enter your employee ID.', 422);
  if (isReviewEmployeeId(employeeId)) return reviewUnavailable();

  const account = await findPinAccount(env, employeeId);
  if (!account) {
    await logLogin(env, request, { userId: null, email: employeeId, result: 'wrong_password', method: 'pin' });
    return fail('NO_WORKER', `No worker uses ${employeeId}. Check the number and try again.`, 404);
  }
  if (await takeResetRequest(env, request)) return tooMany();
  const person = (await listEmployees(env)).find(employee => employee.userId === account.id);
  if (!account.is_active || !person?.isActive) return fail('INACTIVE', `${employeeId} is switched off. Ask the office to switch it back on.`, 403);
  await logLogin(env, request, { userId: account.id, email: employeeId, result: 'pin_requested', method: 'pin' });

  if (hasRealEmail(account.email) && body?.toOffice !== true) {
    if (await hasReachedResetLinkLimit(env, account.id)) {
      return fail('TOO_MANY', 'Three links were sent in the last 15 minutes. Use the newest email, or try again later.', 429);
    }
    const sent = await sendPasswordReset(env, accountOrigin(request, 'staff'), account);
    if (sent.state !== 'failed') return json({ outcome: 'emailed', email: maskedEmail(account.email) }, 200, NO_STORE);
  }
  return askOffice(env, account, person.phone);
};
