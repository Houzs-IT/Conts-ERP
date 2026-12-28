import type { MoneyInOut } from "./receiptsAndPaymentsData";

/* October and November 2026 of a made-up company, as the backend answers them (conts/money-in-out.ts). */
export const MONEY: MoneyInOut = {
  from: "2026-10-01", to: "2026-11-30",
  parts: ["rental", "cleaning", "renovation", "company"],
  receipts: [
    { id: "in:customers", parent: null, depth: 1, kind: "category", label: "Customers" },
    { id: "in:customers/300-0001", parent: "in:customers", depth: 2, kind: "row", label: "300-0001 · CUSTOMERS" },
    { id: "in:tradingIncome", parent: null, depth: 1, kind: "category", label: "Trading income" },
    { id: "in:tradingIncome/550-0010", parent: "in:tradingIncome", depth: 2, kind: "row", label: "550-0010 · AIRBNB" },
    { id: "in:loans", parent: null, depth: 1, kind: "category", label: "Loans and related parties" },
    { id: "in:loans/460-0001", parent: "in:loans", depth: 2, kind: "row", label: "460-0001 · BANK LOAN" },
  ],
  payments: [
    { id: "out:costOfSales", parent: null, depth: 1, kind: "category", label: "Cost of sales" },
    { id: "out:costOfSales/materials", parent: "out:costOfSales", depth: 2, kind: "category", label: "Materials" },
    { id: "out:costOfSales/600-0001", parent: "out:costOfSales/materials", depth: 3, kind: "row", label: "600-0001 · TILES" },
    { id: "out:costOfSales/600-0002", parent: "out:costOfSales/materials", depth: 3, kind: "row", label: "600-0002 · PAINT" },
    { id: "out:expenses", parent: null, depth: 1, kind: "category", label: "Expenses" },
    { id: "out:expenses/651-0001", parent: "out:expenses", depth: 2, kind: "row", label: "651-0001 · CLEANING COSTS" },
    { id: "out:suppliers", parent: null, depth: 1, kind: "category", label: "Suppliers, not split by cost" },
    { id: "out:suppliers/400-0000", parent: "out:suppliers", depth: 2, kind: "row", label: "400-0000 · TRADE CREDITORS" },
  ],
  figures: {
    rental: { "2026-10": { "in:tradingIncome/550-0010": 80_000 }, "2026-11": { "in:tradingIncome/550-0010": 100_000 } },
    cleaning: { "2026-11": { "out:expenses/651-0001": 20_000 } },
    renovation: {
      "2026-10": { "out:suppliers/400-0000": 60_000 },
      "2026-11": { "in:customers/300-0001": 50_000, "out:costOfSales/600-0001": 30_000, "out:costOfSales/600-0002": 5_000 },
    },
    company: { "2026-10": { "in:loans/460-0001": 200_000 } },
  },
  loans: { in: "in:loans", out: "out:loans" },
  balances: { "2026-10": { openingSen: 10_000, closingSen: 230_000 }, "2026-11": { openingSen: 230_000, closingSen: 325_000 } },
  accounts: [
    { code: "310-0010", name: "BANK ONE", openingSen: 10_000, inSen: 430_000, outSen: 95_000, betweenSen: -30_000, closingSen: 315_000 },
    { code: "315-0000", name: "PETTY CASH", openingSen: 0, inSen: 0, outSen: 20_000, betweenSen: 30_000, closingSen: 10_000 },
  ],
  cardSen: 12_345,
};

/** One month of it, as the page asks for a month alone. */
export function monthOf(d: MoneyInOut, month: string): MoneyInOut {
  const { openingSen, closingSen } = d.balances[month]!;
  const figures = Object.fromEntries(Object.entries(d.figures).flatMap(([p, byMonth]) => (month in byMonth ? [[p, { [month]: byMonth[month]! }]] : [])));
  const booked = new Set(Object.values(figures).flatMap((byMonth) => Object.keys(byMonth[month]!)));
  const holds = (id: string): boolean => booked.has(id) || [...d.receipts, ...d.payments].some((r) => r.parent === id && holds(r.id));
  return {
    ...d, from: `${month}-01`, to: `${month}-30`, figures, balances: { [month]: { openingSen, closingSen } },
    receipts: d.receipts.filter((r) => holds(r.id)), payments: d.payments.filter((r) => holds(r.id)),
  };
}
