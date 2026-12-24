import { useCallback, useState } from "react";

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}

export function useServerSort(onChange?: () => void) {
  const [sort, setSort] = useState<SortState | null>(null);

  const handleSortChange = useCallback(
    (next: SortState | null) => {
      setSort(next);
      onChange?.();
    },
    [onChange]
  );

  return {
    sort,
    sortParams: {
      sort_by: sort?.key,
      sort_dir: sort?.dir,
    } as { sort_by?: string; sort_dir?: SortDir },
    handleSortChange,
  };
}
