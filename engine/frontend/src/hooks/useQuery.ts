import { useQuery as useTanstackQuery, keepPreviousData } from "@tanstack/react-query";

export interface QueryState<T> {
  data: T | null;
  loading: boolean;
  fetching: boolean;
  placeholder: boolean;
  error: string | null;
  reload: () => void;
}

export interface UseQueryOptions<T = unknown> {
  refetchOnMount?: boolean | "always";
  staleTime?: number;
  initialData?: () => T | undefined;
  initialDataUpdatedAt?: () => number | undefined;
  keepPreviousData?: boolean;
  enabled?: boolean;
}

export type UseQueryKey = string | ReadonlyArray<string | number | boolean>;

export function buildQueryKey(
  key: UseQueryKey,
  deps: ReadonlyArray<unknown> = [],
): unknown[] {
  return ["uq", ...(typeof key === "string" ? [key] : key), ...deps];
}

export function useQuery<T>(
  key: UseQueryKey,
  fetcher: (signal?: AbortSignal) => Promise<T>,
  deps: ReadonlyArray<unknown> = [],
  options: UseQueryOptions<T> = {},
): QueryState<T> {
  const enabled = options.enabled ?? true;
  const q = useTanstackQuery<T>({
    queryKey: buildQueryKey(key, deps),
    queryFn: ({ signal }) => fetcher(signal),
    enabled,
    ...(options.refetchOnMount !== undefined && {
      refetchOnMount: options.refetchOnMount,
    }),
    ...(options.staleTime !== undefined && { staleTime: options.staleTime }),
    ...(options.initialData !== undefined && { initialData: options.initialData }),
    ...(options.initialDataUpdatedAt !== undefined && {
      initialDataUpdatedAt: options.initialDataUpdatedAt,
    }),
    ...(options.keepPreviousData && { placeholderData: keepPreviousData }),
  });
  return {
    data: q.data ?? null,
    loading: enabled ? q.isPending : false,
    fetching: enabled ? q.isFetching : false,
    placeholder: enabled ? q.isPlaceholderData : false,
    error: q.error ? (q.error as Error).message || String(q.error) : null,
    reload: () => {
      void q.refetch();
    },
  };
}
