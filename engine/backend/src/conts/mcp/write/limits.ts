// ONE daily rule for confirmed writes (owner, 13 Dec 2026): per person, per 24 hours, 30 normal and 10 high-tier writes.
// Counted from the pending table itself (outcome 'done'), so the limit and the record cannot disagree. Every write tool
// goes through `dailyLimitRefusal`; there is no other per-tool write limit.
import type { Tier } from "./types";

export const DAILY_WRITE_LIMIT: Readonly<Record<"normal" | "high", number>> = { normal: 30, high: 10 };

export function dailyLimitRefusal(tier: Tier, counts: { normal: number; high: number }, systemName: string): string | null {
  if (tier === "excluded") return null;
  const cap = DAILY_WRITE_LIMIT[tier];
  if (counts[tier] < cap) return null;
  const kind = tier === "high" ? "high-risk changes" : "changes";
  return `Daily limit reached: the AI connector makes at most ${cap} ${kind} per person in 24 hours. Try again later, or make the change in ${systemName} directly.`;
}
