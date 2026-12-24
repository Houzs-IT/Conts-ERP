export const OVERDUE_CLASS = "font-semibold text-err";
export const OWING_CLASS = "font-semibold text-warning-text";

export function todayIso(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}

export function isPastDue(date: string | null | undefined, open: boolean, today: string = todayIso()): boolean {
  return open && !!date && date.slice(0, 10) < today;
}

export function isDeliveredOwing(balanceSen: number | null | undefined, deliveryState: string | null | undefined): boolean {
  return deliveryState === "full" && (balanceSen ?? 0) > 0;
}
