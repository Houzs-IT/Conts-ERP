import { useCallback, useEffect, useRef } from 'react';
import { SeedGate } from './seedGate';

export function useSeedOnce<D>(data: D | null | undefined, id: string, seed: (data: D) => void): () => void {
  const gate = useRef<SeedGate | null>(null);
  gate.current ??= new SeedGate();
  const latest = useRef(seed);
  latest.current = seed;
  useEffect(() => {
    if (data != null && gate.current!.due(id, true)) latest.current(data);
  }, [data, id]);
  return useCallback(() => gate.current!.again(), []);
}
