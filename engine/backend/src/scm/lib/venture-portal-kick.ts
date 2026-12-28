import type { Context, Next } from 'hono';
import type { Env } from '../env';
import { kickVenturePortalDrain } from './venture-portal-outbox';
import { pushVenturePortalCatalogueOnChange } from './venture-portal-catalogue';

export function venturePortalKick() {
  return async (c: Context<{ Bindings: Env }>, next: Next) => {
    await next();
    try {
      const method = c.req.method.toUpperCase();
      if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
      if (c.res.status < 200 || c.res.status > 299) return;

      let ctx: { waitUntil(p: Promise<unknown>): void } | null = null;
      try {
        ctx = c.executionCtx;
      } catch {
        ctx = null;
      }

      kickVenturePortalDrain(c.env, ctx, (env) => pushVenturePortalCatalogueOnChange(env));
    } catch (e) {
      console.error('[vp-kick] middleware', String((e as Error | undefined)?.message ?? e));
    }
  };
}
