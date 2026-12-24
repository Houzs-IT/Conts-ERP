import { type Env, fail } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { OWNERS_OWED_FROM, mayOwners, payOwners, type OwnersPayment } from '../../_lib/ownerLedger';

/** POST /api/statements/owner-payments { month, paidOn, bank, units: [{ kind, statementId, unitId, amountSen }] } — Paid on
 *  the Unit report (chew, 21 Dec 2026: "我还钱才是开voucher", "合成一张"): the owners of the ticked units were paid on that day
 *  from that bank. The books get one payment voucher of the shares and one of the rents, a line for each unit, and each
 *  unit is then owed nothing for the month. A unit already paid is refused by name, and then nothing is recorded.
 *  Answers { month, vouchers: [{ kind, ref, id, pvNumber, units, totalSen, posted, problem }] }. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayOwners(session).pay) return fail('FORBIDDEN', 'Your access does not include paying owners: it needs Edit on the Ledger.', 403);

  const b = await request.json<Partial<Record<keyof OwnersPayment, unknown>>>().catch(() => null);
  const month = typeof b?.month === 'string' ? b.month : '', paidOn = typeof b?.paidOn === 'string' ? b.paidOn : '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < OWNERS_OWED_FROM) return fail('VALIDATION', 'Owners are paid here from November 2026 on. Earlier months are in AutoCount.', 422);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return fail('VALIDATION', 'Choose the day it was paid.', 422, { paidOn: 'Required.' });
  if (b?.bank != null && typeof b.bank !== 'string') return fail('VALIDATION', 'Choose the bank it was paid from.', 422, { bank: 'Required.' });
  const units = (Array.isArray(b?.units) ? b.units : []) as OwnersPayment['units'];
  if (!units.length) return fail('VALIDATION', 'Tick the units that were paid.', 422);
  const ok = units.every(u => (u?.kind === 'PS' || u?.kind === 'LT') && typeof u.unitId === 'string' && !!u.unitId
    && (u.statementId === null || typeof u.statementId === 'string') && Number.isSafeInteger(u.amountSen) && u.amountSen > 0);
  if (!ok) return fail('VALIDATION', 'Each unit is a share or a rent of more than nothing.', 422);

  return payOwners(env, session, { month, paidOn, bank: (b?.bank as string | null | undefined) ?? null,
    units: units.map(u => ({ kind: u.kind, statementId: u.statementId, unitId: u.unitId, amountSen: u.amountSen })) });
};
