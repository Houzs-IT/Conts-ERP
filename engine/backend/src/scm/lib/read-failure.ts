import { HTTPException } from 'hono/http-exception';

function safeJson(err: unknown): string {
  try {
    const s = JSON.stringify(err, Object.getOwnPropertyNames(Object(err)));
    if (s && s !== '{}') return s.length > 400 ? `${s.slice(0, 400)}…` : s;
  } catch { /* circular / exotic — fall through */ }
  return `<${typeof err}> ${String(err)}`;
}

export function describeReadError(
  err: unknown,
  ctx: Readonly<Record<string, string | number>> = {},
): string {
  const e = (typeof err === 'object' && err !== null ? err : {}) as Record<string, unknown>;
  const field = (k: string): string | null => {
    const v = e[k];
    return typeof v === 'string' && v.trim() !== '' ? `${k}=${v.trim()}` : null;
  };
  const parts: string[] = [];
  for (const k of ['message', 'code', 'details', 'hint']) {
    const f = field(k);
    if (f) parts.push(f);
  }
  if (!field('message')) parts.push('message=<empty>', `raw=${safeJson(err)}`);
  for (const [k, v] of Object.entries(ctx)) parts.push(`${k}=${v}`);
  return parts.join(' ');
}

export type ReadFailureBody = { error: 'load_failed'; stage: string; reason: string };

const STAGE_LABEL: Record<string, string | undefined> = {
  warehouses: 'the warehouse list',
  sales_orders: 'the sales orders',
  delivered_sum: 'delivery progress',
};

export function readFailure(
  stage: string,
  err: unknown,
  ctx: Readonly<Record<string, string | number>> = {},
): ReadFailureBody {
  // eslint-disable-next-line no-console
  console.error(`[scm] ${stage} read failed: ${describeReadError(err, ctx)}`);
  return {
    error: 'load_failed',
    stage,
    reason: `Could not load ${STAGE_LABEL[stage] ?? stage}. Please try again — if it keeps failing, report code "${stage}".`,
  };
}

export function readFailureError(
  stage: string,
  err: unknown,
  ctx: Readonly<Record<string, string | number>> = {},
): HTTPException {
  const body = readFailure(stage, err, ctx);
  return new HTTPException(500, {
    message: body.reason,
    cause: err,
    res: new Response(JSON.stringify(body), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    }),
  });
}

export function noteDegradedRead(stage: string, err: unknown): void {
  if (!err) return;
  // eslint-disable-next-line no-console
  console.error(`[scm] ${stage} read failed; page degraded: ${describeReadError(err)}`);
}
