// Conts only (not part of Houzs's code): a month as the finance reports write it, YYYY-MM.
/** This month in Malaysia. */
export const thisMonth = (): string => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7);
/** The month `by` months from one. */
export const shiftMonth = (m: string, by: number): string => {
  const n = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};
/** November 2026. */
export const monthName = (m: string): string =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-MY", { month: "long", year: "numeric", timeZone: "UTC" });
