import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { MaterialCalculation, SavedMaterialCalculation } from '../../shared/material-formula';
import { authedFetch } from './authed-fetch';
import { getActiveCompanyId } from '../../../lib/activeCompany';

const MATERIAL_CALCULATIONS_PATH = '/renovation-catalog/material-calculations';
const materialCalculationsKey = () => ['material-calculations', String(getActiveCompanyId() ?? 'default')];

export interface WorkChoice { id: string; code: string; name: string; isListed: boolean }
export interface MaterialChoice { id: string; name: string; subCategory: string; covers: number | null; coversUnit: string | null; isPaint: boolean; isActive: boolean }
export interface SubCategoryChoice { code: string; label: string }
export interface CalculationChoices { works: WorkChoice[]; materials: MaterialChoice[]; subCategories: SubCategoryChoice[] }
export interface MaterialCalculationList { calculations: SavedMaterialCalculation[]; canEdit: boolean }

export function withSavedCalculation(list: MaterialCalculationList, saved: SavedMaterialCalculation): MaterialCalculationList {
  const others = list.calculations.filter(({ id, formulas }) => id !== saved.id && (id !== null || formulas.at(0)?.id !== saved.formulas.at(0)?.id));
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

const refreshCalculations = (queryClient: QueryClient): void => {
  for (const queryKey of [materialCalculationsKey(), ['paint-catalog'], ['paint-suggestion']]) {
    void queryClient.invalidateQueries({ queryKey });
  }
};

export function useDeleteMaterialCalculation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authedFetch<{ ok: true }>(`${MATERIAL_CALCULATIONS_PATH}/${id}`, { method: 'DELETE' }),
    onSuccess: (_, deletedId) => {
      queryClient.setQueryData<MaterialCalculationList>(materialCalculationsKey(), (list) => list && { ...list, calculations: list.calculations.filter(({ id }) => id !== deletedId) });
      refreshCalculations(queryClient);
    },
    onError: () => queryClient.invalidateQueries({ queryKey: materialCalculationsKey() }),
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
      refreshCalculations(queryClient);
    },
    onError: () => queryClient.invalidateQueries({ queryKey: materialCalculationsKey() }),
  });
}
