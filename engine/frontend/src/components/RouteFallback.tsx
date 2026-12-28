import React from "react";
import { useLocation } from "react-router-dom";
import { Skeleton } from "./Skeleton";
import { reportClientError } from "../lib/errorReporter";
import {
  CHUNK_PROBE_TIMEOUT_MS,
  chunkUrlFrom,
  isDeployStaleEvidence,
  isStaleChunkError,
  probeChunk,
} from "../lib/staleBuild";
import { BUILD_ID } from "../lib/buildId";

export function PageSkeleton() {
  return (
    <div className="space-y-6 p-1" aria-busy="true" aria-label="Loading page">
      <div className="space-y-2">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-7 w-64" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-20 w-full rounded-xl" />
        ))}
      </div>
      <div className="space-y-2">
        <Skeleton className="h-9 w-full rounded-lg" />
        {Array.from({ length: 7 }).map((_, i) => (
          <Skeleton key={i} className="h-11 w-full rounded-lg" />
        ))}
      </div>
    </div>
  );
}

const RECOVER_AT_KEY = "chunk-recovered-at";
const RECOVER_COOLDOWN_MS = 60_000;
const CLEANUP_TIMEOUT_MS = 8_000;
const RECOVER_TIMEOUT_MS = CHUNK_PROBE_TIMEOUT_MS + CLEANUP_TIMEOUT_MS + 1_000;

export const CURRENT_BUILD_ID = BUILD_ID;

type RecoverKind = "soft" | "hard";
type RecoverMark = { at: number; buildId: string; kind: RecoverKind };

function readRecoverMark(): RecoverMark | null {
  const raw = sessionStorage.getItem(RECOVER_AT_KEY);
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return { at: Number(raw), buildId: CURRENT_BUILD_ID, kind: "hard" };
  try {
    const parsed = JSON.parse(raw) as Partial<RecoverMark> | null;
    const at = Number(parsed?.at ?? 0);
    if (!at) return null;
    return {
      at,
      buildId: String(parsed?.buildId ?? CURRENT_BUILD_ID),
      kind: parsed?.kind === "soft" ? "soft" : "hard",
    };
  } catch {
    return null;
  }
}

function recoverStep(): "probe" | "escalate" | "panel" {
  try {
    const mark = readRecoverMark();
    if (!mark) return "probe";
    if (mark.buildId !== CURRENT_BUILD_ID) return "probe";
    if (Date.now() - mark.at > RECOVER_COOLDOWN_MS) return "probe";
    return mark.kind === "soft" ? "escalate" : "panel";
  } catch {
    return "panel";
  }
}

function markHardRecover(kind: RecoverKind): boolean {
  try {
    sessionStorage.setItem(
      RECOVER_AT_KEY,
      JSON.stringify({ at: Date.now(), buildId: CURRENT_BUILD_ID, kind } satisfies RecoverMark),
    );
    return true;
  } catch {
    return false;
  }
}

const defaultReload = () => {
  if (typeof window !== "undefined") window.location.reload();
};

export async function hardRecover(reload = defaultReload): Promise<void> {
  const cleanup = async () => {
    try {
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      }
    } catch {}
    try {
      if ("caches" in window) {
        const ks = await caches.keys();
        await Promise.all(ks.map((k) => caches.delete(k).catch(() => false)));
      }
    } catch {}
  };
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      cleanup(),
      new Promise<void>((resolve) => { deadline = setTimeout(resolve, CLEANUP_TIMEOUT_MS); }),
    ]);
  } finally {
    if (deadline !== undefined) clearTimeout(deadline);
  }
  reload();
}

interface BoundaryState {
  error: Error | null;
  recovering: boolean;
  staleChunk: boolean;
}

interface BoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
}

export class ChunkReloadBoundary extends React.Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, recovering: false, staleChunk: false };
  private recoverTimer: number | null = null;

  static getDerivedStateFromError(error: Error): BoundaryState {
    return {
      error,
      recovering: isStaleChunkError(error) && recoverStep() !== "panel",
      staleChunk: isDeployStaleEvidence(error),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    if (isStaleChunkError(error)) {
      const step = recoverStep();
      if (step === "probe") {
        void this.recoverFromStaleChunk(error);
        return;
      }
      if (step === "escalate") {
        if (this.mark("hard", error)) void hardRecover();
        return;
      }
      this.giveUp(error);
      return;
    }
    console.error("[route-crash]", error?.message ?? error, info?.componentStack ?? "");
    reportClientError(error, "route-crash");
  }

  private async recoverFromStaleChunk(error: Error): Promise<void> {
    const url = chunkUrlFrom(error);
    if (!url) {
      if (this.mark("hard", error)) void hardRecover();
      return;
    }
    if ((await probeChunk(url)) === "absent") {
      if (this.mark("hard", error)) void hardRecover();
      return;
    }
    if (this.mark("soft", error)) defaultReload();
  }

  private mark(kind: RecoverKind, error: Error): boolean {
    if (markHardRecover(kind)) return true;
    this.giveUp(error);
    return false;
  }

  private giveUp(error: Error): void {
    console.error("[chunk-recover] stale chunk error persisted:", error?.message ?? error);
    reportClientError(error, "stale-chunk-persisted");
    this.setState({ recovering: false });
  }

  componentDidMount(): void {
    if (this.state.recovering) this.startRecoverTimer();
  }

  componentDidUpdate(prevProps: BoundaryProps, prevState: BoundaryState): void {
    if (this.state.recovering && !prevState.recovering) {
      this.startRecoverTimer();
    }
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.clearRecoverTimer();
      this.setState({ error: null, recovering: false, staleChunk: false });
    }
  }

  componentWillUnmount(): void {
    this.clearRecoverTimer();
  }

  private clearRecoverTimer(): void {
    if (this.recoverTimer !== null) {
      window.clearTimeout(this.recoverTimer);
      this.recoverTimer = null;
    }
  }

  private startRecoverTimer(): void {
    this.clearRecoverTimer();
    this.recoverTimer = window.setTimeout(() => {
      this.setState({ recovering: false });
    }, RECOVER_TIMEOUT_MS);
  }

  private manualRecover(): void {
    markHardRecover("hard");
    this.setState({ recovering: true });
    void hardRecover();
  }

  render() {
    if (this.state.recovering) return <PageSkeleton />;
    if (this.state.error) {
      const stale = this.state.staleChunk;
      return (
        <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
          <p className="text-sm font-medium text-ink">
            {stale
              ? "This page could not load part of the app."
              : "Something went wrong loading this page."}
          </p>
          <p className="max-w-md text-xs text-ink-muted">
            {stale
              ? "A file it needs is missing — usually because a newer version was published while this tab stayed open. Reload to pick it up; any unsaved changes on this page will be lost. If it keeps happening, let IT know."
              : "Please reload to try again. If it keeps happening, let IT know."}
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => this.manualRecover()}
              className="rounded-lg border border-border-subtle px-4 py-2 text-sm font-medium text-ink hover:bg-surface-dim"
            >
              {stale ? "Reload now" : "Reload"}
            </button>
            <a
              href="/"
              className="rounded-lg px-4 py-2 text-sm font-medium text-ink-secondary hover:text-ink hover:bg-surface-dim"
            >
              Go to overview
            </a>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function RouteCrashBoundary({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  return <ChunkReloadBoundary resetKey={location.pathname}>{children}</ChunkReloadBoundary>;
}
