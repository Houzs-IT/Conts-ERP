import type { Context } from 'hono';
import type { Env, Variables } from '../env';
import { scopeToCompany } from './companyScope';
import { fitSoAddress } from '../../services/autocount-address-fit';
import { ADDRESS_FIT_ON_SAVE } from './renovation-flow-rules';

type Sb = { from: (t: string) => any };

const ADDRESS_COLS = ['address1', 'address2', 'address3', 'address4'] as const;

export async function fitAddressIfTouched(
  sb: Sb,
  c: Context<{ Bindings: Env; Variables: Variables }>,
  docNo: string,
  updates: Record<string, unknown>,
): Promise<void> {
  if (!ADDRESS_FIT_ON_SAVE || !ADDRESS_COLS.some((col) => col in updates)) return;
  const { data: held, error: heldErr } = await scopeToCompany(
    sb.from('mfg_sales_orders').select('address1, address2, address3, address4').eq('doc_no', docNo), c,
  ).maybeSingle();
  if (heldErr) return;
  const stored = (held ?? {}) as Record<string, string | null>;
  const merged = ADDRESS_COLS.map((col) => (
    col in updates ? ((updates[col] as string | null) ?? null) : (stored[col] ?? null)
  ));
  Object.assign(updates, fitSoAddress(merged));
}
