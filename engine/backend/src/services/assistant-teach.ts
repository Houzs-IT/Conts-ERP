import type { Env } from '../types';
import { AGENT_FAMILIES, addAgentFeedback, type AgentFamily } from './agent-console';

export const AGENT_LABELS: Record<AgentFamily, string> = {
  OF: 'Order fulfilment',
  DELIVERY: 'Delivery planning',
  COLLECTION: 'Receivables / collection',
  PROCUREMENT: 'Procurement / purchasing',
  SI: 'Sales intelligence',
  DOCUMENT: 'Document flow',
  CS: 'Customer service',
  PMS: 'Roadshow / Project',
};

export function agentLabel(family: string): string {
  return (AGENT_LABELS as Record<string, string>)[family] ?? family;
}

export type RouterDecision =
  | { kind: 'teach'; family: AgentFamily; instruction: string }
  | { kind: 'ask'; keys: string[] };

export function parseRouterDecision(
  raw: string,
  validFamilies: readonly string[],
  validKeys: readonly string[],
): RouterDecision | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;

  const asAsk = (arr: unknown): RouterDecision | null =>
    Array.isArray(arr)
      ? { kind: 'ask', keys: arr.filter((k): k is string => typeof k === 'string' && validKeys.includes(k)) }
      : null;

  const objStart = raw.indexOf('{');
  const objEnd = raw.lastIndexOf('}');
  if (objStart >= 0 && objEnd > objStart) {
    try {
      const obj = JSON.parse(raw.slice(objStart, objEnd + 1)) as Record<string, unknown>;
      const teach = obj?.teach as Record<string, unknown> | undefined;
      if (teach && typeof teach === 'object') {
        const family = String(teach.agent ?? teach.family ?? '').trim().toUpperCase();
        const instruction = String(teach.instruction ?? '').trim();
        if (validFamilies.includes(family) && instruction) {
          return { kind: 'teach', family: family as AgentFamily, instruction };
        }
      }
      const ask = asAsk(obj?.ask);
      if (ask) return ask;
    } catch {
      /* fall through to the array form below */
    }
  }

  const arrStart = raw.indexOf('[');
  const arrEnd = raw.lastIndexOf(']');
  if (arrStart >= 0 && arrEnd > arrStart) {
    try {
      return asAsk(JSON.parse(raw.slice(arrStart, arrEnd + 1)));
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Record one teaching for a family into the notebook the brains already read.
 * Validates the family and a non-empty instruction (both BEFORE any DB call, so
 * the guard paths are unit-testable without a database). The caller owns auth
 * (owner-only) and audit.
 */
export async function recordTeaching(
  env: Env,
  p: { family: AgentFamily; instruction: string; actor: string | null },
): Promise<{ id: string; family: AgentFamily; label: string }> {
  if (!AGENT_FAMILIES.includes(p.family)) throw new Error(`unknown agent family: ${p.family}`);
  const instruction = (p.instruction ?? '').trim();
  if (!instruction) throw new Error('empty instruction');
  const id = await addAgentFeedback(env.DB, { agent: p.family, instruction, createdBy: p.actor });
  return { id, family: p.family, label: agentLabel(p.family) };
}
