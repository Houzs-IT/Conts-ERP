import { useSyncExternalStore } from "react";
import { useQueryClient, type Query, type QueryClient } from "@tanstack/react-query";

/** Reads that run behind the page (the bell, who is online, menu counts): their failure says nothing about the page. */
const BACKGROUND = /notif|presence|announce|version|badge|unread|pending|digest|todo/i;

/** A part the person may not see: the page leaves it out, and asking again cannot change the answer. A salesperson saw
 *  the line on every sales order, for its production orders and its refund vouchers (29 Dec 2026). */
const isNoAccess = (error: unknown) => (error as { status?: number } | null)?.status === 403;

export function failedReads(client: QueryClient): Query[] {
  return client.getQueryCache().getAll().filter(
    (q) => q.state.status === "error" && !isNoAccess(q.state.error) && q.getObserversCount() > 0 && !BACKGROUND.test(JSON.stringify(q.queryKey)),
  );
}

/** One line for every screen: something the open page asked for did not load, so what it shows may be short. */
export function LoadFailedBanner() {
  const client = useQueryClient();
  const failed = useSyncExternalStore(
    (changed) => client.getQueryCache().subscribe(changed),
    () => failedReads(client).length,
  );
  if (!failed) return null;
  return (
    <div
      role="status"
      className="fixed bottom-[calc(env(safe-area-inset-bottom)+90px)] left-1/2 z-[90] flex w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-border bg-surface px-4 py-2 text-[12.5px] text-ink shadow-slab sm:w-auto lg:bottom-6"
    >
      <span className="min-w-0">Some information could not be loaded. What you see may not be complete.</span>
      <button
        type="button"
        className="shrink-0 rounded-full border border-border px-3 py-1 font-semibold"
        onClick={() => failedReads(client).forEach((q) => void client.refetchQueries({ queryKey: q.queryKey, exact: true }))}
      >
        Try again
      </button>
    </div>
  );
}
