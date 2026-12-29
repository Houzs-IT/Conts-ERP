import { useRef, useState } from 'react';
import { errorMessage } from '../../../lib/api';

export interface KpiWrite {
  busyKey: string | null;
  failure: { key: string; message: string } | null;
  run: (key: string, send: () => Promise<void>) => Promise<boolean>;
  clearFailure: () => void;
}

export function useKpiWrite(): KpiWrite {
  const isSending = useRef(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<KpiWrite['failure']>(null);
  const run = async (key: string, send: () => Promise<void>): Promise<boolean> => {
    if (isSending.current) return false;
    isSending.current = true;
    setBusyKey(key);
    setFailure(null);
    try {
      await send();
      return true;
    } catch (caught) {
      setFailure({ key, message: errorMessage(caught) });
      return false;
    } finally {
      isSending.current = false;
      setBusyKey(null);
    }
  };
  return { busyKey, failure, run, clearFailure: () => setFailure(null) };
}
