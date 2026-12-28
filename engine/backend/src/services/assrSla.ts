import type { Env } from "../types";

type Priority = "low" | "normal" | "high" | "urgent";

const SLA_HOURS_BY_PRIORITY: Record<Priority, number> = {
  urgent: 24,
  high: 72,
  normal: 168,
  low: 336,
};

export function slaHoursFor(priority: string | null | undefined): number {
  return SLA_HOURS_BY_PRIORITY[(priority as Priority) || "normal"] ?? 168;
}

export async function slaHoursForPriority(
  env: Env,
  priority: string | null | undefined,
): Promise<number> {
  const slug = priority || "normal";
  try {
    const row = await env.DB.prepare(
      `SELECT sla_hours FROM assr_priorities WHERE slug = ? LIMIT 1`,
    )
      .bind(slug)
      .first<{ sla_hours: number | null }>();
    const hours = Number(row?.sla_hours);
    if (Number.isFinite(hours) && hours > 0) return hours;
  } catch (e) {
    console.warn("[assrSla.slaHoursForPriority] priority read failed:", e);
  }
  return slaHoursFor(slug);
}

export function normalizeSlaHours(raw: unknown): number | null | false {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n <= 0) return false;
  return n;
}
