import {
  isRefusal,
  lineWriteFailure,
  sharedFailureCause,
  type LineWriteFailure,
} from './line-write-failures';

export type PhotoUploadFailure = LineWriteFailure;

export const photoUploadFailure = (label: string, e: unknown): PhotoUploadFailure =>
  lineWriteFailure(label, e);

const UNLABELLED = 'A line photo';

export function photoLabel(
  lineLabel: string | null | undefined,
  fileName: string | null | undefined,
): string {
  const line = (lineLabel ?? '').trim();
  const file = (fileName ?? '').trim();
  if (line && file) return `${line} (${file})`;
  return line || file || UNLABELLED;
}

const UNMATCHED_LINE = 'We could not match this line to the saved order, so its photos were not sent.';

export function unmatchedLinePhotos(
  lineLabel: string | null | undefined,
  files: readonly { name?: string }[],
): PhotoUploadFailure[] {
  return files.map((f) => ({
    label: photoLabel(lineLabel, f.name),
    message: UNMATCHED_LINE,
  }));
}

export function namedPhotoFailures(failures: readonly PhotoUploadFailure[]): string {
  if (failures.length === 0) return '';
  if (failures.length === 1) {
    const only = failures[0]!;
    return `Could not upload ${only.label}: ${only.message}`;
  }
  const shared = sharedFailureCause(failures);
  const detail = shared ?? failures.map((f) => `${f.label}: ${f.message}`).join(' · ');
  return `${failures.length} photos could not be uploaded — ${detail}`;
}

const RETRY_TAIL = 'Add them again from the SO detail screen.';

const REFUSED_TAIL = 'Adding them again will not help until this is resolved.';

export function photoUploadFailureMessage(failures: readonly PhotoUploadFailure[]): string {
  if (failures.length === 0) return '';
  return `${namedPhotoFailures(failures)}. ${isRefusal(failures) ? REFUSED_TAIL : RETRY_TAIL}`;
}

export { isRefusal };

export function pairSavedLines<L extends { itemCode: string }, S extends { id: string; item_code: string }>(
  lines: readonly L[],
  saved: readonly S[],
): Array<S | null> {
  const left = [...saved];
  return lines.map((l) => {
    const at = left.findIndex((s) => s.item_code === l.itemCode);
    return at < 0 ? null : left.splice(at, 1)[0]!;
  });
}
