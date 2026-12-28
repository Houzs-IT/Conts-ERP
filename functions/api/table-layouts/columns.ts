import { type Env, one, json, fail, nowIso } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { TABLE_KEY, WORKING_NAME, cleanColumns, mayUseViews } from '../../_lib/tableLayouts';

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayUseViews(session.role)) return fail('FORBIDDEN', 'Saved views are not available on this account.', 403);
  const b = await request.json<any>().catch(() => null);
  const table = String(b?.table ?? '');
  if (!TABLE_KEY.test(table)) return fail('VALIDATION', 'Say which table.', 422);
  const columns = cleanColumns(b?.columns);
  if (typeof columns === 'string') return fail('VALIDATION', columns, 422);
  if (!columns.length) return fail('VALIDATION', 'Say which columns.', 422);

  const now = nowIso();
  const row = await one<{ updated_at: string }>(env, `INSERT INTO table_layouts (id, table_key, user_id, name, is_default, layout, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, false, ?::text::jsonb, ?, ?, ?)
    ON CONFLICT (table_key, (COALESCE(user_id, '')), (lower(btrim(name)))) DO UPDATE SET layout = EXCLUDED.layout, updated_at = EXCLUDED.updated_at
    RETURNING updated_at`,
    crypto.randomUUID(), table, session.userId, WORKING_NAME, JSON.stringify({ columns, sort: null, pageSize: null, filters: {} }),
    session.userId, now, now);
  return json({ ok: true, at: row?.updated_at ?? now });
};
