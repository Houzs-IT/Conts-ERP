export type PendingRow = {
  id: number;
  name: string;
  start_date?: string | null;
  end_date?: string | null;
  my_pending_titles?: string | null;
};

export type DigestTier = "past_event" | "this_week" | "later";

export type DigestGroup = {
  tier: DigestTier;
  events: PendingRow[];
  titles: string[];
};

export type PendingDigest = {
  total: number;
  groups: DigestGroup[];
  worst: DigestTier | null;
  mustAcknowledge: boolean;
};

export function localToday(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const day = (v: string | null | undefined): string => (v ?? "").slice(0, 10);

export function tierFor(row: PendingRow, today: string): DigestTier {
  const ends = day(row.end_date) || day(row.start_date);
  const starts = day(row.start_date) || ends;
  if (ends && ends < today) return "past_event";
  if (starts && starts <= addDays(today, 7)) return "this_week";
  return "later";
}

const TIER_ORDER: DigestTier[] = ["past_event", "this_week", "later"];

export function buildDigest(rows: PendingRow[], today = localToday()): PendingDigest {
  const byTier = new Map<DigestTier, PendingRow[]>();
  for (const row of rows) {
    const t = tierFor(row, today);
    const list = byTier.get(t);
    if (list) list.push(row);
    else byTier.set(t, [row]);
  }
  const groups: DigestGroup[] = [];
  for (const tier of TIER_ORDER) {
    const events = byTier.get(tier);
    if (!events?.length) continue;
    const titles = [
      ...new Set(
        events.flatMap((e) =>
          (e.my_pending_titles ?? "")
            .split("|")
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ),
    ];
    groups.push({ tier, events, titles });
  }
  const worst = groups[0]?.tier ?? null;
  return {
    total: rows.length,
    groups,
    worst,
    mustAcknowledge: worst === "past_event" || worst === "this_week",
  };
}

export function seenKey(base: string | null, today = localToday()): string | null {
  return base ? `${base}:${today}` : null;
}
