import type { PickerGroup } from '../../vendor/scm/lib/suppliers-queries';

export interface GroupCount {
  label: string;
  /** Why the opened project lists fewer lines than its count; absent when nothing is missing. */
  why?: string;
}

/** The count beside a project in "Pick Sales Orders for this PO". The server counts a project's open lines before the
 *  stock check, so an opened project can list fewer: once its lines are read, the count says how many are still to
 *  order and the hover says why the rest are not listed (walk W3-31, "(4)" above "1 row"). */
export function groupCount(group: Pick<PickerGroup, 'matching' | 'total'>, isFiltered: boolean, toOrder: number | null): GroupCount {
  const counted = isFiltered ? group.matching : group.total;
  const label = isFiltered ? `${group.matching} of ${group.total}` : String(group.total);
  if (toOrder == null || toOrder >= counted) return { label };
  const rest = counted - toOrder;
  return {
    label: `${toOrder} to order of ${counted}`,
    why: `${counted} open line${counted === 1 ? '' : 's'} before the stock check; ${rest} not listed. A line is left out when stock or an open PO covers it, when it is not bought on a PO, or when its sales order is on hold.`,
  };
}
