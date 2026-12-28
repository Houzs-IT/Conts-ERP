// What one MRP card says on a phone, and the order the cards come in.
import type { MrpLine } from '../../vendor/scm/lib/mrp-queries';
import { fmtDate } from '../../vendor/shared/format';
import type { ModelGroup } from './mrp-model-pipeline';

export type MrpCardTone = 'short' | 'late' | 'ok';

export const linesOfGroup = (g: ModelGroup): MrpLine[] => g.variants.flatMap((v) => v.lines);

export const isShortLine = (l: MrpLine): boolean => l.source === 'shortage' && l.shortageQty > 0 && Boolean(l.soItemId);

const earliest = (values: Array<string | null>): string | null =>
  values.filter((v): v is string => Boolean(v)).sort()[0] ?? null;

export function mrpCardState(g: ModelGroup): { text: string; tone: MrpCardTone } {
  if (g.shortage > 0) return { text: `Short ${g.shortage}`, tone: 'short' };
  const onOrder = linesOfGroup(g).filter((l) => l.source === 'po');
  if (onOrder.length === 0) return { text: 'In stock', tone: 'ok' };
  const late = onOrder.some((l) => l.poEta && l.deliveryDate && l.poEta.slice(0, 10) > l.deliveryDate.slice(0, 10));
  const arrives = onOrder.map((l) => l.poEta).filter((v): v is string => Boolean(v)).sort().at(-1);
  return { text: arrives ? `On order, arrives ${fmtDate(arrives)}` : 'On order, no arrival date', tone: late || !arrives ? 'late' : 'ok' };
}

export function mrpCardDates(g: ModelGroup, today: string) {
  const lines = linesOfGroup(g);
  const orderBy = earliest(lines.filter(isShortLine).map((l) => l.orderByDate));
  return {
    delivery: earliest(lines.map((l) => l.deliveryDate)),
    orders: [...new Set(lines.map((l) => l.soDocNo))],
    orderBy,
    orderByPast: orderBy !== null && orderBy.slice(0, 10) < today,
  };
}

/** Short rows first, then the earliest delivery date; a row with no date goes last. */
export function mrpPhoneOrder(groups: readonly ModelGroup[]): ModelGroup[] {
  const key = (g: ModelGroup) => earliest(linesOfGroup(g).map((l) => l.deliveryDate)) ?? '9999';
  return [...groups].sort((a, b) => Number(b.shortage > 0) - Number(a.shortage > 0) || key(a).localeCompare(key(b)));
}

/** The supplier a short line will be ordered from, by name. */
function supplierNameOf(sku: ModelGroup['variants'][number], l: MrpLine, chosen: Record<string, string>): string | null {
  const id = (chosen[l.soItemId] as string | undefined) ?? l.plannedSupplier?.supplierId
    ?? (sku.suppliers.find((s) => s.isMain) ?? sku.suppliers.at(0))?.supplierId;
  if (!id) return null;
  return sku.suppliers.find((s) => s.supplierId === id)?.name
    ?? (l.plannedSupplier?.supplierId === id ? l.plannedSupplier.name : 'Supplier picked');
}

export function mrpSupplierText(g: ModelGroup, chosen: Record<string, string>): string {
  const short = g.variants.flatMap((sku) => sku.lines.filter(isShortLine).map((l) => supplierNameOf(sku, l, chosen)));
  if (short.some((n) => n === null)) return 'No supplier set up';
  const names = short.length > 0
    ? short
    : linesOfGroup(g).map((l) => (l.source === 'po' ? l.poSupplierName : null));
  const distinct = [...new Set(names.filter((n): n is string => Boolean(n)))];
  return distinct.length > 2 ? `${distinct.length} suppliers` : distinct.join(', ');
}

/** The tab a phone opens on: the one shown if it has something to order, else the first that has. */
export function mrpFirstTab(tabs: ReadonlyArray<{ value: string; toOrder: number }>, shown: string): string {
  if (tabs.some((t) => t.value === shown && t.toOrder > 0)) return shown;
  return tabs.find((t) => t.toOrder > 0)?.value ?? shown;
}
