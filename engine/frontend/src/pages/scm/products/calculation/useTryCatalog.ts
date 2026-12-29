import { useState } from 'react';
import type { CalculationSettings } from '../../../../vendor/shared/material-formula';
import { useDebouncedValue } from '../../../../vendor/scm/lib/hooks';
import { usePaintCatalog } from '../../paint/paintLineQueries';
import type { PaintCatalog } from '../../paint/paintLineTypes';

const TYPING_PAUSE_MS = 400;

export function useTryCatalog(settings: CalculationSettings | null): { catalog: PaintCatalog | undefined; failure: Error | null; retry: () => void } {
  const signature = settings ? JSON.stringify(settings) : '';
  const isSettled = useDebouncedValue(signature, TYPING_PAUSE_MS) === signature;
  const [sentSettings, setSentSettings] = useState(settings);
  if (settings && isSettled && JSON.stringify(sentSettings) !== signature) setSentSettings(settings);
  const query = usePaintCatalog(sentSettings !== null, sentSettings ?? undefined);
  const [lastCatalog, setLastCatalog] = useState<PaintCatalog>();
  const freshCatalog = sentSettings ? query.data : undefined;
  if (freshCatalog && freshCatalog !== lastCatalog) setLastCatalog(freshCatalog);
  return { catalog: freshCatalog ?? lastCatalog, failure: query.error, retry: () => void query.refetch() };
}
