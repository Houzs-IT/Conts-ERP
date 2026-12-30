/** One live PO line that was raised for a sales order line, with the item code each of the two carries. */
export type PoLineCodes = { poCode: string | null | undefined; soCode: string | null | undefined };

/**
 * The codes a plan limited to `codes` must also plan to give them the whole company's figures.
 *
 * A PO line of one code can belong to a sales line of another (an order changed after its PO was raised). Whether such a
 * line is free supply is decided by the sales line and by both products, so the two codes are planned together, and so on
 * along every further link until none leads out of the set.
 */
export function codesLinkedByPoLines(codes: readonly string[], links: readonly PoLineCodes[]): string[] {
  const linkedTo = new Map<string, Set<string>>();
  const join = (a: string, b: string): void => { linkedTo.set(a, (linkedTo.get(a) ?? new Set<string>()).add(b)); };
  for (const { poCode, soCode } of links) {
    if (!poCode || !soCode || poCode === soCode) continue;
    join(poCode, soCode);
    join(soCode, poCode);
  }
  const asked = new Set(codes);
  const planned = new Set(codes);
  // A Set hands out what is added to it during the walk, so this follows each new code's own links too.
  for (const code of planned) for (const other of linkedTo.get(code) ?? []) planned.add(other);
  return [...planned].filter((code) => !asked.has(code));
}
