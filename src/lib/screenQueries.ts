export const BOOKING_SEARCH_PARAMS = ['q', 'ref', 'guest', 'unit', 'channel', 'stay', 'gross', 'status'];
export const BOOKING_FILTER_PARAMS = ['ch', 'building', 'country', 'from', 'to', 'cancelledFrom', 'cancelledTo', 'grossMin', 'grossMax', 'nightsMin', 'nightsMax'];
export const BOOKING_API_PARAMS = ['view', 'todo', 'sort', 'page', 'size', ...BOOKING_SEARCH_PARAMS, ...BOOKING_FILTER_PARAMS];

export function bookingsPath(params: URLSearchParams): string {
  const p = new URLSearchParams();
  for (const k of BOOKING_API_PARAMS) { const v = params.get(k); if (v) p.set(k, v); }
  const q = p.toString();
  return `/reservations${q ? `?${q}` : ''}`;
}

export function guestsListPath(params: URLSearchParams): string {
  const p = new URLSearchParams();
  for (const k of ['q', 'filter', 'country', 'page', 'size']) { const v = params.get(k); if (v) p.set(k, v); }
  p.set('sort', params.get('sort') ?? 'recent');
  return `/guests?${p.toString()}`;
}
