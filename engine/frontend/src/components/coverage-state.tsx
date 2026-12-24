import type { ReactElement } from "react";

export type CoverageState = "ready" | "loading" | "unavailable";

export function coverageStateOf(q: {
  isLoading: boolean;
  isError?: boolean;
}): CoverageState {
  if (q.isLoading) return "loading";
  if (q.isError) return "unavailable";
  return "ready";
}

export function PendingTag() {
  return (
    <span
      title="Still working out which order this line was bought for. The line itself is already correct; this column fills in a moment."
      className="animate-pulse rounded border border-dashed border-border-subtle bg-surface-dim px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted"
    >
      WORKING…
    </span>
  );
}

export function UnavailableTag() {
  return (
    <span
      title="This column could not be loaded. The line itself is correct — reopen the row or refresh to try again."
      className="rounded border border-dashed border-err/40 bg-surface-dim px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-err"
    >
      NOT LOADED
    </span>
  );
}

export function coveragePlaceholder(state: CoverageState): ReactElement | null {
  if (state === "loading") return <PendingTag />;
  if (state === "unavailable") return <UnavailableTag />;
  return null;
}
