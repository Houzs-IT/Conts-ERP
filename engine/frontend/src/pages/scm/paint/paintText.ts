export const litreText = (litres: number): string => String(Math.round(litres * 100) / 100);

export function unpricedText(tins: readonly { litres: number; isPriced: boolean }[]): string {
  const sizes = tins.filter((tin) => !tin.isPriced).map((tin) => `${tin.litres}L`);
  const last = sizes.at(-1);
  if (last === undefined) return '';
  if (sizes.length === tins.length) return 'No supplier price yet, so the cheapest tins cannot be suggested. Type the tins yourself.';
  if (sizes.length === 1) return `${last} has no supplier price, so it is left out of the suggestion.`;
  return `${sizes.slice(0, -1).join(', ')} and ${last} have no supplier price, so they are left out of the suggestion.`;
}

export const WHOLE_TINS_ONLY = 'Type whole tins only.';
