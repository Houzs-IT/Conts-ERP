import { QueryClient, MutationCache } from "@tanstack/react-query";
import { installCrossTabSync, broadcastDataChanged } from "./cross-tab-sync";
import { installQueryPersist } from "./query-persist";
import { invalidate as invalidateReadCache, onApiWrite } from "../api/cache";

export function retryUnlessClientError(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false;
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    return status === 408 || status === 429;
  }
  return true;
}

export function isPagedListKey(key: readonly unknown[]): boolean {
  return typeof key[0] === "string" && key[0].endsWith("-paged");
}

export const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    onSuccess: () => {
      broadcastDataChanged();
      void queryClient.invalidateQueries({ queryKey: ["renovation-doc-trail"] });
      void queryClient.invalidateQueries({ queryKey: ["so-line-status"] });
      void queryClient.invalidateQueries({ predicate: (q) => isPagedListKey(q.queryKey) });
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 30 * 60_000,
      refetchOnWindowFocus: false,
      retry: retryUnlessClientError,
    },
  },
});

installCrossTabSync(queryClient);

onApiWrite((path) => {
  if (path.startsWith("/api/presence")) return;
  invalidateReadCache("/api");
  void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === "uq" });
});

installQueryPersist(queryClient);
