import { isMfgProductCategory } from './product-categories';

export function categorySwapAllowed(from: string | null | undefined, to: string | null | undefined, liveGroups: readonly string[] = []): boolean {
  const a = String(from ?? '').toUpperCase();
  const b = String(to ?? '').toUpperCase();
  return a !== b && (isMfgProductCategory(b) || liveGroups.includes(b));
}
