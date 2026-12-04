const isProductLine = (kind: string): boolean => kind === 'ITEM' || kind === 'CHILD';

const ITEMS_NAMED_IN_TEXT = 8;

export interface PackageItem { itemCode: string; description: string; qty: number }

type PackageLineInput = { kind: string; itemCode: string | null; description: string; qty: number };

const packageItemOf = (itemCode: string, line: PackageLineInput): PackageItem =>
  ({ itemCode, description: line.description.trim() || itemCode, qty: line.qty });

export function packageLinesForSupplier<Binding extends { item_code: string }>(
  packageLines: readonly PackageLineInput[],
  supplierBindings: readonly Binding[],
): { picks: Array<{ binding: Binding; qty: number }>; skipped: PackageItem[] } {
  const picks: Array<{ binding: Binding; qty: number }> = [];
  const skipped: PackageItem[] = [];
  for (const line of packageLines) {
    if (!isProductLine(line.kind) || !line.itemCode) continue;
    const binding = supplierBindings.find((b) => b.item_code === line.itemCode);
    if (binding) picks.push({ binding, qty: line.qty });
    else skipped.push(packageItemOf(line.itemCode, line));
  }
  return { picks, skipped };
}

export function describePackageItems(items: readonly PackageItem[]): string {
  const named = items.slice(0, ITEMS_NAMED_IN_TEXT)
    .map((packageItem) => `${packageItem.description} (${packageItem.itemCode})${packageItem.qty > 1 ? ` x${packageItem.qty}` : ''}`);
  const moreCount = items.length - named.length;
  return named.join(', ') + (moreCount > 0 ? ` and ${moreCount} more` : '');
}

export interface PackageSupplierGroup {
  supplierId: string | null;
  items: PackageItem[];
}

export function groupPackageLinesByMainSupplier(
  packageLines: ReadonlyArray<PackageLineInput & { supplierId: string | null }>,
): PackageSupplierGroup[] {
  const groups = new Map<string | null, PackageSupplierGroup>();
  for (const line of packageLines) {
    if (!isProductLine(line.kind) || !line.itemCode) continue;
    const group = groups.get(line.supplierId) ?? { supplierId: line.supplierId, items: [] };
    group.items.push(packageItemOf(line.itemCode, line));
    groups.set(line.supplierId, group);
  }
  return [...groups.values()].sort((left, right) =>
    Number(left.supplierId === null) - Number(right.supplierId === null) || right.items.length - left.items.length);
}
