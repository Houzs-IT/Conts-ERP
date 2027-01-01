// A path as its page pattern, for the page timings (page-speed.ts): ids never leave the browser. The list follows the
// routes in App.tsx; add a new screen here to have it timed. Sign-in, password, AI app sign-in and guest booking
// addresses are left out on purpose; the supply chain screens time themselves (engine/frontend/src/conts/pageTiming.ts).
const PAGES = [
  '/', '/engine', '/notifications', '/portfolio', '/portfolio/owner-report', '/account', '/my-claims', '/settings',
  '/reservations/calendar', '/reservations/bookings', '/reservations/guests',
  '/operations/today', '/operations/cleaning', '/operations/workers', '/operations/cleaners', '/operations/maintenance',
  '/operations/housekeeping', '/operations/inspections', '/operations/tasks', '/hr/employees',
  '/properties', '/properties/units', '/properties/units/new', '/properties/units/:id', '/properties/access',
  '/properties/agent-to-let', '/properties/deductions', '/properties/scheduled-changes', '/properties/pass-keys', '/properties/settings',
  '/procurement/product-models', '/procurement/categories', '/procurement/payment-vouchers',
  '/sales/customers', '/sales/unbilled',
  '/transport/drivers', '/transport/vehicles', '/transport/3pl', '/transport/driver-leave', '/transport/zones',
  '/transport/residence-rules', '/transport/rate-cards', '/transport/fleet-health', '/transport/coverage',
  '/furniture/fabrics', '/accounting', '/channex/airbnb-return',
  '/finance/revenue', '/finance/payables', '/finance/utility-bills', '/finance/unit-pnl', '/finance/airbnb-reconciliation',
  '/finance/expenses', '/finance/statements', '/finance/statements/print', '/finance/statements/:id', '/finance/statements/:id/report',
  '/finance/payouts', '/finance/cleaning-pnl', '/finance/approvals',
  '/supply/finance/payables', '/supply/finance/utility-bills', '/supply/finance/unit-pnl', '/supply/finance/airbnb-reconciliation',
  '/supply/finance/approvals', '/supply/finance/cleaning-pnl', '/supply/it-support', '/supply/meetings', '/supply/my-claims',
  '/reports/yearly', '/reports/ygrr',
  '/projects/monitor', '/beta/home', '/beta/projects', '/beta/calendar',
  '/owners', '/owners/statements', '/owners/statements/:id', '/owners/payouts', '/owners/contracts', '/owners/banks',
  '/owners/close', '/owners/portal', '/owners/:id', '/owners/:id/portal',
  '/owner-b', '/owner-b/:id', '/owner-b/:id/portal', '/owner-b/sample/:id',
  '/performance', '/performance/showcase', '/performance/showcase/owner', '/performance/showcase-control',
  '/performance/analytics', '/performance/pricing', '/performance/reviews',
  '/communication/inbox', '/communication/automations',
  '/system/users', '/system/category-access', '/system/integrations', '/system/integrations/hostplatform',
  '/system/settings', '/system/settings/:section', '/system/audit', '/system/messages-not-sent', '/system/health', '/system/ai-connector',
  '/system/it-support', '/system/meetings',
  // Cleaners', technicians' and renovation staff's phone screens; owners have their own.
  '/portal/today', '/portal/clock', '/portal/me', '/portal/pay', '/portal/receipts', '/owner',
];

const EXACT = new Set(PAGES.filter(p => !p.includes(':')));
const WITH_ID = PAGES.filter(p => p.includes(':')).map(p => [p, new RegExp(`^${p.replace(/:\w+/g, '[^/]+')}$`)] as const);

/** null: a page that is not timed. */
export function pageOf(path: string): string | null {
  const clean = path.replace(/(?!^)\/+$/, '');
  if (EXACT.has(clean)) return clean;
  return WITH_ID.find(([, re]) => re.test(clean))?.[0] ?? null;
}
