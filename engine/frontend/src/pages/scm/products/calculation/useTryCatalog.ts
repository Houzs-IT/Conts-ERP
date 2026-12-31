import { fmtMoneySen } from '@2990s/shared';
import { userErrorText } from '../../../../lib/error-sentences';
import { solveFormula, type CalculationSettings, type FormulaSettings, type TypedNumbers } from '../../../../vendor/shared/material-formula';
import { useDebouncedValue } from '../../../../vendor/scm/lib/hooks';
import type { MaterialChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import { useDraftPaintCatalog, usePaintSuggestion } from '../../paint/paintLineQueries';
import type { PaintCatalog, PaintMeasure, PaintOption, PaintSuggestion } from '../../paint/paintLineTypes';

const TYPING_PAUSE_MS = 400;
const MAX_LITRES = 1000;
const NOTHING_TO_ASK: PaintCatalog = { paints: [], pieces: [], settings: { measurements: [], formulas: [] }, canSeeCosts: false };

function useSettled<T>(current: T): T | null {
  const signature = JSON.stringify(current);
  return useDebouncedValue(signature, TYPING_PAUSE_MS) === signature ? current : null;
}

export function useTryCatalog(settings: CalculationSettings | null): { catalog: PaintCatalog | undefined; failure: Error | null } {
  const query = useDraftPaintCatalog(useSettled(settings));
  return { catalog: query.isPlaceholderData ? undefined : query.data, failure: query.error };
}

function describeTins(paint: PaintOption, { mixes }: PaintSuggestion): string {
  const cheapest = mixes.at(0);
  if (!cheapest) return '';
  const tinText = cheapest.tins.map(({ code, count }) => `${count} × ${paint.tins.find((tin) => tin.code === code)?.litres ?? code}L`).join(' + ');
  return cheapest.costSen === null ? tinText : `${tinText}, ${fmtMoneySen(cheapest.costSen)}`;
}

const describeFailure = (failure: Error): string => ('status' in failure && failure.status === 403
  ? 'Tins need project access. Editing still works.'
  : userErrorText(failure, 'The tins could not be worked out. Try again.'));

export function useCheapestTins(settings: FormulaSettings, material: MaterialChoice, numbers: TypedNumbers): { litres: number | null; tinText: string; message: string } {
  const solved = solveFormula(settings, numbers, material.covers);
  const isTooMuch = solved.ok && solved.amount > MAX_LITRES;
  const { catalog, failure } = useTryCatalog(solved.ok && !isTooMuch ? { measurements: settings.measurements, formulas: [settings.formula] } : null);
  const paint = catalog?.paints.at(0);
  const measure: PaintMeasure = { unit: 'sqft', litres: null, numbers: { ...numbers }, sparePercent: settings.formula.wastePercent };
  const settledMeasure = useSettled(measure);
  const suggestion = usePaintSuggestion(paint?.key ?? '', paint && solved.ok && !isTooMuch ? settledMeasure : null, catalog ?? NOTHING_TO_ASK);
  if (!solved.ok) return { litres: null, tinText: '', message: solved.message };
  if (isTooMuch) return { litres: null, tinText: '', message: 'That is over 1,000 litres. Check the numbers.' };
  const error = failure ?? suggestion.error;
  if (error) return { litres: solved.amount, tinText: '', message: describeFailure(error) };
  const answer = suggestion.isPlaceholderData ? undefined : suggestion.data;
  if (!paint || !answer) return { litres: solved.amount, tinText: '', message: 'Working out the tins...' };
  return { litres: solved.amount, tinText: describeTins(paint, answer), message: 'No supplier price yet.' };
}
