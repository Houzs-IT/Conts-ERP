/* A shipped delivery order's line keeps the product and spec it shipped as (ported from Houzs #5597).
   Spec = the item code and everything in the variant key (fabric, size, gap, divan / leg / total height, specials).
   Changing it after the stock left moves the units into another stock bucket while the goods on the lorry stay the
   same. Quantity, price, remarks and dates stay editable.
   ONE file, mirrored: backend/src/scm/shared/do-spec-lock.ts and frontend/src/vendor/shared/do-spec-lock.ts. */
import { DO_SHIPPED_STATES } from './do-shipped-states';

export const DO_SPEC_LOCKED_MESSAGE =
  'This delivery order has shipped, so its product and spec cannot change. To change them, return the goods with a Delivery Return and add a new line.';

/** True once the DO has moved stock: its lines' product and spec are locked. */
export function doSpecLocked(status: string | null | undefined): boolean {
  const s = String(status ?? '').trim().toUpperCase();
  return (DO_SHIPPED_STATES as readonly string[]).includes(s);
}
