import {
  statusAfterProcessingDateCleared,
  statusAfterProcessingDateSet,
} from '../shared/so-proceeded-status';
import { soHasDownstream } from './downstream-lock';

type Sb = { from: (t: string) => any };

export async function soStatusAfterProcessingDateChange(
  sb: Sb,
  docNo: string,
  input: {
    currentStatus: string | null | undefined;
    storedProcessingDate: string | null;
    effectiveProcessingDate: string | null;
  },
): Promise<string | null> {
  const proceeded = statusAfterProcessingDateSet(input);
  if (proceeded) return proceeded;

  const had = !!(input.storedProcessingDate ?? '').trim();
  const has = !!(input.effectiveProcessingDate ?? '').trim();
  if (!had || has) return null;

  return statusAfterProcessingDateCleared({
    ...input,
    hasDownstream: Boolean(await soHasDownstream(sb as never, docNo)),
  });
}
