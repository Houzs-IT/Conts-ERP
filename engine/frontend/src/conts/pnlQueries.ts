// Conts only (not part of Houzs's code): what Profit and loss reads of the ledger, a period and a part of the company at a
// time, and what Renovation's Performance (pnlReno.ts) reads and saves.
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { pnlLines, type MonthColumn, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import { actualComparison, brandColumns, renoStatement, type BrandColumn, type CostShares, type RenoPerformanceAnswer } from "./pnlReno";
import { monthWords, periodColumns, periodWords, queryString, tilesOf, type PnlPart, type PnlQuery, type Tiles } from "./profitAndLossData";
import type { StatementPeriod } from "./statementParts";
import { useSubDepartments } from "./subDepartmentQueries";

export type PnlResponse = Parameters<typeof pnlLines>[0] & { departments?: PnlPart[] };

/** The ledger's P&L of one part of the company for a column's dates. */
export const ledgerPnl = (col: Pick<MonthColumn, "from" | "to">, q: PnlQuery) => ({
  queryKey: ["conts-pnl", col.from, col.to, q.department ?? "", q.subDepartment ?? ""],
  queryFn: () => authedFetch<PnlResponse>(`/accounting/reports/pnl?from=${col.from}&to=${col.to}${queryString(q)}`),
  staleTime: 30_000,
});

/** The P&L of Renovation's The Conts team for each of some columns; none without the team. With several columns, once the
    department's own (`first`) are in: the server answers a few reads at a time, for every page there is. */
export const useTheContsPnl = (teamId: string | undefined, columns: readonly MonthColumn[], first: ReadonlyArray<{ isLoading: boolean }>) => useQueries({
  queries: (teamId ? columns : []).map((c) => ({ ...ledgerPnl(c, { subDepartment: teamId }), enabled: columns.length === 1 || !first.some((r) => r.isLoading) })),
});

/* ── Renovation's Performance ───────────────────────────────────────────── */

const PATH = "/accounting/reports/reno-performance";
const KEY = "conts-reno-performance";

/** Performance for the page's period. `none`: no shares are set, or none as early as the period. `off`: not asked for, or
    the page's own reads failed, which it says itself. */
export type PerformanceRead =
  | { state: "off" | "loading" }
  | { state: "failed"; why: unknown; retry: () => void }
  | { state: "none"; answer: RenoPerformanceAnswer }
  | {
    state: "ready"; answer: RenoPerformanceAnswer;
    /** The period as counted: it has no month before the first one with shares. */
    words: string; cut: string | null;
    columns: BrandColumn[]; lines: MonthlyLine[]; tiles: Tiles; comparison: MonthlyLine[];
  };

/** What a period says when Performance has nothing for some of its months, or for any. */
export const startsIn = (startMonth: string): string => `Performance starts in ${monthWords(startMonth)}, the first month with expected cost percentages`;

export function useRenoPerformance(asked: boolean, period: StatementPeriod): PerformanceRead {
  const { settings, columns, months, latest } = period;
  const { from, to } = columns[0]!;
  const on = asked && settings.data !== undefined;
  const subs = useSubDepartments();
  const orders = useQuery({
    queryKey: [KEY, from, to],
    queryFn: () => authedFetch<RenoPerformanceAnswer>(`${PATH}?from=${from}&to=${to}`),
    enabled: on, staleTime: 60_000, retry: false,
  });
  const answer = orders.data;
  const start = answer?.startMonth ?? null;
  /* The period as counted, then its months. */
  const counted = on && start && start <= latest ? periodColumns(latest, months.length, `${start}-01`) : [];
  const theConts = subs.data?.subDepartments.find((s) => s.fixedKey === "theconts");
  const department = useQueries({ queries: counted.map((c) => ledgerPnl(c, { department: "supply" })) });
  const team = useTheContsPnl(theConts?.id, counted, department);

  if (!asked || settings.isError || subs.isError) return { state: "off" };
  if (subs.data && !theConts) return { state: "failed", why: new Error("Ledger setup has no team for The Conts"), retry: () => void subs.refetch() };
  const reads = [orders, ...department, ...team];
  const failed = reads.find((r) => r.isError);
  if (failed) return { state: "failed", why: failed.error, retry: () => reads.forEach((r) => { if (r.isError) void r.refetch(); }) };
  if (!answer) return { state: "loading" };
  if (counted.length === 0) return { state: "none", answer };
  const periods = counted.flatMap(({ key }, i) => {
    const [whole, own] = [department[i]?.data, team[i]?.data];
    /* A month with no order signed is not in the answer. */
    const signed = i === 0 ? answer : answer.months.find((m) => m.month === key) ?? { kinds: [], discountSen: 0 };
    return whole && own ? [{ key, supply: pnlLines(whole), theConts: pnlLines(own), signed }] : [];
  });
  if (periods.length < counted.length) return { state: "loading" };
  const { lines, whole } = renoStatement(periods);
  const shown = counted.length > 1 ? counted.length - 1 : 1;
  return {
    state: "ready", answer, lines, columns: brandColumns(counted), tiles: tilesOf(whole),
    words: periodWords(counted[0]!),
    cut: shown < months.length ? `${startsIn(start!)}, so earlier months are not shown.` : period.cut,
    comparison: actualComparison(whole, periods[0]!.supply),
  };
}

function useSave<T>(path: (v: T) => string, body: (v: T) => object) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: T) => authedFetch<unknown>(`${PATH}${path(v)}`, { method: "PUT", body: JSON.stringify(body(v)) }),
    onSuccess: () => client.invalidateQueries({ queryKey: [KEY] }),
  });
}
/** A month's shares; null takes its own set back. */
export const useSaveCostShares = () => useSave<{ fromMonth: string; rates: CostShares | null }>(() => "/rates", (v) => v);
/** The day an order was signed; null goes back to its own date. */
export const useSaveSignedOn = () => useSave<{ docNo: string; signedOn: string | null }>((v) => `/contracts/${encodeURIComponent(v.docNo)}/signed-on`, ({ signedOn }) => ({ signedOn }));
