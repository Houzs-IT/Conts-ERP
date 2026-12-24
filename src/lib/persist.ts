import { useLayoutEffect } from 'react';
import { useApi } from './useApi';
import { ApiFailure, notifyFailure } from './api';

export function persist(request: Promise<unknown>, opts: { reload: () => void; ok?: () => void }) {
  request.then(() => opts.ok?.(), failed).finally(opts.reload);
}

function failed(e: unknown) {
  const field = e instanceof ApiFailure && e.code === 'VALIDATION' && e.fields ? Object.values(e.fields)[0] : undefined;
  notifyFailure(field && e instanceof ApiFailure ? new ApiFailure(e.status, e.code, field, e.fields) : e);
}

export function useResetOnReload(data: unknown, reset: () => void) {
  useLayoutEffect(reset, [data]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function useRecord<T>(resource: string, id: string | null | undefined) {
  const real = !!id && !id.includes('-new-');
  const q = useApi<{ data: T }>(real ? `/${resource}/${id}` : null);
  return { record: q.data?.data ?? null, loading: real && q.loading && !q.data, error: real ? q.error : null, reload: q.reload };
}
