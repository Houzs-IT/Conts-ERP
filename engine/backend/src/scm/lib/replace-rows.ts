import { runScmPgCommand } from './pg-supabase-transaction';

export async function replaceRowsInOneTransaction(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  c: any,
  table: string,
  match: Readonly<Record<string, string | number>>,
  rows: ReadonlyArray<Record<string, unknown>>,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const res = await runScmPgCommand(c, async (tx) => {
    let del = tx.from(table).delete();
    for (const [k, v] of Object.entries(match)) del = del.eq(k, v);
    const { error: dErr } = await del;
    if (dErr) return c.json({ error: 'replace_failed', reason: dErr.message }, 500);
    if (rows.length > 0) {
      const { error: iErr } = await tx.from(table).insert(rows as Record<string, unknown>[]);
      if (iErr) return c.json({ error: 'replace_failed', reason: iErr.message }, 500);
    }
    return c.json({ ok: true });
  });
  if (res.ok) return { ok: true };
  const j = (await res.json().catch(() => ({}))) as { reason?: string; message?: string; error?: string };
  return { ok: false, reason: j.reason ?? j.message ?? j.error ?? `rolled back (${res.status})` };
}
