import { type Env, fail } from '../_lib/db';
import { requireSession } from '../_lib/auth';

/**
 * POST /api/page-speed: how long pages took in this person's browser (engine/frontend/src/conts/page-speed.ts). Passed on to the IT Hub,
 * which adds them up for every system; nothing is kept here. The person is the signed-in one, never a value from the
 * request. A unit owner's timings are dropped: their names do not belong in the hub.
 */
const TIMEOUT_MS = 10_000;
const MAX_ROWS = 100;
const MAX_BODY = 64 * 1024;
const NUMBERS = ['n', 'total_ms', 'worst_ms', 'slow_n', 'stuck_n'] as const;

/** The rows with nothing but their own fields, or null when any of them is not one. */
function cleanRows(rows: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return null;
  const out: Record<string, unknown>[] = [];
  for (const row of rows as (Record<string, unknown> | null)[]) {
    const { page, device } = (row ?? {}) as Record<string, unknown>;
    if (typeof page !== 'string' || page.length < 1 || page.length > 120 || !/^(\/|phone:)/.test(page)) return null;
    if (device !== 'phone' && device !== 'desktop') return null;
    if (NUMBERS.some(k => !Number.isSafeInteger(row![k]) || (row![k] as number) < 0)) return null;
    out.push({ page, device, ...Object.fromEntries(NUMBERS.map(k => [k, row![k]])) });
  }
  return out;
}

const isCount = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const COUNTS = ['n', 'over_1500', 'over_2000', 'failed_n'] as const;
const SLOW_NUMBERS = ['slow_n', 'failed_n', 'worst_ms'] as const;

/** The requests behind those pages with nothing but their own fields, or null when there are none or they are not that:
 *  the page timings go on without them. */
function cleanRequests(given: unknown): Record<string, unknown> | null {
  const sent = given as Record<string, unknown> | null | undefined;
  if (!sent || !Array.isArray(sent.slow) || sent.slow.length > MAX_ROWS || !COUNTS.every(k => isCount(sent[k]))) return null;
  const slow: Record<string, unknown>[] = [];
  for (const row of sent.slow as (Record<string, unknown> | null)[]) {
    const { page, device, path } = (row ?? {}) as Record<string, unknown>;
    if (![page, path].every(name => typeof name === 'string' && name.length <= 120 && name.startsWith('/'))) return null;
    if ((device !== 'phone' && device !== 'desktop') || !SLOW_NUMBERS.every(k => isCount(row![k]))) return null;
    slow.push({ page, device, path, ...Object.fromEntries(SLOW_NUMBERS.map(k => [k, row![k]])) });
  }
  return { ...Object.fromEntries(COUNTS.map(k => [k, sent[k]])), slow };
}

/** One try only: the hub adds what it gets, so a second try would count twice. */
async function passOn(base: string, key: string, body: string) {
  try {
    const res = await fetch(`${base}/api/v1/sys/page-speed`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.warn('Page timings not taken by the IT Hub', res.status);
  } catch (e) {
    console.warn('Page timings not sent to the IT Hub', e instanceof Error ? e.message : e);
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const taken = new Response(null, { status: 204 });
  if (session.role === 'owner') return taken;

  const text = await request.text().catch(() => '');
  let body: { rows?: unknown; requests?: unknown } | null = null;
  try { if (text.length <= MAX_BODY) body = JSON.parse(text); } catch { /* answered below */ }
  const rows = cleanRows(body?.rows);
  if (!rows) return fail('VALIDATION', 'These page timings could not be read.');

  const requests = cleanRequests(body?.requests);

  const base = (env.IT_HUB_URL ?? '').trim().replace(/\/+$/, '');
  const key = (env.IT_HUB_API_KEY ?? '').trim();
  if (base && key && (rows.length > 0 || requests)) {
    const person = { key: session.userId.slice(0, 60), name: (session.fullName || 'Staff').slice(0, 80) };
    waitUntil(passOn(base, key, JSON.stringify({ person, rows, ...(requests && { requests }) })));
  }
  return taken;
};
