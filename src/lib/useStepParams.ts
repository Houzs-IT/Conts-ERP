import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

const SEARCH_BOX_KEYS = ['q', 'uq'];

type ParamsChange = (current: URLSearchParams) => URLSearchParams;
export type SetStepParams = (change: ParamsChange, options?: { replace: boolean }) => void;

function isTypedSearch(before: URLSearchParams, after: URLSearchParams): boolean {
  const changedKeys = [...new Set([...before.keys(), ...after.keys()])].filter(key => before.get(key) !== after.get(key));
  return changedKeys.some(key => SEARCH_BOX_KEYS.includes(key))
    && changedKeys.every(key => SEARCH_BOX_KEYS.includes(key) || key === 'page');
}

let paramsSetByThisClick: URLSearchParams | null = null;

export function useStepParams(): [URLSearchParams, SetStepParams] {
  const [params, setParams] = useSearchParams();
  const setStepParams = useCallback<SetStepParams>((change, options) => {
    const isSameClick = paramsSetByThisClick !== null;
    const before = paramsSetByThisClick ?? params;
    const after = change(new URLSearchParams(before));
    if (after.toString() === before.toString()) return;
    if (!isSameClick) queueMicrotask(() => { paramsSetByThisClick = null; });
    paramsSetByThisClick = after;
    setParams(after, { replace: options?.replace ?? (isSameClick || isTypedSearch(before, after)) });
  }, [params, setParams]);
  return [params, setStepParams];
}
