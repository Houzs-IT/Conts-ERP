import type { SofaPriceTier } from './sofa-combo-pricing';

export function normalizeSofaTier(raw: unknown): SofaPriceTier | null {
  if (raw == null) return null;
  const s = String(raw).trim().toUpperCase().replace(/[\s_-]+/g, '');
  if (s === 'PRICE1' || s === 'P1' || s === '1') return 'PRICE_1';
  if (s === 'PRICE2' || s === 'P2' || s === '2') return 'PRICE_2';
  if (s === 'PRICE3' || s === 'P3' || s === '3') return 'PRICE_3';
  return null;
}
