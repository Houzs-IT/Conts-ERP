export type LineWriteFailure = { label: string; message: string; status?: number };

const GENERIC = 'Something went wrong.';

export function lineWriteFailure(label: string, e: unknown): LineWriteFailure {
  const err = e as (Error & { status?: unknown }) | null | undefined;
  const status = typeof err?.status === 'number' ? err.status : undefined;
  return {
    label,
    message: e instanceof Error && e.message ? e.message : GENERIC,
    ...(status === undefined ? {} : { status }),
  };
}

export function sharedFailureCause(failures: readonly LineWriteFailure[]): string | null {
  if (failures.length < 2) return null;
  const first = failures[0]!.message;
  return failures.every((f) => f.message === first) ? first : null;
}

const REFUSAL_STATUSES: ReadonlySet<number> = new Set([403, 409]);

export function isRefusal(failures: readonly LineWriteFailure[]): boolean {
  return failures.length > 0
    && failures.every((f) => f.status !== undefined && REFUSAL_STATUSES.has(f.status));
}

export function namedFailures(failures: readonly LineWriteFailure[]): string {
  if (failures.length === 0) return '';
  if (failures.length === 1) {
    const only = failures[0]!;
    return `Could not save ${only.label}: ${only.message}`;
  }
  const shared = sharedFailureCause(failures);
  const detail = shared ?? failures.map((f) => `${f.label}: ${f.message}`).join(' · ');
  return `${failures.length} lines could not be saved — ${detail}`;
}

const RETRY_TAIL = 'Your edits are still here; try Save again.';

const REFUSED_TAIL =
  'Your edits are still on screen. Saving again will not help until this is resolved.';

export function lineWriteSaveMessage(failures: readonly LineWriteFailure[]): string {
  if (failures.length === 0) return '';
  return `${namedFailures(failures)}. ${isRefusal(failures) ? REFUSED_TAIL : RETRY_TAIL}`;
}
