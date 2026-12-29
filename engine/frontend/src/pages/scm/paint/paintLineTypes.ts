export type PaintUnit = 'sqft' | 'L';
export interface PaintTin { code: string; litres: number; isPriced: boolean; priceSen: number | null }
export interface PaintOption { key: string; name: string; coveragePerLitre: number | null; tins: PaintTin[] }
export interface PaintCatalog { paints: PaintOption[]; canSeeCosts: boolean; paintingCodes: string[] }

export interface PaintMeasure {
  need: number | null;
  unit: PaintUnit;
  openings: number | null;
  coats: number;
  sparePercent: number;
}
export interface TinCount { code: string; count: number }
export interface SavedPaint extends PaintMeasure { key: string; tins: TinCount[] }
export interface UnlistedTin { code: string; name: string; count: number }
export interface SavedPaintLine { isCalculated: boolean; paints: SavedPaint[]; unlistedTins: UnlistedTin[]; closedBy: string | null }
export type SavedPaintLines = Record<string, SavedPaintLine>;

export interface PaintMix { tins: TinCount[]; litres: number; extraLitres: number; costSen: number | null; moreSen: number | null }
export interface PaintSuggestion {
  litres: number;
  paintedSqft: number | null;
  coveragePerLitre: number | null;
  oneCoatLitres: number | null;
  allCoatsLitres: number | null;
  exactLitres: number;
  hasUnpricedTin: boolean;
  mixes: PaintMix[];
}

export interface PaintSaveRequest {
  isCalculated: boolean;
  paints: Array<PaintMeasure & { key: string; tins: TinCount[] | null }>;
}

export interface PaintTinPick { code: string | null; qty: string }
export interface PaintRowDraft {
  id: number;
  key: string;
  need: string;
  unit: PaintUnit;
  openings: string;
  coats: string;
  sparePercent: string;
  counts: Record<string, string> | null;
  picks: PaintTinPick[];
}
export interface PaintLineDraft { isCalculated: boolean; rows: PaintRowDraft[] }
