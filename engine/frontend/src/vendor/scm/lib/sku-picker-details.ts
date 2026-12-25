import { fmtMoneySen } from '@2990s/shared';
import type { MfgProductRow } from './mfg-products-queries';

/** What the sales picker's "!" shows on hover: code, unit and selling price. No cost and no supplier: sales documents go to customers, buying stays with purchasing (owner, 25 Dec 2026). */
export function pickerDetails(p: Pick<MfgProductRow, 'code' | 'name' | 'uom' | 'sell_price_sen'>): string {
  return [
    p.name,
    `Code: ${p.code}`,
    p.uom ? `Unit: ${p.uom}` : null,
    `Selling price: ${typeof p.sell_price_sen === 'number' && p.sell_price_sen > 0 ? fmtMoneySen(p.sell_price_sen, 'MYR') : 'not set'}`,
  ].filter(Boolean).join('\n');
}
