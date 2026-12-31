import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MaterialCalculation, SavedMaterialCalculation } from '../../shared/material-formula';
import { authedFetch } from './authed-fetch';
import { getActiveCompanyId } from '../../../lib/activeCompany';

const MATERIAL_CALCULATIONS_PATH = '/renovation-catalog/material-calculations';
const materialCalculationsKey = () => ['material-calculations', String(getActiveCompanyId() ?? 'default')];

export interface WorkChoice { id: string; code: string; name: string; isListed: boolean }
export interface MaterialChoice { id: string; name: string; covers: number | null; coversUnit: string | null; isPaint: boolean; isActive: boolean }
export interface CalculationChoices { works: WorkChoice[]; materials: MaterialChoice[] }
export interface MaterialCalculationList { calculations: SavedMaterialCalculation[]; canEdit: boolean }

export function withSavedCalculation(list: MaterialCalculationList, saved: SavedMaterialCalculation): MaterialCalculationList {
  const others = list.calculations.filter(({ id, workSkuId }) => id !== saved.id && (id !== null || workSkuId !== saved.workSkuId));
  return { ...list, calculations: [...others, saved].sort((left, right) => left.name.localeCompare(right.name)) };
}

export function useMaterialCalculations() {
  return useQuery({
    queryKey: materialCalculationsKey(),
    queryFn: () => authedFetch<MaterialCalculationList>(MATERIAL_CALCULATIONS_PATH),
  });
}

export function useCalculationChoices() {
  return useQuery({
    queryKey: [...materialCalculationsKey(), 'choices'],
    queryFn: () => authedFetch<CalculationChoices>(`${MATERIAL_CALCULATIONS_PATH}/choices`),
    staleTime: 0,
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
    onSuccess: ({ calculation }) => {
      queryClient.setQueryData<MaterialCalculationList>(materialCalculationsKey(), (list) => list && withSavedCalculation(list, calculation));
      for (const queryKey of [materialCalculationsKey(), ['paint-catalog'], ['paint-suggestion']]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
    onError: () => queryClient.invalidateQueries({ queryKey: materialCalculationsKey() }),
  });
}
