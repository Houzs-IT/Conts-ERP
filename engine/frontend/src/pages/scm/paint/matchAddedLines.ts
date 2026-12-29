export interface OrderLineRow { id: string; item_code: string; qty: number; remark?: string | null; room?: string | null }
export interface AddedLine { key: string; itemCode: string; qty: number; remark: string; room: string }

const sameText = (left: string | null | undefined, right: string | null | undefined): boolean => (left ?? '').trim() === (right ?? '').trim();

function likeness(added: AddedLine, saved: OrderLineRow): number {
  return (sameText(added.room, saved.room) ? 4 : 0) + (sameText(added.remark, saved.remark) ? 2 : 0) + (added.qty === Number(saved.qty) ? 1 : 0);
}

export function matchAddedLines(addedLines: readonly AddedLine[], newRows: readonly OrderLineRow[]): Map<string, string | null> {
  const candidates = addedLines
    .flatMap((added) => newRows.filter((saved) => sameText(saved.item_code, added.itemCode)).map((saved) => ({ added, saved, score: likeness(added, saved) })))
    .sort((left, right) => right.score - left.score);
  const savedIdOf = new Map<string, string | null>(addedLines.map(({ key }) => [key, null]));
  const takenIds = new Set<string>();
  for (const { added, saved } of candidates) {
    if (savedIdOf.get(added.key) !== null || takenIds.has(saved.id)) continue;
    savedIdOf.set(added.key, saved.id);
    takenIds.add(saved.id);
  }
  return savedIdOf;
}
