export const FLEET_ROUTE_COLORS: readonly string[] = [
  '#2563eb',
  '#dc2626',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#65a30d',
  '#ea580c',
  '#4f46e5',
];

export function assignRouteColors(tripIds: string[]): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  for (const id of tripIds) {
    if (out.has(id)) continue;
    out.set(id, FLEET_ROUTE_COLORS[i % FLEET_ROUTE_COLORS.length]);
    i += 1;
  }
  return out;
}

export function routeColorFor(colors: Map<string, string>, tripId: string): string {
  return colors.get(tripId) ?? FLEET_ROUTE_COLORS[0];
}
