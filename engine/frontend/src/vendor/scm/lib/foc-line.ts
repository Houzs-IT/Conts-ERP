export type FocLineInput = {
  unit_price_sen?: number | null;
  unitPriceSen?: number | null;
  line_total_sen?: number | null;
  lineTotalSen?: number | null;
  total_sen?: number | null;
  variants?: { freeGift?: unknown } | Record<string, unknown> | null;
};

const num = (...vals: Array<number | null | undefined>): number => {
  for (const v of vals) if (typeof v === 'number' && Number.isFinite(v)) return v;
  return 0;
};

export const isFreeGiftLine = (line: FocLineInput): boolean => {
  const v = line.variants as { freeGift?: unknown } | null | undefined;
  const fg = v?.freeGift;
  return fg != null && fg !== false && fg !== '';
};

export const isFocLine = (line: FocLineInput): boolean => {
  if (isFreeGiftLine(line)) return true;
  const unit = num(line.unit_price_sen, line.unitPriceSen);
  const total = num(line.line_total_sen, line.lineTotalSen, line.total_sen);
  return unit === 0 && total === 0;
};

export const focLineCount = (lines: ReadonlyArray<FocLineInput>): number =>
  lines.reduce((n, l) => n + (isFocLine(l) ? 1 : 0), 0);
