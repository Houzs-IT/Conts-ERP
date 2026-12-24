export type StaffAgentSb = {
  from(table: string): {
    select(cols: string): {
      eq(col: string, val: unknown): { maybeSingle(): PromiseLike<{ data: unknown }> };
    };
  };
};

export function soAgentToStamp(
  suppliedAgent: unknown,
  salespersonName: string | null,
): string | null {
  const supplied = typeof suppliedAgent === 'string' ? suppliedAgent.trim() : '';
  if (supplied) return supplied;
  const derived = (salespersonName ?? '').trim();
  return derived || null;
}

export async function readStaffAgentName(
  sb: StaffAgentSb,
  staffId: string | null | undefined,
): Promise<string | null> {
  return (await readStaffForStamp(sb, staffId))?.name ?? null;
}

export async function readStaffForStamp(
  sb: StaffAgentSb,
  staffId: string | null | undefined,
): Promise<{ name: string | null; venueId: string | null } | null> {
  const id = typeof staffId === 'string' ? staffId.trim() : '';
  if (!id) return null;
  try {
    const { data } = await sb.from('staff').select('name, venue_id').eq('id', id).maybeSingle();
    const row = data as { name?: string | null; venue_id?: string | null } | null;
    if (!row) return null;
    return {
      name: (row.name ?? '').trim() || null,
      venueId: (row.venue_id as string | null) ?? null,
    };
  } catch {
    return null;
  }
}

export async function followSalespersonToAgent(
  sb: StaffAgentSb,
  updates: Record<string, unknown>,
  body: Record<string, unknown>,
): Promise<void> {
  if (typeof updates.salesperson_id !== 'string' || updates.agent !== undefined) return;
  const followed = await readStaffAgentName(sb, updates.salesperson_id);
  if (!followed) return;
  updates.agent = followed;
  body.agent = followed;
}
