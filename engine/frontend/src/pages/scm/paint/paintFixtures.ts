import type { MaterialFormula, Measurement } from '../../../vendor/shared/material-formula';

export const MEASUREMENTS: Measurement[] = [
  { key: 'wall', label: 'Wall', unit: 'sqft', startsAt: null },
  { key: 'openings', label: 'Doors and windows', unit: 'sqft', startsAt: null },
  { key: 'coats', label: 'Coats', unit: '', startsAt: 2 },
];

export const PAINT_FORMULA: MaterialFormula = {
  id: 'paint', text: '({Wall} - {Doors and windows}) * {Coats} / {SKU covers}', subCategories: [], materialIds: [], wastePercent: 0,
};

export const NIPPON_FORMULA: MaterialFormula = { id: 'nippon', text: '{Wall} / {SKU covers}', subCategories: [], materialIds: [], wastePercent: 10 };
