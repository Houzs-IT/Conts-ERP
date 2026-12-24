import { paginateAll } from './paginate-all';

export function distinctNames(rows: ReadonlyArray<{ debtor_name: string | null }>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rows) {
    const name = (r.debtor_name ?? '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

export async function readDistinctCustomerNames(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout
  page: (from: number, to: number) => any,
): Promise<{ names: string[]; error: string | null }> {
  const { data, error } = await paginateAll<{ debtor_name: string | null }>(page);
  if (error) return { names: [], error: error.message };
  return { names: distinctNames(data ?? []), error: null };
}
