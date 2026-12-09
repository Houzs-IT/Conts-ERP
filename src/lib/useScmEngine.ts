import { useEffect } from 'react';
import { useApi, type Query } from './useApi';

const ENGINE_CHECK_RETRY_MS = 3_000;

export function useScmEngine(): Query<{ enabled: boolean }> {
  const engine = useApi<{ enabled: boolean }>('/supply-chain/engine');
  const { error, loading, reload } = engine;
  useEffect(() => {
    if (!error || loading) return;
    const retryTimer = setTimeout(reload, ENGINE_CHECK_RETRY_MS);
    return () => clearTimeout(retryTimer);
  }, [error, loading, reload]);
  return engine;
}
