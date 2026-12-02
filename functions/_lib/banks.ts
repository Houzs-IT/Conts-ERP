import { type Env, all } from './db';
import { hasColumn } from './auth';
import { can, type Level } from './access';
import { BUILT_IN_BANKS, type BankRow } from './bankList';
import { bankAccountsReady } from './ownerBank';

export const banksReady = (env: Env): Promise<boolean> => hasColumn(env, 'banks', 'code');

/** Who may change the bank list: whoever may change an owner's payout details (Owners at Full; management always). */
export const mayEditBanks = (s: { role: string; levels?: Record<string, Level> }): boolean =>
  s.role === 'management' || can(s, 'owners', 'full');

/** Every bank, hidden ones too (an owner may still have one), in the order staff set. */
export async function banks(env: Env): Promise<BankRow[]> {
  if (!(await banksReady(env))) return [...BUILT_IN_BANKS];
  const rows = await all<{ code: string; name: string; sort_order: number; is_active: boolean }>(env,
    'SELECT code, name, sort_order, is_active FROM banks ORDER BY sort_order, name');
  return rows.map(r => ({ code: r.code, name: r.name, sortOrder: Number(r.sort_order), isActive: r.is_active === true }));
}

/** How many owners and other accounts are paid through each code, by code as saved (upper case, trimmed). */
export async function banksInUse(env: Env): Promise<Record<string, number>> {
  const extra = (await bankAccountsReady(env))
    ? `UNION ALL SELECT upper(btrim(bank_name)) FROM owner_bank_accounts WHERE bank_name IS NOT NULL AND btrim(bank_name) <> ''` : '';
  const rows = await all<{ code: string; n: number }>(env, `
    SELECT code, count(*)::int AS n FROM (
      SELECT upper(btrim(bank_name)) AS code FROM owners WHERE bank_name IS NOT NULL AND btrim(bank_name) <> ''
      ${extra}
    ) x GROUP BY code`);
  return Object.fromEntries(rows.map(r => [r.code, Number(r.n)]));
}
