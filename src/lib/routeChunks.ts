const CHUNKS: Record<string, () => Promise<unknown>> = {
  '/': () => import('../pages/DashboardPage'),
  '/reservations/calendar': () => import('../pages/CalendarPage'),
  '/reservations/bookings': () => import('../pages/BookingsPage'),
  '/reservations/guests': () => import('../pages/GuestsPage'),
  '/operations/today': () => import('../pages/OperationsTodayPage'),
  '/operations/cleaning': () => import('../pages/CleaningPage'),
  '/operations/maintenance': () => import('../pages/MaintenancePage'),
  '/properties/units': () => import('../pages/UnitsPage'),
  '/properties/pass-keys': () => import('../pages/PassKeysPage'),
  '/owners': () => import('../pages/OwnersPage'),
  '/owners/statements': () => import('../pages/StatementsPage'),
  '/owners/payouts': () => import('../pages/PayoutsPage'),
  '/owners/contracts': () => import('../pages/ContractsPage'),
  '/portfolio/owner-report': () => import('../pages/OwnerOverallReportPage'),
  '/reports/yearly': () => import('../pages/YearlyReportPage'),
  '/reports/ygrr': () => import('../pages/YgrrReportPage'),
};

const asked = new Set<string>();

export function preloadRoute(path: string | undefined) {
  if (!path) return;
  const key = path.split('?')[0];
  const load = CHUNKS[key];
  if (!load || asked.has(key)) return;
  asked.add(key);
  load().catch(() => asked.delete(key));
}
