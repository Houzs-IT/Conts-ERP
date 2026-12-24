import { type Env, fail } from '../../_lib/db';
import { requireSession, type Session } from '../../_lib/auth';
import { OWNERS_OWED_FROM, mayOwners, ownersInBooks, recordOwners } from '../../_lib/ownerLedger';

/** What a month's final statements owe owners, in the books (functions/_lib/ownerLedger.ts), for the Unit report.
 *  Make final records it by itself. This is for a month made final before it did (November 2026), and for one the books
 *  refused, once the reason is put right. Asking twice records it once.
 *    GET  ?month=2026-11    how the month stands in the books and which units are paid, nothing written
 *    POST { month }         record it now, and the bills owners paid for us; how it then stands
 *  Paying them is owner-payments.ts. */
const refusal = (session: Session, month: unknown, need: 'see' | 'record'): Response | null => {
  if (!mayOwners(session)[need]) return fail('FORBIDDEN', need === 'see' ? 'Your access does not include the Ledger or Make final.' : 'Your access does not include Make final.', 403);
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail('VALIDATION', 'Month must look like 2026-11.', 422);
  return month < OWNERS_OWED_FROM ? fail('VALIDATION', 'Owners are recorded in the books from November 2026. Earlier months are in AutoCount.', 422) : null;
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const month = new URL(request.url).searchParams.get('month');
  return refusal(session, month, 'see') ?? ownersInBooks(env, session, month!);
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const month = (await request.json<{ month?: string }>().catch(() => null))?.month;
  const no = refusal(session, month, 'record');
  if (no) return no;
  const done = await recordOwners(env, session, month!, Date.now() + 60_000);
  return done.ok ? ownersInBooks(env, session, month!) : done.res;
};
