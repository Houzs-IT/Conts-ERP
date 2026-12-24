import { dpNoPrefix, formatDpNo, nextDpSeq, plateLetters } from './dp-no';

type Sb = any;

export function dayPrefix(isoDate: string): string {
  const m = String(isoDate ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `DP-${m[1].slice(2)}${m[2]}${m[3]}-` : 'DP-000000-';
}

export function collectDpNos(rows: unknown): string[] {
  return ((rows ?? []) as Array<{ dp_no?: unknown; dpNo?: unknown }>)
    .map((r) => r?.dp_no ?? r?.dpNo)
    .filter((x): x is string => typeof x === 'string' && x.length > 0);
}

export async function plateForLorry(sb: Sb, lorryId: string | null | undefined): Promise<string | null> {
  if (!lorryId) return null;
  const r = await sb.from('lorries').select('plate').eq('id', lorryId).maybeSingle();
  const plate = (r.data as { plate?: string } | null)?.plate;
  return typeof plate === 'string' && plate.trim() !== '' ? plate : null;
}

export async function mintNextDpNo(
  sb: Sb,
  args: { tripDate: string; plate: string },
): Promise<string | null> {
  const like = `${dayPrefix(args.tripDate)}%`;
  try {
    const [stops, orders] = await Promise.all([
      sb.from('trip_stops').select('dp_no').like('dp_no', like),
      sb.from('dp_orders').select('dp_no').like('dp_no', like),
    ]);
    if (stops.error || orders.error) return null;
    const existing = [...collectDpNos(stops.data), ...collectDpNos(orders.data)];
    const prefix = dpNoPrefix(args.tripDate, args.plate);
    return formatDpNo(prefix, nextDpSeq(existing, prefix));
  } catch {
    return null;
  }
}

export async function mintDpNoForLorry(
  sb: Sb,
  args: { tripDate: string; lorryId: string | null | undefined },
): Promise<string | null> {
  const plate = await plateForLorry(sb, args.lorryId);
  if (!plate) return null;
  return mintNextDpNo(sb, { tripDate: args.tripDate, plate });
}

export { plateLetters };
