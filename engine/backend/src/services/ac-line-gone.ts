export type AcLineGoneReason = 'deleted' | 'cancelled';

export interface AcRetiredLine {
  DtlKey: number;
  ItemCode: string;
  Desc2?: string | null;
  Gone?: AcLineGoneReason;
}

export function rebuildNeededForLineSetChange(
  anyLineAdded: boolean,
  anyLineDeleted: boolean,
): boolean {
  return anyLineAdded || anyLineDeleted;
}

const ERP_OWNS_THE_LINES: ReadonlySet<string> = new Set(['SO', 'PO']);

/** Whether a rebuild is permissible AT ALL for this document.
 *
 *  Two independent reasons to refuse, and both are absolute: the document was
 *  built by conversion (above), or something downstream holds its keys —
 *  `rebuildBlocked` names a sales order with a purchase order raised from it,
 *  whose `PODTL.FromSODtlKey` links would be voided by reissuing them
 *  (scm/lib/so-po-raised.ts, docs/bugs/0609).
 *
 *  An explicit `rebuild: true` from a caller does NOT override either. A caller
 *  asking is a preference; these two are facts about the account book.
 */
export function erpLineIdsOf(
  sourceIndexes: readonly number[],
  lines: ReadonlyArray<{ id?: unknown }>,
): string[] {
  return sourceIndexes
    .map((ix) => lines[ix]?.id)
    .filter((v): v is string => typeof v === 'string' && v.length > 0);
}

export function rebuildAllowed(
  opts: { rebuildBlocked?: string },
  docType: string,
): boolean {
  if (opts.rebuildBlocked) return false;
  return ERP_OWNS_THE_LINES.has(String(docType).toUpperCase());
}

export function shouldRebuild(
  opts: { newLineIds?: ReadonlySet<string>; rebuild?: boolean; rebuildBlocked?: string },
  docType: string,
  retired: readonly AcRetiredLine[],
): boolean {
  if (!rebuildAllowed(opts, docType)) return false;
  if (opts.rebuild) return true;
  return rebuildNeededForLineSetChange(
    (opts.newLineIds?.size ?? 0) > 0,
    retired.some((r) => r.Gone === 'deleted'),
  );
}
