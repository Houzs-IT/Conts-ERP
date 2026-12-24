import { useMemo } from 'react';
import { useApi, type Query } from './useApi';
import { BUILT_IN_CONTRACT_TYPES, type ContractType } from './revenueModel';

export interface ContractTypesPayload { ready: boolean; optionsReady: boolean; mayEdit: boolean; data: ContractType[] }
const FALLBACK: ContractTypesPayload = { ready: false, optionsReady: false, mayEdit: false, data: [...BUILT_IN_CONTRACT_TYPES] };

export const useContractTypesPayload = (on = true): Query<ContractTypesPayload> => useApi<ContractTypesPayload>(on ? '/contract-types' : null, FALLBACK);

export function useContractTypes(): readonly ContractType[] {
  const { data } = useContractTypesPayload();
  const list = data?.data ?? BUILT_IN_CONTRACT_TYPES;
  const key = JSON.stringify(list);
  return useMemo(() => list, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}
