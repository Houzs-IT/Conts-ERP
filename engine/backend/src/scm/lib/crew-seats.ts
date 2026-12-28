export type CrewSeatIds = {
  driver1Id: string | null;
  driver2Id: string | null;
  helper1Id: string | null;
  helper2Id: string | null;
  lorryId: string | null;
};

const asId = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

export function resolveCrewSeats(
  body: Record<string, unknown>,
  before: Record<string, unknown>,
): CrewSeatIds {
  const seat = (key: string, beforeCol: string): string | null =>
    (key in body ? asId(body[key]) : ((before[beforeCol] as string | null) ?? null));
  return {
    driver1Id: seat('driver1Id', 'driver_1_id'),
    driver2Id: seat('driver2Id', 'driver_2_id'),
    helper1Id: seat('helper1Id', 'helper_1_id'),
    helper2Id: seat('helper2Id', 'helper_2_id'),
    lorryId: seat('lorryId', 'lorry_id'),
  };
}
