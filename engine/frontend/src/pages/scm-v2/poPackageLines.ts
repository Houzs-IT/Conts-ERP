const isProductLine = (kind: string): boolean => kind === 'ITEM' || kind === 'CHILD';

export function packageLinesForSupplier<Binding extends { item_code: string }>(
  packageLines: ReadonlyArray<{ kind: string; itemCode: string | null; qty: number }>,
  supplierBindings: readonly Binding[],
): { picks: Array<{ binding: Binding; qty: number }>; skippedCodes: string[] } {
  const picks: Array<{ binding: Binding; qty: number }> = [];
  const skippedCodes: string[] = [];
  for (const line of packageLines) {
    if (!isProductLine(line.kind) || !line.itemCode) continue;
    const binding = supplierBindings.find((b) => b.item_code === line.itemCode);
    if (binding) picks.push({ binding, qty: line.qty });
    else skippedCodes.push(line.itemCode);
  }
  return { picks, skippedCodes };
}
