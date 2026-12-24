import type { MfgProductRow } from './mfg-products-queries';

export function suffixForSku(p: Pick<MfgProductRow, 'code' | 'category' | 'size_code'>): string {
  if (p.category === 'ACCESSORY' || p.category === 'SERVICE') return '';

  if ((p.category === 'BEDFRAME' || p.category === 'MATTRESS') && p.size_code) {
    return p.size_code.trim();
  }

  const code = p.code ?? '';
  const dashAt = code.indexOf('-');
  if (dashAt < 0) return '';
  return code.slice(dashAt + 1).trim();
}

export function composeSupplierSku(
  baseCode: string,
  p: Pick<MfgProductRow, 'code' | 'category' | 'size_code'>,
): string {
  const base = baseCode.trim();
  if (!base) return '';
  const suffix = suffixForSku(p);
  if (!suffix) return base;
  return `${base}-${suffix}`;
}

export function looksAmbiguous(supplierSku: string | null | undefined): boolean {
  if (!supplierSku) return false;
  return !supplierSku.includes('-');
}
