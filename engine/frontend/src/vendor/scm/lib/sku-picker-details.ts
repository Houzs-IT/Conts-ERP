import { fmtMoneySen } from '@2990s/shared';
import type { MfgProductRow } from './mfg-products-queries';

/** What the picker's "!" shows on hover: code, unit, selling price and suppliers. No cost: it only reaches cost viewers. */
export function pickerDetails(p: Pick<MfgProductRow, 'code' | 'name' | 'uom' | 'sell_price_sen' | 'mainSupplierName' | 'supplierCount'>): string {
  const others = (p.supplierCount ?? 0) - (p.mainSupplierName ? 1 : 0);
  return [
    p.name,
    `Code: ${p.code}`,
    p.uom ? `Unit: ${p.uom}` : null,
    `Selling price: ${typeof p.sell_price_sen === 'number' && p.sell_price_sen > 0 ? fmtMoneySen(p.sell_price_sen, 'MYR') : 'not set'}`,
    `Main supplier: ${p.mainSupplierName ?? 'none yet'}${others > 0 ? ` (+${others} other${others === 1 ? '' : 's'})` : ''}`,
  ].filter(Boolean).join('\n');
}
