/* Conts (owner, 24 Dec 2026): a SKU is never deleted, only made inactive. Quotations, contracts, packages and VOs hold
   a SKU as text with no link back, so a deleted one left them naming a code that no longer exists (Jin Ni deleted one
   a quotation still used). Inactive keeps every document as it is and only stops the SKU being picked again.
   Houzs installs (no renovation Projects mode) keep their setup-phase delete of an unused SKU. */
import { renovationMode } from '../../services/renovation/customerProperty';

type Db = Parameters<typeof renovationMode>[0];

export const SKU_NEVER_DELETED = {
  error: 'sku_never_deleted',
  reason: 'A SKU cannot be deleted. Make it inactive instead: it stops showing for new quotations and orders, and every document that already uses it stays as it is.',
} as const;

/** True when this install keeps every SKU (renovation mode). A failed read refuses too: the answer that allows a delete
    must be read, not assumed. */
export async function skusAreNeverDeleted(env: { DB?: unknown } | undefined): Promise<boolean> {
  if (!env?.DB) return false;
  try {
    return await renovationMode(env.DB as Db);
  } catch {
    return true;
  }
}
