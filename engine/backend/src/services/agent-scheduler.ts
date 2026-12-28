import type { Env } from "../types";
import {
  type AgentFamily,
  autoApplyConfigProposals,
  isAgentPaused,
  effectiveStage,
  isKillSwitchOn,
  llmKeyIfBudgetAllows,
  mytDate,
  mytDayRangeUtc,
  readAgentSetting,
  reapStaleAgentRuns,
  recordAgentRun,
  AGENT_SCHEDULE_SETTING_KEY,
  MYT_OFFSET_MS,
} from "./agent-console";
import { canSelfTuneConfig } from "./agents/governance";
import { familyDataQuality } from "./agents/data-quality";

const HARD_MAX_RUNS_PER_DAY = 6;
const HARD_MIN_GAP_HOURS = 1;

export interface AgentCadence {
  firstRunHour: number;
  minGapHours: number;
  maxRunsPerDay: number;
}

export interface AgentRunContext {
  firstOfDay: boolean;
  reason: string;
  llmKey: string | undefined;
  addTokens: (tokensIn: number, tokensOut: number) => void;
}

export interface RegisteredAgent {
  family: AgentFamily;
  task: string;
  cadence: AgentCadence;
  shouldRunExtra?: (
    db: D1Database,
    sinceIso: string,
  ) => Promise<{ fire: boolean; reason: string }>;
  run: (env: Env, ctx: AgentRunContext) => Promise<string>;
}

const REGISTRY = new Map<string, RegisteredAgent>();

export function registerAgent(reg: RegisteredAgent): void {
  REGISTRY.set(reg.task, reg);
}

export function registeredAgents(): RegisteredAgent[] {
  return [...REGISTRY.values()];
}

export function getRegisteredAgent(task: string): RegisteredAgent | undefined {
  return REGISTRY.get(task);
}

function clampNum(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

export async function loadCadence(
  db: D1Database,
  reg: RegisteredAgent,
): Promise<AgentCadence> {
  const sched = await readAgentSetting<Record<string, Record<string, unknown>>>(
    db,
    AGENT_SCHEDULE_SETTING_KEY,
  );
  const o = sched?.[reg.task] ?? {};
  return {
    firstRunHour: clampNum(o.firstRunHour, 6, 12, reg.cadence.firstRunHour),
    minGapHours: clampNum(o.minGapHours, HARD_MIN_GAP_HOURS, 12, reg.cadence.minGapHours),
    maxRunsPerDay: clampNum(o.maxRunsPerDay, 1, HARD_MAX_RUNS_PER_DAY, reg.cadence.maxRunsPerDay),
  };
}

export interface AgentRunDecision {
  task: string;
  reason: string;
  firstOfDay: boolean;
}

export interface HeartbeatDecisions {
  decisions: AgentRunDecision[];
  skipped: Array<{ task: string; reason: string }>;
}

interface TaskStats {
  lastRunIso: string | null;
  runsToday: number;
}

async function taskStats(
  db: D1Database,
  task: string,
  todayMyt: string,
): Promise<TaskStats> {
  const { startIso, endIso } = mytDayRangeUtc(todayMyt);
  try {
    const row = await db
      .prepare(
        `SELECT MAX(started_at) AS last,
                SUM(CASE WHEN started_at >= ? AND started_at < ? THEN 1 ELSE 0 END) AS today
           FROM agent_runs WHERE agent = ? AND status <> 'error'`,
      )
      .bind(startIso, endIso, task)
      .first<{ last?: string | null; today?: number | string | null }>();
    return {
      lastRunIso: row?.last ?? null,
      runsToday: Number(row?.today) || 0,
    };
  } catch {
    return { lastRunIso: null, runsToday: 0 };
  }
}

function gapHours(lastRunIso: string | null, nowMs: number): number {
  if (!lastRunIso) return Infinity;
  const t = new Date(lastRunIso).getTime();
  return Number.isNaN(t) ? Infinity : (nowMs - t) / 36e5;
}

export async function decideAgentRuns(
  db: D1Database,
  now: Date = new Date(),
): Promise<HeartbeatDecisions> {
  const nowMs = now.getTime();
  const myt = new Date(nowMs + MYT_OFFSET_MS);
  const todayMyt = mytDate(now);
  const hourMyt = myt.getUTCHours() + myt.getUTCMinutes() / 60;

  const decisions: AgentRunDecision[] = [];
  const skipped: Array<{ task: string; reason: string }> = [];

  for (const reg of REGISTRY.values()) {
    if (await isAgentPaused(db, reg.family)) {
      skipped.push({ task: reg.task, reason: "paused (console)" });
      continue;
    }
    const cfg = await loadCadence(db, reg);
    const st = await taskStats(db, reg.task, todayMyt);
    if (st.runsToday === 0) {
      if (hourMyt >= cfg.firstRunHour) {
        decisions.push({
          task: reg.task,
          reason: "first run of the day (self-scheduled)",
          firstOfDay: true,
        });
      } else {
        skipped.push({
          task: reg.task,
          reason: `before first-run hour (${cfg.firstRunHour}:00 MYT)`,
        });
      }
      continue;
    }
    if (st.runsToday >= cfg.maxRunsPerDay) {
      skipped.push({
        task: reg.task,
        reason: `daily cap reached (${st.runsToday}/${cfg.maxRunsPerDay})`,
      });
      continue;
    }
    if (gapHours(st.lastRunIso, nowMs) < cfg.minGapHours) {
      skipped.push({
        task: reg.task,
        reason: `ran ${Math.round(gapHours(st.lastRunIso, nowMs) * 10) / 10}h ago (< ${cfg.minGapHours}h gap)`,
      });
      continue;
    }
    if (!reg.shouldRunExtra) {
      skipped.push({
        task: reg.task,
        reason: "already ran today (no event-driven trigger registered)",
      });
      continue;
    }
    const since = st.lastRunIso ?? `${todayMyt}T00:00:00Z`;
    try {
      const extra = await reg.shouldRunExtra(db, since);
      if (extra.fire) {
        decisions.push({ task: reg.task, reason: extra.reason, firstOfDay: false });
      } else {
        skipped.push({ task: reg.task, reason: extra.reason });
      }
    } catch (e) {
      console.warn(`[agent-scheduler] ${reg.task} extra-trigger failed:`, e);
      skipped.push({ task: reg.task, reason: "extra-trigger errored (skipping)" });
    }
  }

  return { decisions, skipped };
}

export interface HeartbeatResult {
  ran: Array<{ task: string; reason: string; summary?: string }>;
  skipped: Array<{ task: string; reason: string }>;
}

export async function executeAgentTask(
  env: Env,
  reg: RegisteredAgent,
  d: { reason: string; firstOfDay: boolean },
): Promise<string> {
  const db = env.DB;
  return recordAgentRun(db, reg.task, async (run) => {
    const llmKey = d.firstOfDay
      ? await llmKeyIfBudgetAllows(db, env.ANTHROPIC_API_KEY, reg.family)
      : undefined;
    let summary = await reg.run(env, {
      firstOfDay: d.firstOfDay,
      reason: d.reason,
      llmKey,
      addTokens: (i, o) => run.addTokens(i, o),
    });
    const cfgStage = await effectiveStage(db, reg.family);
    if (cfgStage >= 2) {
      const dq = await familyDataQuality(db, reg.task, reg.cadence.minGapHours);
      const gate = canSelfTuneConfig({ stage: cfgStage, dataQuality: dq.status });
      if (gate.ok) {
        const params = await autoApplyConfigProposals(db, reg.family, "AGENT_AUTO").catch(
          () => 0,
        );
        if (params > 0) summary += ` · self-tuned ${params} param(s)`;
      } else {
        summary += ` · config self-tune held (${gate.reason}: ${dq.reason})`;
      }
    }
    summary = `${summary} (${d.reason})`;
    run.setSummary(summary);
    return summary;
  });
}

export async function runAgentHeartbeat(env: Env): Promise<HeartbeatResult> {
  const db = env.DB;
  await reapStaleAgentRuns(db);
  if (REGISTRY.size === 0) {
    return { ran: [], skipped: [{ task: "ALL", reason: "no agents registered" }] };
  }
  if (await isKillSwitchOn(db)) {
    return { ran: [], skipped: [{ task: "ALL", reason: "kill switch" }] };
  }
  const { decisions, skipped } = await decideAgentRuns(db);
  const ran: HeartbeatResult["ran"] = [];
  for (const d of decisions) {
    const reg = REGISTRY.get(d.task);
    if (!reg) continue;
    try {
      const summary = await executeAgentTask(env, reg, d);
      ran.push({ task: d.task, reason: d.reason, summary });
    } catch (err) {
      console.error(`[agent-heartbeat] ${d.task} failed:`, err);
      skipped.push({ task: d.task, reason: "run errored (see agent_runs)" });
    }
  }
  return { ran, skipped };
}
