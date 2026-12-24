export const SO_UNDELIVERABLE_STATUSES = ['DRAFT', 'CANCELLED', 'ON_HOLD', 'CLOSED'] as const;

export function soCanRaiseDo(
  status: string | null | undefined,
  onHold: boolean | null,
): boolean {
  if (onHold === true) return false;
  const s = String(status ?? '').toUpperCase();
  return !(SO_UNDELIVERABLE_STATUSES as readonly string[]).includes(s);
}

export type SoUndeliverableStatus = (typeof SO_UNDELIVERABLE_STATUSES)[number];

export const SO_DELIVERED_OR_BEYOND: ReadonlySet<string> = new Set(['DELIVERED', 'INVOICED', 'CLOSED']);
export const SO_NOT_AN_ORDER: ReadonlySet<string> = new Set(['DRAFT', 'CANCELLED']);
