import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";

export const GLOBAL_SEARCH_MIN_LENGTH = 1;
export const GLOBAL_SEARCH_DEBOUNCE_MS = 250;

export type SearchHitType =
  | "project"
  | "assr_case"
  | "user"
  | "sales_order"
  | "product"
  | "purchase_order"
  | "grn"
  | "delivery_order"
  | "sales_invoice"
  | "purchase_invoice";

export interface SearchHit {
  type: SearchHitType;
  id: string | number;
  title: string;
  subtitle?: string | null;
  date?: string | null;
  link: string;
}

const DEGRADED_LABEL: Record<SearchHitType, string> = {
  sales_order: "Sales Orders",
  purchase_order: "Purchase Orders",
  grn: "GRNs",
  delivery_order: "Delivery Orders",
  sales_invoice: "Sales Invoices",
  purchase_invoice: "Purchase Invoices",
  project: "Projects",
  assr_case: "Service Cases",
  product: "Products",
  user: "People",
};

export function degradedSearchNotice(degraded: SearchHitType[]): string | null {
  if (degraded.length === 0) return null;
  const names = degraded.map((t) => DEGRADED_LABEL[t] ?? t).join(", ");
  return `Could not search ${names} just now — results below are incomplete.`;
}

type SearchState =
  | { term: string; status: "idle" | "loading"; hits: SearchHit[]; error: null; degraded: SearchHitType[] }
  | { term: string; status: "success"; hits: SearchHit[]; error: null; degraded: SearchHitType[] }
  | { term: string; status: "error"; hits: SearchHit[]; error: string; degraded: SearchHitType[] };

export function useGlobalSearchResults(query: string) {
  const term = useMemo(() => query.trim(), [query]);
  const [state, setState] = useState<SearchState>({
    term: "",
    status: "idle",
    hits: [],
    error: null,
    degraded: [],
  });

  useEffect(() => {
    if (term.length < GLOBAL_SEARCH_MIN_LENGTH) {
      setState({ term, status: "idle", hits: [], error: null, degraded: [] });
      return;
    }

    setState({ term, status: "loading", hits: [], error: null, degraded: [] });
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.get<{ hits: SearchHit[]; degraded?: SearchHitType[] }>(
          `/api/search?q=${encodeURIComponent(term)}`,
          { signal: ctrl.signal },
        );
        if (!ctrl.signal.aborted) {
          setState({
            term,
            status: "success",
            hits: response.hits ?? [],
            error: null,
            degraded: response.degraded ?? [],
          });
        }
      } catch (error) {
        if (ctrl.signal.aborted) return;
        setState({
          term,
          status: "error",
          hits: [],
          error:
            error instanceof Error
              ? error.message
              : "Search isn't working right now. Please try again.",
          degraded: [],
        });
      }
    }, GLOBAL_SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [term]);

  const current: SearchState =
    state.term === term
      ? state
      : term.length >= GLOBAL_SEARCH_MIN_LENGTH
        ? { term, status: "loading", hits: [], error: null, degraded: [] }
        : { term, status: "idle", hits: [], error: null, degraded: [] };

  return {
    term,
    hits: current.hits,
    loading: current.status === "loading",
    error: current.status === "error" ? current.error : null,
    degradedNotice: degradedSearchNotice(current.degraded),
  };
}
