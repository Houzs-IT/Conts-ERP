import type { QueryClient } from "@tanstack/react-query";

const CHANNEL = "houzs-scm-data-sync";

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (channel) return channel;
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    channel = new BroadcastChannel(CHANNEL);
  } catch {
    channel = null;
  }
  return channel;
}

export function broadcastDataChanged(): void {
  try {
    getChannel()?.postMessage({ t: "changed" });
  } catch {
    /* best-effort */
  }
}

export function installCrossTabSync(qc: QueryClient): void {
  const ch = getChannel();
  if (!ch) return;
  ch.onmessage = (e: MessageEvent) => {
    if ((e.data as { t?: string } | null)?.t === "changed") {
      void qc.invalidateQueries({ refetchType: "active" });
    }
  };
}
