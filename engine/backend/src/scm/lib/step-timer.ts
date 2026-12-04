export interface StepTimer {
  lap(step: string): void;
  measure<T>(step: string, pending: PromiseLike<T>): Promise<T>;
  serverTimingEntries(): string[];
}

export function createStepTimer(prefix: string, nowMs: () => number = () => Date.now()): StepTimer {
  const lapMsByStep = new Map<string, number>();
  const longestMsByRead = new Map<string, { longestMs: number; count: number }>();
  let lastLapMs = nowMs();
  return {
    lap(step: string): void {
      const lapEndMs = nowMs();
      const key = `${prefix}-${step}`;
      lapMsByStep.set(key, (lapMsByStep.get(key) ?? 0) + lapEndMs - lastLapMs);
      lastLapMs = lapEndMs;
    },
    async measure<T>(step: string, pending: PromiseLike<T>): Promise<T> {
      const startedMs = nowMs();
      try {
        return await pending;
      } finally {
        const key = `${prefix}-${step}`;
        const tookMs = nowMs() - startedMs;
        const seen = longestMsByRead.get(key) ?? { longestMs: 0, count: 0 };
        longestMsByRead.set(key, { longestMs: Math.max(seen.longestMs, tookMs), count: seen.count + 1 });
      }
    },
    serverTimingEntries: (): string[] => [
      ...[...lapMsByStep].map(([key, lapMs]) => `${key};dur=${Math.round(lapMs)}`),
      ...[...longestMsByRead].map(([key, read]) => `${key};dur=${Math.round(read.longestMs)};desc="x${read.count}"`),
    ],
  };
}

export function measureStep<T>(stepTimer: StepTimer | undefined, step: string, pending: PromiseLike<T>): Promise<T> {
  return stepTimer ? stepTimer.measure(step, pending) : Promise.resolve(pending);
}

export function serverTimingHeader(...stepTimers: StepTimer[]): string {
  return stepTimers.flatMap((stepTimer) => stepTimer.serverTimingEntries()).join(', ');
}
