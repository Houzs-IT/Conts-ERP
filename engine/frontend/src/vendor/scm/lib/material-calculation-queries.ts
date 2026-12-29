import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MaterialFormula, Measurement, MeasurementTotal } from '../../shared/material-formula';
import { authedFetch } from './authed-fetch';
import { getActiveCompanyId } from '../../../lib/activeCompany';

export interface MaterialCalculation {
  name: string;
  subCategories: string[];
  startsCalculated: boolean;
  measurements: Measurement[];
  totals: MeasurementTotal[];
  formulas: MaterialFormula[];
}
export interface SavedMaterialCalculation extends MaterialCalculation { id: string; version: number }

const MATERIAL_CALCULATIONS_PATH = '/renovation-catalog/material-calculations';
const materialCalculationsKey = () => ['material-calculations', String(getActiveCompanyId() ?? 'default')];

export function useMaterialCalculations() {
  return useQuery({
    queryKey: materialCalculationsKey(),
    queryFn: () => authedFetch<{ calculations: SavedMaterialCalculation[]; canEdit: boolean }>(MATERIAL_CALCULATIONS_PATH),
  });
}

export function useSaveMaterialCalculation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (calculation: MaterialCalculation & { id?: string; version?: number }) =>
      authedFetch<{ calculation: SavedMaterialCalculation }>(
        calculation.id ? `${MATERIAL_CALCULATIONS_PATH}/${calculation.id}` : MATERIAL_CALCULATIONS_PATH,
        { method: calculation.id ? 'PUT' : 'POST', body: JSON.stringify(calculation) },
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: materialCalculationsKey() }),
  });
}

export function useDeleteMaterialCalculation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (calculationId: string) =>
      authedFetch<{ ok: boolean }>(`${MATERIAL_CALCULATIONS_PATH}/${calculationId}`, { method: 'DELETE' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: materialCalculationsKey() }),
  });
}
