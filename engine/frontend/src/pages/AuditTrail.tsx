import { useState } from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { PageHeader } from "../components/Layout";
import { Button } from "../components/Button";
import { DashboardBreakdown } from "../components/Dashboard";
import { ListSkeleton } from "../components/Skeleton";
import { DataTable, type Column } from "../components/DataTable";
import { useQuery } from "../hooks/useQuery";
import { api } from "../api/client";
import { cn, relativeTime } from "../lib/utils";

// Who changed what, for positions granted `system_health`. It was the lower half
// of the System Health page until that moved to IT Support (1 Jan 2027); the
// permission keeps its old key, because stored positions carry it.

type AuditRow = {
  // public.audit_events rows are numeric ids; merged SCM rows arrive as
  // "scm:<uuid>" strings — so the key type is widened to string | number.
  id: number | string;
  created_at: string;
  actor_id: number | string | null;
  actor_email: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  summary: string | null;
};

type AuditFeed = {
  success: boolean;
  data: AuditRow[];
  summary: {
    byAction: Array<{ action: string; n: number }>;
    byResource: Array<{ resource: string; n: number }>;
  };
};

type Range = "24h" | "7d" | "30d" | "90d";
const RANGES: Range[] = ["24h", "7d", "30d", "90d"];

const AUDIT_COLUMNS: Column<AuditRow>[] = [
  {
    key: "when", label: "When", getValue: (r) => r.created_at,
    render: (r) => <span className="font-mono text-[10.5px] text-ink-muted" title={r.created_at}>{relativeTime(r.created_at)}</span>,
  },
  {
    key: "who", label: "Who", getValue: (r) => r.actor_email || (r.actor_id ? `#${r.actor_id}` : "system"),
    render: (r) => r.actor_email || (r.actor_id ? `#${r.actor_id}` : "system"),
  },
  { key: "action", label: "Action", getValue: (r) => r.action, render: (r) => <span className="font-mono text-[10.5px] text-ink">{r.action}</span> },
  {
    key: "what", label: "What",
    getValue: (r) => r.summary || [r.entity_type, r.entity_id].filter(Boolean).join(" "),
    render: (r) => r.summary || [r.entity_type, r.entity_id].filter(Boolean).join(" ") || "—",
  },
];

export function AuditTrail() {
  const [range, setRange] = useState<Range>("24h");
  const [sensitiveOnly, setSensitiveOnly] = useState(false);
  const feed = useQuery<AuditFeed>("/api/admin/health/audit-feed?range=::",
    () =>
      api.get(
        `/api/admin/health/audit-feed?range=${range}${sensitiveOnly ? "&sensitive=1" : ""}`
      ),
    [range, sensitiveOnly]
  );
  const rows = feed.data?.data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="System"
        title="Who changed what"
        description="Every change made in the supply chain screens: when, who, and what."
        actions={
          <Button
            variant="secondary"
            icon={<RefreshCw size={14} className={feed.loading ? "animate-spin" : undefined} />}
            onClick={feed.reload}
          >
            Refresh
          </Button>
        }
      />
      <div className="rounded-lg border border-border bg-surface px-5 py-5 shadow-stone">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[10px] font-semibold uppercase tracking-brand text-ink-muted">
            Recent changes
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSensitiveOnly((v) => !v)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[10.5px] font-semibold transition-colors",
                sensitiveOnly
                  ? "border-amber-400 bg-amber-50 text-amber-800"
                  : "border-border bg-surface text-ink-secondary hover:border-accent/40 hover:text-accent"
              )}
              title="Show only security-sensitive actions (user disable/delete/reset, role changes, finance, TOTP)"
            >
              <ShieldAlert size={12} /> Sensitive only
            </button>
            <div className="inline-flex rounded-md border border-border bg-surface p-0.5">
              {RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={cn(
                    "h-6 rounded px-2 text-[10.5px] font-semibold transition-colors",
                    range === r
                      ? "bg-accent text-white"
                      : "text-ink-secondary hover:text-accent"
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
        </div>

        {(feed.data?.summary.byAction.length ?? 0) > 0 && (
          <div className="mb-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
            <DashboardBreakdown
              title="By action"
              items={(feed.data?.summary.byAction ?? []).map((a) => ({
                label: a.action,
                count: a.n,
              }))}
            />
            <DashboardBreakdown
              title="By resource"
              items={(feed.data?.summary.byResource ?? []).map((a) => ({
                label: a.resource,
                count: a.n,
              }))}
            />
          </div>
        )}

        {feed.error ? (
          <div className="py-6 text-center text-[12px] text-err">
            The history could not be read. Press Refresh to try again.
          </div>
        ) : feed.loading && rows.length === 0 ? (
          <ListSkeleton rows={4} />
        ) : rows.length === 0 ? (
          <div className="py-6 text-center text-[12px] text-ink-muted">
            No {sensitiveOnly ? "sensitive " : ""}events in the last {range}.
          </div>
        ) : (
          <DataTable<AuditRow>
            tableId="system-health-audit"
            exportName="audit-log"
            exportXlsx
            columns={AUDIT_COLUMNS}
            rows={rows}
            getRowKey={(r) => r.id}
          />
        )}
      </div>
    </div>
  );
}
