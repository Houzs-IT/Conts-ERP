import type { MoneyFigure, MoneyInOut, MoneyPart, MoneyRow } from "./receiptsAndPaymentsData";

/* Money out is below zero. */
const figure = (part: MoneyPart, month: string, row: string, sen: number, ...names: string[]): MoneyFigure =>
  ({ part, month, side: sen < 0 ? "out" : "in", row, names, sen });
/* Renovation's say whose they are. */
const reno = (brand: MoneyFigure["brand"], month: string, ...of: [row: string, sen: number, ...names: string[]]): MoneyFigure => ({ ...figure("renovation", month, ...of), brand });
/* A row is under the one its id begins with; a running total is under none. */
const row = (id: string, label: string, kind: MoneyRow["kind"] = "category"): MoneyRow => {
  const above = id.split("/").slice(0, -1);
  return { id, parent: above.length > 0 ? above.join("/") : null, depth: kind === "total" ? 0 : above.length + 1, kind, label };
};

/* October and November 2026 of a made-up company, as the backend answers them (conts/money-in-out.ts). */
export const MONEY: MoneyInOut = {
  from: "2026-10-01", to: "2026-11-30", months: ["2026-10", "2026-11"],
  parts: ["rental", "cleaning", "renovation", "company"],
  rows: [
    row("revenue", "Revenue"),
    row("revenue/airbnb", "Airbnb income"),
    row("revenue/airbnb/550-0010", "550-0010 · AIRBNB", "row"),
    row("revenue/renovation", "Renovation income"),
    row("revenue/renovation/300-0001", "300-0001 · CUSTOMERS", "row"),
    row("cost", "Less: Cost of sales"),
    row("cost/renovation", "Renovation cost"),
    row("cost/renovation/fixture", "Fixture"),
    row("cost/renovation/fixture/601-0010", "601-0010 · TILES", "row"),
    row("cost/renovation/fixture/601-0020", "601-0020 · PAINT", "row"),
    row("cost/renovation/400-0000", "400-0000 · TRADE CREDITORS", "row"),
    row("cost/cleaning", "Cleaning cost"),
    row("cost/cleaning/670-0010", "670-0010 · CLEANING COSTS", "row"),
    row("sum:gross", "Gross profit", "total"),
    row("salary", "Less: Fixed salary"),
    row("salary/901-S001", "901-S001 · STAFF SALARIES", "row"),
    row("sum:after-staff", "Profit after staff cost", "total"),
    row("sum:before-directors", "Net profit before directors", "total"),
    row("sum:operating", "Net cash from operating", "total"),
    row("sum:before-loans", "Net cash change before loans", "total"),
    row("loans-in", "Add: Loans and related parties"),
    row("loans-in/460-0001", "460-0001 · BANK LOAN", "row"),
    row("sum:net", "Receipts less payments", "total"),
  ],
  figures: [
    figure("rental", "2026-10", "revenue/airbnb/550-0010", 50_000, "TOWER A-1"),
    figure("rental", "2026-10", "revenue/airbnb/550-0010", 25_000, "TOWER A-2"),
    figure("rental", "2026-10", "revenue/airbnb/550-0010", 5_000, "GARDEN 1-2"),
    figure("rental", "2026-11", "revenue/airbnb/550-0010", 30_000, "TOWER A-1"),
    figure("rental", "2026-11", "revenue/airbnb/550-0010", 60_000, "TOWER A-2"),
    figure("rental", "2026-11", "revenue/airbnb/550-0010", 10_000, "GARDEN 1-2"),
    figure("cleaning", "2026-11", "cost/cleaning/670-0010", -12_000, "MR THREE"),
    figure("cleaning", "2026-11", "salary/901-S001", -8_000, "MR THREE"),
    reno("dreamcrafter", "2026-10", "cost/renovation/400-0000", -10_000, "SUPPLIER TWO", "HOUSE SEVEN"),
    reno("theconts", "2026-10", "cost/renovation/400-0000", -20_000, "SUPPLIER ONE", "HOUSE EIGHT"),
    reno("dreamcrafter", "2026-10", "cost/renovation/400-0000", -30_000, "SUPPLIER ONE", "HOUSE SEVEN"),
    reno("dreamcrafter", "2026-11", "revenue/renovation/300-0001", 50_000, "MR ONE", "HOUSE SEVEN"),
    reno("dreamcrafter", "2026-11", "cost/renovation/fixture/601-0010", -30_000, "HOUSE SEVEN"),
    reno("theconts", "2026-11", "cost/renovation/fixture/601-0020", -5_000, "HOUSE EIGHT"),
    figure("company", "2026-10", "loans-in/460-0001", 200_000, "BANK TWO"),
  ],
  revenue: "revenue", loans: ["loans-in", "loans-out"], beforeLoans: "sum:before-loans", net: "sum:net",
  buildings: { "TOWER A-1": "TOWER", "TOWER A-2": "TOWER", "GARDEN 1-2": "GARDEN", "GARDEN 1-3": "GARDEN" },
  accounts: [
    { code: "310-0010", name: "BANK ONE", months: {
      "2026-10": { openingSen: 9_500, inSen: 280_000, outSen: 60_000, betweenSen: -9_500, closingSen: 220_000 },
      "2026-11": { openingSen: 220_000, inSen: 150_000, outSen: 35_000, betweenSen: -20_000, closingSen: 315_000 },
    } },
    { code: "315-0000", name: "PETTY CASH", months: {
      "2026-10": { openingSen: 0, inSen: 0, outSen: 0, betweenSen: 10_000, closingSen: 10_000 },
      "2026-11": { openingSen: 10_000, inSen: 0, outSen: 20_000, betweenSen: 20_000, closingSen: 10_000 },
    } },
    { code: "316-0000", name: "OLD CASH", months: {
      "2026-10": { openingSen: 500, inSen: 0, outSen: 0, betweenSen: -500, closingSen: 0 },
      "2026-11": { openingSen: 0, inSen: 0, outSen: 0, betweenSen: 0, closingSen: 0 },
    } },
  ],
  cardSen: 12_345,
  autocount: ["2026-10"],
  untyped: null,
};

const typed = (type: MoneyFigure["type"], ...of: Parameters<typeof figure>): MoneyFigure => ({ ...figure(...of), type });
/* Rental's own statement of the same months, with figures of its own: TOWER A-1 went from a long-term contract to profit
   sharing in November, and GARDEN 1-2 has no contract. */
export const RENTAL_MONEY: MoneyInOut = {
  ...MONEY,
  rows: [
    row("income", "Income"),
    row("income/550-0010", "550-0010 · AIRBNB", "row"),
    row("deductions", "Less: Deductions"),
    row("deductions/utilities", "Utilities"),
    row("deductions/utilities/420-0010", "420-0010 · ELECTRICITY", "row"),
    row("sum:net-income", "Net income", "total"),
    row("owners", "Less: Owners' part"),
    row("owners/651-0000", "651-0000 · LONG TERM RENTAL", "row"),
    row("owners/652-0000", "652-0000 · PROFIT SHARING", "row"),
    row("sum:operator", "Operator income", "total"),
    row("expenses", "Less: Expenses"),
    row("expenses/running", "Non-operating expense"),
    row("expenses/running/900-W002", "900-W002 · SOFTWARE", "row"),
    row("sum:operating", "Net cash from operating", "total"),
    row("sum:before-loans", "Net cash change before loans", "total"),
    row("sum:net", "Receipts less payments", "total"),
  ],
  figures: [
    typed("lt", "rental", "2026-10", "income/550-0010", 50_000, "TOWER A-1"),
    typed("ps", "rental", "2026-10", "income/550-0010", 25_000, "TOWER A-2"),
    typed("ps", "rental", "2026-11", "income/550-0010", 30_000, "TOWER A-1"),
    typed("ps", "rental", "2026-11", "income/550-0010", 20_000, "TOWER A-2"),
    typed("none", "rental", "2026-11", "income/550-0010", 40_000, "GARDEN 1-2"),
    typed("ps", "rental", "2026-11", "deductions/utilities/420-0010", -6_000, "TOWER A-2"),
    typed("lt", "rental", "2026-10", "owners/651-0000", -45_000, "TOWER A-1"),
    typed("ps", "rental", "2026-11", "owners/652-0000", -35_000, "TOWER A-1"),
    typed("noUnit", "rental", "2026-11", "expenses/running/900-W002", -4_000, "SUPPLIER FIVE"),
  ],
  revenue: "income",
};
