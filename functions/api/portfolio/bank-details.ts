import { type Env, all, json, fail, audit } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { bankAccountsReady } from '../../_lib/ownerBank';

/** GET /api/portfolio/bank-details?ids=a,b,c&month=2026-11 — the bank each ticked unit's owner payout goes to, for the
 *  bank's bulk payment file on the Monthly unit report (chew, 8 Dec 2026). The unit's own account when it has one
 *  (units.bank_account_id), else the owner's main account; the holder falls back to the owner's name.
 *  The FULL account number, so management-side roles only, and every download is written to the audit log (who, how
 *  many units, which month, never the numbers), as the payouts Excel is. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Only management and finance can export bank account numbers.', 403);

  const url = new URL(request.url);
  const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').map(s => s.trim()).filter(Boolean))];
  const month = url.searchParams.get('month') ?? '';
  if (!ids.length) return fail('VALIDATION', 'Tick the units to pay first.', 422);
  if (ids.length > 500) return fail('VALIDATION', 'Tick 500 units at most.', 422);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail('VALIDATION', 'Month must look like 2026-11.', 422);

  const ready = await bankAccountsReady(env);
  const pick = (own: string, extra: string) => (ready ? `CASE WHEN a.id IS NULL THEN o.${own} ELSE a.${extra} END` : `o.${own}`);
  const marks = ids.map(() => '?').join(',');
  const rows = await all<{ unit_id: string; bank: string | null; account_number: string | null; holder: string | null; owner_name: string | null }>(env, `
    SELECT u.id AS unit_id, ${pick('bank_name', 'bank_name')} AS bank, ${pick('bank_account_number', 'account_number')} AS account_number,
           ${pick('bank_account_holder', 'account_holder')} AS holder, o.display_name AS owner_name
    FROM units u
    LEFT JOIN owners o ON o.id = u.owner_id
    ${ready ? 'LEFT JOIN owner_bank_accounts a ON a.id = u.bank_account_id AND a.owner_id = u.owner_id' : ''}
    WHERE u.id IN (${marks})`, ...ids);

  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: 'bulk_payment.export', entityTable: 'units', entityId: month,
    after: { month, units: rows.length },
  });

  return json({
    data: rows.map(r => ({
      unitId: r.unit_id, bank: r.bank, accountNumber: r.account_number,
      holder: (r.holder ?? '').trim() || r.owner_name || null,
    })),
  });
};
