export const SO_TAB_STATUSES: Record<string, string[]> = {
  DRAFT:         ['DRAFT'],
  CONFIRMED:     ['CONFIRMED'],
  RENO_CONFIRMED:   ['RENO_CONFIRMED'],
  RENO_IN_PROGRESS: ['RENO_IN_PROGRESS'],
  RENO_COMPLETED:   ['RENO_COMPLETED'],
  IN_PRODUCTION: ['IN_PRODUCTION'],
  READY_TO_SHIP: ['READY_TO_SHIP'],
  DELIVERED:     ['SHIPPED', 'DELIVERED'],
  INVOICED:      ['INVOICED'],
  CLOSED:        ['CLOSED'],
  ON_HOLD:       ['ON_HOLD'],
  CANCELLED:     ['CANCELLED'],
};

export const SO_STAGE_TAB_STATUSES: Record<string, string[]> = {
  CONTRACT:    ['CONFIRMED', 'RENO_CONFIRMED'],
  IN_PROGRESS: ['RENO_IN_PROGRESS', 'IN_PRODUCTION', 'READY_TO_SHIP'],
  COMPLETED:   ['RENO_COMPLETED', 'SHIPPED', 'DELIVERED', 'INVOICED'],
};

export function soStatusesForTab(tab: string): string[] {
  return SO_STAGE_TAB_STATUSES[tab] ?? SO_TAB_STATUSES[tab] ?? [tab];
}

export function soTabCounts(byStatus: Record<string, number>): Record<string, number> {
  const all = Object.values(byStatus).reduce((s, n) => s + n, 0);
  const counts: Record<string, number> = { all };
  const sum = (members: string[]) => members.reduce((n, m) => n + (byStatus[m] ?? 0), 0);
  let known = 0;
  for (const [tab, members] of Object.entries(SO_TAB_STATUSES)) {
    const n = sum(members);
    counts[tab.toLowerCase()] = n;
    known += n;
  }
  for (const [tab, members] of Object.entries(SO_STAGE_TAB_STATUSES)) counts[tab.toLowerCase()] = sum(members);
  counts.other = all - known;
  return counts;
}
