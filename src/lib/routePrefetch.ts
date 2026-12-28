import { prefetch, prefetchAs } from './useApi';
import { readDevice } from './deviceClass';
import { bookingsPath, guestsListPath } from './screenQueries';

const mytToday = (offsetDays = 0) => new Date(Date.now() + 8 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10);
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

interface Who { role?: string; access?: Record<string, string> }

export function prefetchScreen(pathname: string, search: string, who?: Who | null) {
  const q = new URLSearchParams(search);
  switch (pathname) {
    case '/': {
      prefetch('/dashboard/kpis');
      prefetch('/dashboard/trend?range=12m');
      prefetch('/dashboard/today');
      prefetch('/dashboard/exceptions');
      const portfolio = who?.role === 'management' ? 'full' : who?.access?.portfolio ?? 'none';
      if (portfolio !== 'none') { prefetch('/portfolio/performance'); prefetch('/dashboard/channels'); }
      return;
    }
    case '/reservations/calendar': {
      if (readDevice().cls === 'phone' || ['start', 'w', 'days', 'b'].some(k => q.get(k))) return;
      const from = plusDays(mytToday(), -2);
      prefetch(`/reservations/calendar?from=${from}&to=${plusDays(from, 30 - 1)}`);
      prefetch('/integrations');
      return;
    }
    case '/reservations/bookings':
      prefetch(bookingsPath(q));
      prefetch('/units');
      return;
    case '/reservations/guests':
      prefetch(guestsListPath(q));
      return;
    case '/operations/today':
      prefetch(`/operations/day?date=${mytToday()}`);
      return;
    case '/operations/cleaning':
      if (!q.get('tab') || q.get('tab') === 'board') {
        prefetch(`/housekeeping/board?date=${mytToday()}`);
        prefetch('/housekeeping/cleaners?active=1');
      }
      return;
    case '/operations/maintenance':
      prefetch('/maintenance/issues?view=open&limit=50');
      prefetch('/maintenance/issues');
      return;
    case '/owners':
      if (q.get('month') || q.get('view')) return;
      prefetch('/owners');
      prefetch('/contract-types');
      return;
    case '/portfolio/owner-report':
      if (q.get('month')) return;
      prefetch(`/portfolio/owner-report?month=${mytToday().slice(0, 7)}`);
      return;
  }
  const unit = /^\/properties\/units(?:\/([^/]+))?$/.exec(pathname);
  if (unit && unit[1] !== 'new') {
    prefetch('/properties');
    prefetch('/units');
    prefetch('/contract-types');
    if (q.get('view') === 'list') return;
    if (unit[1]) {
      let id = unit[1];
      try { id = decodeURIComponent(decodeURIComponent(id)); } catch { return; }
      prefetch(`/units/detail?unitId=${encodeURIComponent(id)}`);
    } else {
      prefetchAs<{ unit?: { id?: string } }>('/units/detail?first=1', '/units/detail?unitId=',
        r => (r.unit?.id ? `/units/detail?unitId=${encodeURIComponent(r.unit.id)}` : null));
    }
  }
}
