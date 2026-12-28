// Conts only: which of this app's screens are The Conts's Finance screens (the ledger screens Property OS lists
// under Finance, LEDGER_SCREENS in src/lib/scmEngine.ts). Inside Property OS these sit on the plain canvas the rest
// of The Conts uses (the stone canvas, finance, 4 Dec 2026), not the Dream Crafter page; embed.css keys off
// data-conts-area="finance" on <html>. financeScreens.test.ts keeps this list in step with the menu.
// Branding (/settings?tab=branding) is left out: Settings is shared with every other area.
export const FINANCE_ENGINE_PATHS: readonly string[] = [
  "/scm/accounting",
  "/scm/ai-usage",
  "/scm/ap-invoices",
  "/scm/bank-recon",
  "/scm/chart-of-accounts",
  "/scm/commission",
  "/scm/credit-notes",
  "/scm/daily-bank",
  "/scm/debtors",
  "/scm/department-spend",
  "/scm/deposit-invoices",
  "/scm/einvoice",
  "/scm/finance",
  "/scm/ledger-setup",
  "/scm/limit-requests",
  "/scm/maintenance-spend",
  "/scm/merchant-recon",
  "/scm/official-receipts",
  "/scm/other-debtors",
  "/scm/outstanding",
  "/scm/party-ledger",
  "/scm/payment-listing",
  "/scm/payment-requests",
  "/scm/payment-vouchers",
  "/scm/petty-cash",
  "/scm/pnl",
  "/scm/receipts",
  "/scm/receipts-and-payments",
  "/scm/reno-projects",
  "/scm/rental-unit-costs",
  "/scm/settlement-setup",
  "/scm/staff-banks",
  "/scm/staff-emails",
  "/scm/unbilled-deliveries",
  "/scm/unmatched-payments",
];

/** A Finance screen: one of the paths above, or a record under one (/scm/receipts/123). */
export function isFinanceScreen(pathname: string): boolean {
  return FINANCE_ENGINE_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
