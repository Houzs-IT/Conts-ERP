import { useCallback, useState } from 'react';

export type VisibleRows<T> = {
  onFilteredRowsChange: (rows: T[]) => void;
  rows: T[];
  filtered: boolean;
};

export function useVisibleRows<T>(rows: T[]): VisibleRows<T> {
  const [reported, setReported] = useState<T[] | null>(null);

  const onFilteredRowsChange = useCallback((next: T[]) => setReported(next), []);

  const filtered = reported !== null && reported.length !== rows.length;

  return { onFilteredRowsChange, rows: reported ?? rows, filtered };
}
