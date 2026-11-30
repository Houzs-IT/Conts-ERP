export interface StepTimer {
  lap(step: string): void;
  serverTimingEntries(): string[];
}

export function createStepTimer(prefix: string, nowMs: () => number = () => Date.now()): StepTimer {
  const lapMsByStep = new Map<string, number>();
  let lastLapMs = nowMs();
  return {
    lap(step: string): void {
      const lapEndMs = nowMs();
      const key = `${prefix}-${step}`;
      lapMsByStep.set(key, (lapMsByStep.get(key) ?? 0) + lapEndMs - lastLapMs);
      lastLapMs = lapEndMs;
    },
    serverTimingEntries: (): string[] =>
      [...lapMsByStep].map(([key, lapMs]) => `${key};dur=${Math.round(lapMs)}`),
  };
}
