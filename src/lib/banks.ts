import { useApi } from './useApi';
import { rememberBanks } from './vocabulary';
import { BUILT_IN_BANKS, type BankRow } from '../../functions/_lib/bankList';

export { bankOptions } from './bankOptions';

export interface Bank extends BankRow { inUse: number }
export interface BanksPayload { ready: boolean; mayEdit: boolean; data: Bank[] }
const FALLBACK: BanksPayload = { ready: false, mayEdit: false, data: BUILT_IN_BANKS.map(b => ({ ...b, inUse: 0 })) };

export function useBanks(on = true) {
  const r = useApi<BanksPayload>(on ? '/banks' : null, FALLBACK);
  if (r.data?.ready) rememberBanks(r.data.data);
  return r;
}
