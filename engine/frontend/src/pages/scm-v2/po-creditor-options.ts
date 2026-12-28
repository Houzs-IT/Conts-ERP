export function creditorIdsForLines(
  supplierIdsPerItem: ReadonlyArray<readonly string[]> | null,
  selectedSupplierId: string,
): ReadonlySet<string> | null {
  const boundItems = (supplierIdsPerItem ?? []).filter((supplierIds) => supplierIds.length > 0);
  if (boundItems.length === 0) return null;
  const [firstItem, ...otherItems] = boundItems;
  const sharedIds = new Set(firstItem.filter((supplierId) => otherItems.every((supplierIds) => supplierIds.includes(supplierId))));
  if (selectedSupplierId) sharedIds.add(selectedSupplierId);
  return sharedIds;
}
