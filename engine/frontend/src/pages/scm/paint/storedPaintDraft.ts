import type { PaintLineDraft, PaintRowDraft, PaintTinPick } from './paintLineTypes';

const isRecord = (input: unknown): input is Record<string, unknown> => typeof input === 'object' && input !== null && !Array.isArray(input);

const textOf = (input: unknown): string => (typeof input === 'string' ? input : '');

const textsOf = (input: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(input).flatMap(([key, typed]): Array<[string, string]> => (typeof typed === 'string' ? [[key, typed]] : [])));

function storedPicks(input: unknown): PaintTinPick[] {
  const picks = (Array.isArray(input) ? input : []).flatMap((pick: unknown): PaintTinPick[] => (
    isRecord(pick) ? [{ code: typeof pick.code === 'string' ? pick.code : null, qty: textOf(pick.qty) }] : []
  ));
  return picks.length ? picks : [{ code: null, qty: '' }];
}

function storedRow(input: unknown, takeId: () => number): PaintRowDraft[] {
  if (!isRecord(input) || typeof input.key !== 'string') return [];
  const unit = input.unit === 'L' ? 'L' : 'sqft';
  const isOlderShape = !isRecord(input.numbers);
  const olderNumbers = { wall: unit === 'L' ? '' : input.need, openings: input.openings, coats: input.coats };
  const olderLitres = unit === 'L' ? input.need : '';
  return [{
    id: takeId(),
    key: input.key,
    unit,
    litres: textOf(isOlderShape ? olderLitres : input.litres),
    numbers: textsOf(isRecord(input.numbers) ? input.numbers : olderNumbers),
    sparePercent: textOf(input.sparePercent),
    counts: isRecord(input.counts) ? textsOf(input.counts) : null,
    picks: storedPicks(input.picks),
  }];
}

export function readStoredDraft(input: unknown, takeId: () => number): PaintLineDraft | null {
  if (!isRecord(input) || !Array.isArray(input.rows)) return null;
  return {
    isCalculated: input.isCalculated === true,
    rows: input.rows.flatMap((row: unknown) => storedRow(row, takeId)),
  };
}
