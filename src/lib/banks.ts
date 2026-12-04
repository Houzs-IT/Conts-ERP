import { useApi } from './useApi';
import { rememberBanks } from './vocabulary';
import { BUILT_IN_BANKS, type BankRow } from '../../functions/_lib/bankList';

export { bankOptions } from './bankOptions';

/** One bank on Owners > Banks, with how many owners and other accounts are paid through it. */
export interface Bank extends BankRow { inUse: number }
export interface BanksPayload { ready: boolean; mayEdit: boolean; data: Bank[] }
const FALLBACK: BanksPayload = { ready: false, mayEdit: false, data: BUILT_IN_BANKS.map(b => ({ ...b, inUse: 0 })) };

/** The bank list staff keep (GET /api/banks), hidden banks too. Its names are what bankName() prints from then on. */
export function useBanks(on = true) {
  const r = useApi<BanksPayload>(on ? '/banks' : null, FALLBACK);
  if (r.data?.ready) rememberBanks(r.data.data);
  return r;
}
