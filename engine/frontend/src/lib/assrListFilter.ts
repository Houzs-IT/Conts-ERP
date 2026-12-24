export const ASSR_LIST_FILTER_KEY = "houzs.assrListFilter.v1";

export interface AssrListFilter {
  search: string;
  stage: string;
}

const EMPTY: AssrListFilter = { search: "", stage: "ALL" };

export function readAssrListFilter(): AssrListFilter {
  try {
    const raw = sessionStorage.getItem(ASSR_LIST_FILTER_KEY);
    if (!raw) return EMPTY;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return EMPTY;
    const p = parsed as Partial<AssrListFilter>;
    const search = typeof p.search === "string" && p.search.length <= 200 ? p.search : "";
    const stage = typeof p.stage === "string" && p.stage.length <= 40 ? p.stage : "ALL";
    return { search, stage };
  } catch {
    return EMPTY;
  }
}

export function writeAssrListFilter(next: AssrListFilter): void {
  try {
    if (next.search === "" && (next.stage === "ALL" || next.stage === "")) {
      sessionStorage.removeItem(ASSR_LIST_FILTER_KEY);
      return;
    }
    sessionStorage.setItem(
      ASSR_LIST_FILTER_KEY,
      JSON.stringify({ search: next.search, stage: next.stage }),
    );
  } catch {
    // storage disabled (private mode) — the filter just won't survive Back
  }
}
