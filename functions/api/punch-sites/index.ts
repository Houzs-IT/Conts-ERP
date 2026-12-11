import { z } from 'zod';
import { mayWork } from '../../_lib/access';
import { type Env, all, run, json, fail, audit, nowIso } from '../../_lib/db';
import { requireSession, isFieldRole } from '../../_lib/auth';
import { hasPunchSiteToggle, isRenovationLocationChecked, RENOVATION_LOCATION_CHECK_KEY } from '../../_lib/attendance';
import { ON_SITE_METRES } from '../../_lib/attendanceCalc';
import { toSite, SITE_COLS, NOT_MIGRATED_SITES, type PunchSiteRow } from '../../_lib/punchSites';

const MANAGE = ['management'];
const renovationCheckInput = z.object({ renovationCheck: z.boolean({ error: 'Say whether to check Renovation punches.' }) });

/** GET /api/punch-sites — every building with its map location and punch radius, those with a location first, for
 *  Employees > Hours > Punch Sites. A building without a location cannot read as on site. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role) || session.role === 'owner') return fail('FORBIDDEN', 'Punch sites are kept by the office.', 403);
  if (!(await hasPunchSiteToggle(env))) return fail('NOT_MIGRATED', NOT_MIGRATED_SITES, 503);
  const [rows, renovationCheck] = await Promise.all([
    all<PunchSiteRow>(env, `SELECT ${SITE_COLS} FROM properties ORDER BY NOT punch_site_active, (latitude IS NULL OR longitude IS NULL), name`),
    isRenovationLocationChecked(env),
  ]);
  return json({ data: rows.map(toSite), defaultRadiusM: ON_SITE_METRES, renovationCheck });
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayWork(session, MANAGE)) return fail('FORBIDDEN', 'Your access does not include punch sites.', 403);
  const parsed = renovationCheckInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail('VALIDATION', 'Some fields need a fix.', 422, { renovationCheck: parsed.error.issues[0]?.message ?? 'Say whether to check Renovation punches.' });
  const before = await isRenovationLocationChecked(env);
  const value = parsed.data.renovationCheck ? 'on' : 'off';
  await run(env, 'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    RENOVATION_LOCATION_CHECK_KEY, value, nowIso());
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'settings.update', entityTable: 'settings', entityId: RENOVATION_LOCATION_CHECK_KEY,
    before: { renovationCheck: before }, after: { renovationCheck: parsed.data.renovationCheck } });
  return json({ renovationCheck: parsed.data.renovationCheck });
};
