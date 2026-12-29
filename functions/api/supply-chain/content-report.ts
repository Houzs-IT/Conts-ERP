import { type Env, fail, json, nowIso, one, run } from '../../_lib/db';
import { hasColumn } from '../../_lib/auth';
import { peopleWithAccess } from '../../_lib/access';
import { notifyUsers } from '../../_lib/notify';
import { scmEngineConfigured, verifyEngineStatement } from '../../_lib/scmEngine';

/**
 * POST /api/supply-chain/content-report: the supply chain engine passing on a staff member's report of a project chat
 * message or of the person who wrote it (engine/backend/src/conts/content-report.ts, which has already checked that the
 * reporter can see the message). No cookie: the engine's statement, signed with the sign-on secret only the two servers
 * hold and at most a minute old, names the reporter. Stored once (migration 0577) and told to everyone with Full on
 * Users and roles, never to the person reported.
 */
const REASONS: Record<string, string> = {
  rude: 'Rude or threatening', sexual: 'Sexual', spam: 'Not work related or spam', other: 'Something else',
};
export const REPORTS_PER_HOUR = 10;
const SENT_TOO_MANY = 'You have sent many reports. Please tell your manager.';

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.SCM_ENGINE_SSO_SECRET;
  if (!scmEngineConfigured(env) || !secret) return fail('NOT_CONFIGURED', 'Reports are not set up here. Please tell your manager.', 501);
  const body = await request.json<Record<string, unknown>>().catch(() => null);
  const asked = typeof body?.statement === 'string' ? await verifyEngineStatement(secret, body.statement, 'content-report') : null;
  if (!body || !asked) return fail('UNAUTHENTICATED', 'The request could not be verified.', 401);

  const reason = text(body.reason, 10), about = body.about === 'person' ? 'person' : 'message';
  const ref = text(body.ref, 60), company = text(body.company, 20), authorEmail = text(body.authorEmail, 200).toLowerCase();
  if (!Object.hasOwn(REASONS, reason) || !ref) return fail('VALIDATION', 'Choose a reason.', 422);

  const reporter = await one<{ id: string; full_name: string | null }>(env,
    'SELECT id, full_name FROM users WHERE lower(email) = ? AND is_active = 1', asked.email);
  if (!reporter) return fail('FORBIDDEN', 'Your account cannot send reports here. Please tell your manager.', 403);
  const reported = authorEmail
    ? await one<{ id: string; full_name: string | null }>(env, 'SELECT id, full_name FROM users WHERE lower(email) = ?', authorEmail)
    : null;
  const reportedName = reported?.full_name || text(body.authorName, 120) || 'Unknown';
  const note = text(body.note, 500), excerpt = text(body.excerpt, 300);
  const key = `content-report:${reporter.id}:${ref}:${about}`;
  const anHourAgo = new Date(Date.now() - 3_600_000).toISOString();

  if (await hasColumn(env, 'content_reports', 'id')) {
    const sent = await one<{ n: number }>(env,
      'SELECT count(*) AS n FROM content_reports WHERE reporter_id = ? AND created_at > ?', reporter.id, anHourAgo);
    if (Number(sent?.n ?? 0) >= REPORTS_PER_HOUR) return fail('RATE_LIMITED', SENT_TOO_MANY, 429);
    await run(env, `INSERT INTO content_reports (id, reporter_id, reported_id, reported_name, company, source, ref, about, reason, note, excerpt, created_at)
      VALUES (?, ?, ?, ?, ?, 'project_chat', ?, ?, ?, ?, ?, ?) ON CONFLICT (reporter_id, source, ref, about) DO NOTHING`,
      crypto.randomUUID(), reporter.id, reported?.id ?? null, reportedName, company, ref, about, reason, note || null, excerpt || null, nowIso());
  } else {
    // Before migration 0577 the notices are the only record, so they are also what the limit counts.
    const sent = await one<{ n: number }>(env,
      'SELECT count(DISTINCT dedupe_key) AS n FROM user_notifications WHERE dedupe_key LIKE ? AND created_at > ?',
      `content-report:${reporter.id}:%`, anHourAgo);
    if (Number(sent?.n ?? 0) >= REPORTS_PER_HOUR) return fail('RATE_LIMITED', SENT_TOO_MANY, 429);
  }

  const managers = (await peopleWithAccess(env, 'users', 'full')).map(p => p.id).filter(id => id !== reported?.id);
  // The notice's own key stops a second copy when the same report is sent again.
  await notifyUsers(env, managers, {
    kind: 'content.reported',
    title: `Report: ${REASONS[reason]}`,
    body: [
      `${reporter.full_name || asked.email} reported ${about === 'person' ? `${reportedName}` : `a message from ${reportedName}`} in a project chat.`,
      excerpt ? `Message: ${excerpt}` : '',
      note ? `Note: ${note}` : '',
    ].filter(Boolean).join('\n'),
    link: '/system/users',
    entityTable: 'content_reports',
    entityId: ref,
    dedupeKey: key,
  });
  const told = await one<{ n: number }>(env, 'SELECT count(*) AS n FROM user_notifications WHERE dedupe_key = ?', key);
  if (!Number(told?.n ?? 0)) return fail('NOT_SENT', 'The report could not be sent. Please tell your manager.', 500);
  return json({ ok: true });
};
