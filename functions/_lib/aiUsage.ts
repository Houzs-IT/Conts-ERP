/**
 * One row per Anthropic call the rental side makes, in the same table as the supply chain engine's calls
 * (public.ai_usage_events, engine/backend/src/services/aiUsage.ts), so one screen and one total cover both. pos_app has
 * no right on that table; the function pos.record_ai_usage (migration 0593) adds the row and sets its company.
 *
 * Written after the response, so nobody waits for it, and never an error for the person: a row that cannot be written
 * (the migration not applied yet, the database busy) is one log line. Only counts are kept, never what was asked or answered.
 */
import { type Env, afterResponse, run } from './db';

export type WaitUntil = (p: Promise<unknown>) => void;
/** What is recorded: the name the AI usage screen gives a label to (AI_FEATURE_LABELS in the engine). */
export interface AiCall { feature: 'guest_message_draft' | 'review_reply_draft'; waitUntil: WaitUntil }

/** The values of one row. `body` is the answer's text, or the error when the call itself failed (status null). */
export function usageValues(feature: string, model: string, status: number | null, body: unknown): unknown[] {
  let answer: { model?: unknown; usage?: Record<string, unknown>; error?: { type?: string; message?: string } } | null = null;
  if (typeof body === 'string') try { const v = JSON.parse(body); if (v && typeof v === 'object') answer = v; } catch { /* not JSON: an error */ }
  const ok = status !== null && status >= 200 && status < 300 && !!answer && !answer.error;
  const n = (k: string) => Math.max(0, Math.round(Number(answer?.usage?.[k]) || 0));
  const error = ok ? null
    : answer?.error ? `${answer.error.type ?? 'error'}: ${answer.error.message ?? ''}`
    : body instanceof Error ? `${body.name}: ${body.message}`
    : `HTTP ${status}`;
  return [feature, typeof answer?.model === 'string' ? answer.model : model, n('input_tokens'), n('output_tokens'),
    n('cache_read_input_tokens'), n('cache_creation_input_tokens'), ok, error?.slice(0, 500) ?? null, status];
}

export function recordAiCall(env: Env, call: AiCall, model: string, status: number | null, body: unknown): void {
  try {
    const values = usageValues(call.feature, model, status, body);
    void afterResponse(call.waitUntil, () => run(env, 'SELECT pos.record_ai_usage(?, ?, ?, ?, ?, ?, ?, ?, ?)', ...values)
      .catch(e => console.warn(`[ai-usage] ${call.feature} not recorded:`, e instanceof Error ? e.message : e)));
  } catch (e) {
    console.warn(`[ai-usage] ${call.feature} not recorded:`, e instanceof Error ? e.message : e);
  }
}
