import type { ComboOption } from '../components/SearchCombo';

export const KEEP_CURRENT = '__current__';

export type CrewMasterItem = { id: string; label: string; group?: string };

export function crewComboOptions(items: CrewMasterItem[], currentLabel: string | null): ComboOption[] {
  const out: ComboOption[] = [{ value: '', label: '— none —' }];
  const label = (currentLabel ?? '').trim();
  if (label && !items.some((it) => it.label === label)) out.push({ value: KEEP_CURRENT, label });
  for (const it of items) out.push({ value: it.id, label: it.label, group: it.group });
  return out;
}

export function crewComboValue(items: CrewMasterItem[], currentLabel: string | null): string {
  const label = (currentLabel ?? '').trim();
  if (!label) return '';
  return items.find((it) => it.label === label)?.id ?? KEEP_CURRENT;
}

export function latestDoId(deliveryOrders: ReadonlyArray<{ id: string }>): string | null {
  return deliveryOrders.length > 0 ? deliveryOrders[deliveryOrders.length - 1]!.id : null;
}
