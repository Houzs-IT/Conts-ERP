export type PgLikeError = { code?: unknown; message?: unknown; details?: unknown } | null | undefined;

export type PgRuleRefusal = {
  status: 400 | 409;
  body: { error: string; message: string; pgCode: string };
};

function notNullField(err: { message?: unknown; details?: unknown }): string | null {
  const m = /column "([a-z0-9_]+)"/i.exec(String(err.message ?? ''));
  if (!m) return null;
  return m[1]!.replace(/_(sen|id)$/, '').replace(/_/g, ' ').trim() || null;
}

export function pgRuleRefusal(err: PgLikeError, subject = 'record'): PgRuleRefusal | null {
  if (!err) return null;
  const code = String(err.code ?? '');
  switch (code) {
    case '23505':
      return {
        status: 409,
        body: {
          error: 'duplicate_record',
          message: `This ${subject} would duplicate one that already exists (the same number or code is taken). Refresh the page and try again.`,
          pgCode: code,
        },
      };
    case '23503': {
      const stillUsed = /still referenced/i.test(String(err.details ?? '')) || /still referenced/i.test(String(err.message ?? ''));
      return {
        status: 409,
        body: stillUsed
          ? {
            error: 'still_in_use',
            message: `This ${subject} is still used by other records, so it cannot be changed this way. Remove those first.`,
            pgCode: code,
          }
          : {
            error: 'linked_record_missing',
            message: `Something this ${subject} points to no longer exists (an item, warehouse or document may have been removed). Refresh, pick it again and save.`,
            pgCode: code,
          },
      };
    }
    case '23514':
      return {
        status: 400,
        body: {
          error: 'value_not_allowed',
          message: `A value on this ${subject} is outside what is allowed, such as a quantity or amount below zero. Check the numbers and try again.`,
          pgCode: code,
        },
      };
    case '23502': {
      const field = notNullField(err);
      return {
        status: 400,
        body: {
          error: 'required_value_missing',
          message: field
            ? `This ${subject} is missing its ${field}. Fill it in and save again.`
            : `A required detail is missing on this ${subject}. Fill in every required box and save again.`,
          pgCode: code,
        },
      };
    }
    case '22P02':
      return {
        status: 400,
        body: {
          error: 'invalid_value',
          message: `A value on this ${subject} is not in the right format, such as text where a number or date belongs. Check what was entered and try again.`,
          pgCode: code,
        },
      };
    default:
      return null;
  }
}

export function dbWriteFailure(
  c: { json: (body: unknown, status: number) => Response },
  err: NonNullable<PgLikeError>,
  fallbackCode: string,
  subject = 'record',
): Response {
  const r = pgRuleRefusal(err, subject);
  if (r) return c.json(r.body, r.status);
  return c.json({ error: fallbackCode, reason: String(err.message ?? '') }, 500);
}
