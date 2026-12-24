import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";

export function useFocusFromUrl(onFocus: (id: number) => void): void {
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const raw = params.get("focus");
    if (!raw) return;
    const id = parseInt(raw, 10);
    if (!Number.isFinite(id)) return;
    onFocus(id);
    const next = new URLSearchParams(params);
    next.delete("focus");
    setParams(next, { replace: true });
    // Run only on mount — subsequent navigations are user-initiated.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
