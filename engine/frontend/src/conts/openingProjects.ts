// The project list's figures are asked for while the sign-in is still being checked, as openingRequests.ts does for the
// sales orders (its own file, so opening an order does not load the project screens).
import { buildQueryKey } from "../hooks/useQuery";
import { getActiveCompanyId, hasStoredCompanySelection } from "../lib/activeCompany";
import { queryClient } from "../lib/queryClient";
import { listBoardQuery, listOrdersQuery, listStepsQuery, orderColumnsWereShown } from "../pages/renovation-beta/projectListQueries";

/** A failure is left for the page's own request to report. */
export function startOpeningProjects(): void {
  // Which company is asked for is not known yet: a page of the wrong one must never be kept.
  if (getActiveCompanyId() === null && hasStoredCompanySelection()) return;
  void queryClient.prefetchQuery({ queryKey: buildQueryKey(listBoardQuery.key), queryFn: listBoardQuery.read });
  void queryClient.prefetchQuery({ queryKey: buildQueryKey(listStepsQuery.key), queryFn: listStepsQuery.read });
  if (orderColumnsWereShown()) void queryClient.prefetchQuery({ queryKey: buildQueryKey(listOrdersQuery.key), queryFn: listOrdersQuery.read });
}
