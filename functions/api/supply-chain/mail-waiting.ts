import { type Env, json, fail } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { levelsFor } from '../../_lib/access';
import { scmEngineConfigured, mayUseScmEngine, mailWaitingAssertion } from '../../_lib/scmEngine';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayUseScmEngine(session)) return fail('FORBIDDEN', 'Your account does not have access to Mail Center.', 403);
  if (!scmEngineConfigured(env)) return fail('NOT_CONFIGURED', 'Mail Center is not set up on this environment.', 501);
  const levels = await levelsFor(env, session);
  if ((levels.mail ?? 'none') === 'none') return fail('FORBIDDEN', 'Your access does not include Mail Center.', 403);

  const list = new URL(request.url).searchParams.get('list') === '1';
  let res: Response;
  try {
    res = await fetch(`${env.SCM_ENGINE_API!.replace(/\/+$/, '')}/api/conts-mail-waiting${list ? '?list=1' : ''}`, {
      method: 'POST', headers: { 'x-conts-mail': await mailWaitingAssertion(env, session, levels) }, signal: AbortSignal.timeout(6000),
    });
  } catch {
    return fail('ENGINE_UNREACHABLE', 'Mail Center could not be reached. Try again in a moment.', 502);
  }
  const b = await res.json<{ count?: unknown; opened?: unknown; note?: unknown; threads?: unknown }>().catch(() => null);
  if (res.status === 401 || res.status === 403) return fail('FORBIDDEN', 'Your account does not have access to Mail Center.', 403);
  if (res.status === 404) return fail('ENGINE_OUTDATED', 'Mail Center cannot report this count yet (the engine needs its update).', 502);
  if (!res.ok || !b) return fail('ENGINE_REFUSED', `Mail Center did not answer (${res.status}).`, 502);
  const headers = { 'cache-control': 'no-store' };
  if (b.opened === false || b.count === null) {
    return json({ count: null, opened: false, note: typeof b.note === 'string' ? b.note : 'Mail Center not opened yet.', target: '/mail' }, 200, headers);
  }
  const count = Number(b.count ?? 0);
  const threads = list && Array.isArray(b.threads) ? { threads: b.threads.slice(0, 10) } : {};
  return json({ count: Number.isFinite(count) && count > 0 ? count : 0, opened: true, target: '/mail', ...threads }, 200, headers);
};
