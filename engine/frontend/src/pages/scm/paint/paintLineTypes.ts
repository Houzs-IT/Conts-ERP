import type { CalculationSettings } from '../../../vendor/shared/material-formula';

export type PaintUnit = 'sqft' | 'L';
export interface PaintTin { code: string; litres: number; isPriced: boolean; priceSen: number | null }
export interface PaintOption { key: string; name: string; formulaId: string; coveragePerLitre: number | null; tins: PaintTin[] }
export interface PieceSku { code: string; name: string; covers: number | null; coversUnit: string | null; priceSen: number | null }
export interface PaintWorkCatalog { itemCodes: string[]; paints: PaintOption[]; pieces: PieceSku[]; settings: CalculationSettings }
export interface PaintCatalogs { catalogs: PaintWorkCatalog[]; canSeeCosts: boolean; paintingCodes: string[] }
export interface PaintCatalog {
  paints: PaintOption[];
  pieces: PieceSku[];
  settings: CalculationSettings;
  canSeeCosts: boolean;
  itemCode?: string;
  draftSettings?: CalculationSettings;
}

export interface PaintMeasure {
  unit: PaintUnit;
  litres: number | null;
  numbers: Record<string, number | null>;
  sparePercent: number;
}
export interface TinCount { code: string; count: number }
export interface SavedPaint extends PaintMeasure { key: string; tins: TinCount[] }
export interface UnlistedTin { code: string; name: string; count: number }
export interface SavedPaintLine { itemCode: string; isCalculated: boolean; paints: SavedPaint[]; unlistedTins: UnlistedTin[]; closedBy: string | null }
export type SavedPaintLines = Record<string, SavedPaintLine>;

export interface PaintMix { tins: TinCount[]; litres: number; extraLitres: number; costSen: number | null; moreSen: number | null }
export interface PaintSuggestion {
  litres: number;
  exactLitres: number;
  beforeWasteLitres: number | null;
  coveragePerLitre: number | null;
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
  unit: PaintUnit;
  litres: string;
  numbers: Record<string, string>;
  sparePercent: string;
  counts: Record<string, string> | null;
  picks: PaintTinPick[];
}
export interface PaintLineDraft { isCalculated: boolean; rows: PaintRowDraft[] }
