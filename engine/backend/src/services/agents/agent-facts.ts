import type { Env } from '../../types';
import type { AgentFamily } from '../agent-console';
import {
  estimateReadyDateForCompany,
  type ReadyDateItem,
  type ReadyDateEstimate,
} from './procurement-ready-date';

/**
 * A typed, deterministic, READ-ONLY capability one agent exposes for others to
 * call. The handler must not write a business row and must not make a judgment —
 * a fact answers "what is true", nothing more.
 */
export interface AgentFact<I = unknown, O = unknown> {
  name: string;
  owner: AgentFamily;
  summary: string;
  run: (env: Env, input: I) => Promise<O>;
}

export interface EstimateReadyDateInput {
  items: ReadyDateItem[];
  asOfDate?: string;
}

export const PROCUREMENT_ESTIMATE_READY_DATE: AgentFact<EstimateReadyDateInput, ReadyDateEstimate> = {
  name: 'procurement.estimateReadyDate',
  owner: 'PROCUREMENT',
  summary:
    'When can the given items be ready? Lead-time based: owner base table + learned supplier + season buffers.',
  run: (env, input) =>
    estimateReadyDateForCompany(env, { items: input?.items ?? [], asOfDate: input?.asOfDate }),
};

const FACTS: AgentFact[] = [PROCUREMENT_ESTIMATE_READY_DATE as AgentFact];

const byName = new Map(FACTS.map((f) => [f.name, f]));

export function listAgentFacts(): Array<{ name: string; owner: AgentFamily; summary: string }> {
  return FACTS.map((f) => ({ name: f.name, owner: f.owner, summary: f.summary }));
}

export function getAgentFact(name: string): AgentFact | undefined {
  return byName.get(name);
}

export type FactCallResult<O = unknown> =
  | { ok: true; name: string; owner: AgentFamily; result: O }
  | { ok: false; error: string };

export async function runAgentFact<O = unknown>(
  fact: AgentFact,
  env: Env,
  input: unknown,
): Promise<FactCallResult<O>> {
  try {
    const result = (await fact.run(env, input)) as O;
    return { ok: true, name: fact.name, owner: fact.owner, result };
  } catch (err) {
    return { ok: false, error: `fact ${fact.name} failed: ${String(err)}` };
  }
}

export async function callAgentFact<O = unknown>(
  env: Env,
  name: string,
  input: unknown,
): Promise<FactCallResult<O>> {
  const fact = byName.get(name);
  if (!fact) return { ok: false, error: `unknown fact: ${name}` };
  return runAgentFact<O>(fact, env, input);
}
