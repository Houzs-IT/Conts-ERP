import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { clearAll as clearApiCache } from "../api/cache";
import { cn } from "../lib/utils";

export function RefreshButton() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  async function refreshAll() {
    if (busy) return;
    setBusy(true);
    try {
      clearApiCache();
      await queryClient.invalidateQueries({ refetchType: "active" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void refreshAll()}
      disabled={busy}
      aria-label="Refresh data"
      title="Refresh data on this page"
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-md border px-2.5 transition-colors",
        "focus:outline-none focus:ring-2 focus:ring-primary/40",
        busy
          ? "border-primary bg-primary-soft text-primary-ink"
          : "border-border bg-surface text-ink-secondary hover:border-border-strong hover:bg-surface-dim",
      )}
    >
      <RefreshCw size={16} className={cn("shrink-0", busy && "animate-spin")} />
      <span className="hidden text-[12px] font-medium sm:inline">
        {busy ? "Refreshing" : "Refresh"}
      </span>
    </button>
  );
}
