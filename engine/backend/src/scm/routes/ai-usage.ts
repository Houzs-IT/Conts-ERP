import { Hono } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { requireActiveCompanyId } from '../lib/companyScope';
import { loadAiUsageReport, loadRecentAiFailures } from '../../services/aiUsage';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context, untyped as in the routes it sits beside */
export const aiUsageHandler = async (c: any): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const raw = Number(c.req.query('months') ?? 6);
  const months = Number.isFinite(raw) ? Math.min(24, Math.max(1, Math.trunc(raw))) : 6;
  try {
    const [report, failures] = await Promise.all([
      loadAiUsageReport(c.env.DB, co.companyId, months, new Date()),
      loadRecentAiFailures(c.env.DB, co.companyId),
    ]);
    return c.json({ ...report, recentFailures: failures });
  } catch (e) {
    console.error('[ai-usage] report failed:', e instanceof Error ? e.message : e);
    return c.json({ error: 'load_failed', message: 'AI usage could not be read. Try again in a moment.' }, 500);
  }
};

export const aiUsageRoutes = new Hono();
aiUsageRoutes.use('*', supabaseAuth);
aiUsageRoutes.get('/ai-usage', aiUsageHandler);
