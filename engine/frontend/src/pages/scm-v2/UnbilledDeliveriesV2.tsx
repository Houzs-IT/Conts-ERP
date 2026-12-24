import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Phone, LayoutGrid, Table as TableIcon } from "lucide-react";
import { PageHeader } from "../../components/Layout";
import { StatCard } from "../../components/StatCard";
import { FilterPills } from "../../components/FilterPills";
import { DataTable, type Column } from "../../components/DataTable";
import { Badge } from "../../components/Badge";
import { PullToRefresh } from "../../components/PullToRefresh";
import { authedFetch } from "../../vendor/scm/lib/authed-fetch";
import { cn } from "../../lib/utils";
import { fmtSen } from "../../vendor/shared/format";
import { formatPhone } from "../../vendor/shared/phone";
import { retryUnlessClientError } from '../../lib/retryPolicy';
import { fmtDate } from "../../vendor/shared/format";
import { statusLabel } from "../../vendor/scm/lib/status-pill";
import { matchesSearch, soRefOfStamp, type SoRefStamp } from "../../lib/so-ref-search";

type UnbilledRow = {
  delivery_order_id: string;
  do_number: string;
  do_date: string;
  age_days: number;
  bucket: string;
  bucket_label: string;
  status: string;
  so_doc_no: string | null;
  debtor_code: string | null;
  debtor_name: string | null;
  phone: string | null;
  salesperson: string | null;
  delivered_sen: number;
  invoiced_sen: number;
  returned_sen: number;
  unbilled_sen: number;
  lines_total: number;
  lines_pending: number;
  partly_invoiced: boolean;
} & SoRefStamp;

type UnbilledResponse = {
  as_of: string;
  rows: UnbilledRow[];
  buckets: Array<{ key: string; label: string; rows: number; unbilled_sen: number }>;
  totals: {
    rows: number;
    unbilled_sen: number;
    over_365: { rows: number; unbilled_sen: number };
    partly_invoiced: { rows: number; unbilled_sen: number };
  };
};

const fmtRm = (centi: number | null | undefined): string => fmtSen(centi);

const ageTone = (days: number): "error" | "warning" | "neutral" =>
  days > 365 ? "error" : days > 90 ? "warning" : "neutral";

type AgeTab = "all" | "aged" | "over90" | "over365";
const AGE_TABS: Array<{ value: AgeTab; label: string; minAge: number }> = [
  { value: "all",     label: "All ages",       minAge: 0 },
  { value: "aged",    label: "Aged 31+",       minAge: 31 },
  { value: "over90",  label: "Over 90 days",   minAge: 91 },
  { value: "over365", label: "Over 12 months", minAge: 366 },
];
const DEFAULT_AGE_TAB: AgeTab = "aged";
const minAgeOf = (t: AgeTab): number => AGE_TABS.find((x) => x.value === t)?.minAge ?? 0;

function ViewToggle({ value, onChange }: { value: "table" | "cards"; onChange: (v: "table" | "cards") => void }) {
  const btn = (which: "table" | "cards", label: string, Icon: typeof TableIcon) => {
    const active = value === which;
    return (
      <button
        type="button"
        onClick={() => onChange(which)}
        aria-pressed={active}
        className={cn(
          "inline-flex items-center gap-1.5 rounded px-3 py-1.5 max-sm:min-h-11 text-[11px] font-semibold uppercase tracking-wider transition-colors",
          active ? "bg-primary text-white shadow-sm" : "text-ink-secondary hover:bg-primary-soft hover:text-primary"
        )}
      >
        <Icon size={13} />
        {label}
      </button>
    );
  };
  return (
    <div className="inline-flex items-center gap-0.5 rounded-md border border-border bg-surface p-1 shadow-stone">
      {btn("table", "Table", TableIcon)}
      {btn("cards", "Cards", LayoutGrid)}
    </div>
  );
}

function EmptyBlock({ filtered }: { filtered: boolean }) {
  return (
    <div className="rounded-lg border border-dashed border-border bg-surface px-6 py-16 text-center shadow-stone">
      <div className="text-[13px] font-semibold text-ink">
        {filtered ? "Nothing this old is waiting to be billed" : "Everything delivered has been billed"}
      </div>
      <div className="mx-auto mt-1 max-w-md text-[12px] text-ink-muted">
        {filtered
          ? "Try a shorter time range to see deliveries that are still waiting."
          : "Every delivery that has left the warehouse has an invoice against it."}
      </div>
    </div>
  );
}

function CardsGrid({ rows, onOpen }: { rows: UnbilledRow[]; onOpen: (r: UnbilledRow) => void }) {
  if (rows.length === 0) return <EmptyBlock filtered />;
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
      {rows.map((r) => (
        <button
          key={r.delivery_order_id}
          type="button"
          onClick={() => onOpen(r)}
          className="group relative overflow-hidden rounded-lg border border-border bg-surface px-4 py-4 text-left shadow-stone transition-all duration-200 hover:-translate-y-px hover:border-primary/40 hover:shadow-slab focus:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[12.5px] font-semibold text-ink">{r.do_number}</span>
            <Badge tone={ageTone(r.age_days)} size="xs">{r.age_days} days</Badge>
          </div>
          <div className="mt-2 truncate text-[13.5px] font-semibold text-ink">{r.debtor_name ?? "—"}</div>
          <div className="mt-0.5 text-[11.5px] text-ink-muted">
            {fmtDate(r.do_date)}
            {r.salesperson ? ` · ${r.salesperson}` : ""}
          </div>
          {r.phone && (
            <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-ink-secondary">
              <Phone size={11} className="text-ink-muted" />
              <span className="truncate">{formatPhone(r.phone)}</span>
            </div>
          )}
          <div className="mt-3.5 flex items-end justify-between border-t border-border-subtle pt-3">
            <div>
              {r.partly_invoiced && <Badge tone="warning" size="xs">Partly billed</Badge>}
            </div>
            <div className="text-right">
              <div className="font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted">Not billed</div>
              <div className="mt-0.5 font-money text-[15px] font-bold text-err">{fmtRm(r.unbilled_sen)}</div>
            </div>
          </div>
        </button>
      ))}
    </div>
  );
}

export function UnbilledDeliveriesV2() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();

  const age = (params.get("age") ?? DEFAULT_AGE_TAB) as AgeTab;
  const view = (params.get("view") ?? "table") as "table" | "cards";
  const search = params.get("q") ?? "";

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["unbilled-deliveries"],
    queryFn: () => authedFetch<UnbilledResponse>("/unbilled-deliveries"),
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });

  const allRows = useMemo<UnbilledRow[]>(() => data?.rows ?? [], [data]);

  const scopedByAge = useMemo(() => {
    const min = minAgeOf(age);
    return min <= 0 ? allRows : allRows.filter((r) => r.age_days >= min);
  }, [allRows, age]);

  const filtered = useMemo(() => {
    if (!search.trim()) return scopedByAge;
    return scopedByAge.filter((r) =>
      matchesSearch([r.do_number, r.debtor_name, r.debtor_code, r.so_doc_no, soRefOfStamp(r), r.salesperson, r.phone], search)
    );
  }, [scopedByAge, search]);

  const stats = useMemo(() => {
    const unbilled = filtered.reduce((s, r) => s + r.unbilled_sen, 0);
    const oldest = filtered.reduce((m, r) => Math.max(m, r.age_days), 0);
    const partly = filtered.filter((r) => r.partly_invoiced);
    return {
      count: filtered.length,
      unbilled,
      oldest,
      partlyCount: partly.length,
      partlyValue: partly.reduce((s, r) => s + r.unbilled_sen, 0),
      over365Count: data?.totals.over_365.rows ?? 0,
      over365Value: data?.totals.over_365.unbilled_sen ?? 0,
    };
  }, [filtered, data]);

  const ageCounts = useMemo(() => {
    const acc: Record<AgeTab, number> = { all: 0, aged: 0, over90: 0, over365: 0 };
    for (const t of AGE_TABS) acc[t.value] = allRows.filter((r) => r.age_days >= t.minAge).length;
    return acc;
  }, [allRows]);

  const setAgeChip = (a: AgeTab) => {
    const next = new URLSearchParams(params);
    if (a === DEFAULT_AGE_TAB) next.delete("age"); else next.set("age", a);
    setParams(next, { replace: true });
  };
  const setView = (v: "table" | "cards") => {
    const next = new URLSearchParams(params);
    if (v === "table") next.delete("view"); else next.set("view", v);
    setParams(next, { replace: true });
  };
  const setSearch = (q: string) => {
    const next = new URLSearchParams(params);
    if (!q.trim()) next.delete("q"); else next.set("q", q);
    setParams(next, { replace: true });
  };
  const resetLayout = () => setParams(new URLSearchParams(), { replace: true });
  const filtersActive = age !== DEFAULT_AGE_TAB || view !== "table" || search.trim().length > 0;

  const onPullToRefresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["unbilled-deliveries"] });
  };

  const goDetail = (r: UnbilledRow) => navigate(`/scm/delivery-orders/${r.delivery_order_id}`);

  const columns: Column<UnbilledRow>[] = [
    {
      key: "do_number",
      label: "DO No.",
      width: "150px",
      alwaysVisible: true,
      getValue: (r) => r.do_number,
      render: (r) => <span className="font-mono text-[12.5px] font-semibold text-ink">{r.do_number}</span>,
    },
    {
      key: "do_date",
      label: "Delivered",
      width: "108px",
      getValue: (r) => r.do_date,
      render: (r) => <span className="text-[12.5px] text-ink-secondary">{fmtDate(r.do_date)}</span>,
    },
    {
      key: "age_days",
      label: "Age",
      width: "132px",
      getValue: (r) => r.age_days,
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <Badge tone={ageTone(r.age_days)} size="xs">{r.age_days.toLocaleString("en-MY")} days</Badge>
        </div>
      ),
    },
    {
      key: "debtor_name",
      label: "Customer",
      getValue: (r) => r.debtor_name ?? "",
      render: (r) => (
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold text-ink">{r.debtor_name ?? "—"}</div>
          {r.debtor_code && <div className="truncate font-mono text-[11px] text-ink-muted">{r.debtor_code}</div>}
        </div>
      ),
    },
    {
      key: "phone",
      label: "Phone",
      width: "130px",
      getValue: (r) => r.phone ?? "",
      render: (r) =>
        r.phone ? (
          <div className="flex items-center gap-1.5">
            <Phone size={11} className="shrink-0 text-ink-muted" />
            <span className="truncate text-[12.5px] text-ink-secondary">{formatPhone(r.phone)}</span>
          </div>
        ) : (
          <span className="text-[12.5px] text-ink-muted">—</span>
        ),
    },
    {
      key: "salesperson",
      label: "Salesperson",
      width: "150px",
      getValue: (r) => r.salesperson ?? "",
      render: (r) => <span className="truncate text-[12.5px] text-ink-secondary">{r.salesperson ?? "—"}</span>,
    },
    {
      key: "so_doc_no",
      label: "SO No.",
      width: "150px",
      getValue: (r) => r.so_doc_no ?? "",
      render: (r) => <span className="font-mono text-[12px] text-ink-secondary">{r.so_doc_no ?? "—"}</span>,
    },
    {
      key: "unbilled_sen",
      label: "Not billed",
      width: "158px",
      align: "right",
      getValue: (r) => r.unbilled_sen,
      render: (r) => (
        <div className="flex flex-col items-end gap-1">
          <span className="font-money text-[13px] font-bold text-err">{fmtRm(r.unbilled_sen)}</span>
          {r.partly_invoiced && <Badge tone="warning" size="xs">{r.lines_pending} of {r.lines_total} lines</Badge>}
        </div>
      ),
    },
    {
      key: "delivered_sen",
      label: "Delivered value",
      width: "140px",
      align: "right",
      defaultHidden: true,
      getValue: (r) => r.delivered_sen,
      render: (r) => <span className="font-money text-[12.5px] text-ink-secondary">{fmtRm(r.delivered_sen)}</span>,
    },
    {
      key: "invoiced_sen",
      label: "Already billed",
      width: "140px",
      align: "right",
      defaultHidden: true,
      getValue: (r) => r.invoiced_sen,
      render: (r) => <span className="font-money text-[12.5px] text-ink-secondary">{fmtRm(r.invoiced_sen)}</span>,
    },
    {
      key: "status",
      label: "DO Status",
      width: "120px",
      defaultHidden: true,
      getValue: (r) => r.status,
      render: (r) => <Badge tone="neutral" size="xs">{statusLabel("do", r.status)}</Badge>,
    },
  ];

  const agePillOptions = AGE_TABS.map((t) => ({ value: t.value, label: t.label, count: ageCounts[t.value] }));

  const statsPending = isLoading || Boolean(error);
  const statsFail = { failed: Boolean(error), onRetry: () => void refetch() };

  return (
    <PullToRefresh onRefresh={onPullToRefresh}>
      <div className="mb-3 flex items-start justify-between gap-3 md:hidden">
        <div className="min-w-0">
          <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-ink">Not yet billed</h1>
          <div className="mt-0.5 text-[12.5px] text-ink-muted">
            {statsPending ? (
              "Loading…"
            ) : (
              <>
                {stats.count} deliver{stats.count === 1 ? "y" : "ies"} · {fmtRm(stats.unbilled)}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="hidden md:block">
        <PageHeader
          eyebrow="Finance"
          title="Delivered, not yet billed"
          description="Goods that have left the warehouse with no invoice against them. Counted line by line, so a delivery that was only partly invoiced still shows the part nobody charged for. The newest month is normal billing lag — the money is in the old rows."
        />
      </div>

      <div className="mb-3 hidden flex-wrap gap-2 md:flex">
        <StatCard compact
          label="Over 12 months"
          value={fmtRm(stats.over365Value)}
          subtitle={`${stats.over365Count.toLocaleString("en-MY")} deliveries never billed`}
          tone={stats.over365Value > 0 ? "error" : undefined}
          active
          pending={statsPending} {...statsFail}
        />
        <StatCard compact
          label="Not billed"
          value={fmtRm(stats.unbilled)}
          subtitle="Scoped to current filter"
          pending={statsPending} {...statsFail}
        />
        <StatCard compact
          label="Partly billed"
          value={fmtRm(stats.partlyValue)}
          subtitle={`${stats.partlyCount.toLocaleString("en-MY")} part-invoiced deliveries`}
          tone={stats.partlyValue > 0 ? "warning" : undefined}
          pending={statsPending} {...statsFail}
        />
        <StatCard compact
          label="Oldest"
          value={stats.oldest > 0 ? `${stats.oldest.toLocaleString("en-MY")} days` : "—"}
          subtitle={data?.as_of ? `As at ${fmtDate(data.as_of)}` : "Scoped to current filter"}
          pending={statsPending} {...statsFail}
        />
      </div>

      <div className="dc-glass sticky top-2 z-10 mb-3 rounded-xl border border-border bg-surface p-2 shadow-stone md:hidden">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search DO, customer, salesperson…"
          className="h-11 w-full rounded-lg border border-border bg-surface px-3.5 text-[14px] text-ink outline-none transition-colors placeholder:text-ink-muted focus:border-primary focus:ring-2 focus:ring-primary/20"
        />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <FilterPills options={agePillOptions} value={age} onChange={(v) => setAgeChip(v)} />
        <div className="flex-1" />
        <div className="hidden md:block"><ViewToggle value={view} onChange={setView} /></div>
      </div>

      <div className="md:hidden">
        <CardsGrid rows={filtered} onOpen={goDetail} />
      </div>

      <div className="hidden md:block">
        {view === "table" ? (
          <DataTable<UnbilledRow>
            tableId="unbilled-deliveries-v2"
            rows={filtered}
            loading={isLoading}
            error={error ? (error as Error).message ?? "Could not load this report" : null}
            columns={columns}
            getRowKey={(r) => r.delivery_order_id}
            onRowClick={goDetail}
            exportName="delivered-not-billed"
            emptyLabel={
              filtersActive
                ? "Nothing this old is waiting to be billed — try a shorter time range."
                : "Every delivery that has left the warehouse has an invoice against it."
            }
            search={{ value: search, onChange: setSearch, placeholder: "Search DO, customer, salesperson, phone…", scope: "server", totalRecords: filtered.length }}
            resetFilters={{ active: filtersActive, onReset: resetLayout, label: "Reset layout" }}
          />
        ) : (
          <CardsGrid rows={filtered} onOpen={goDetail} />
        )}
      </div>
    </PullToRefresh>
  );
}

export default UnbilledDeliveriesV2;
