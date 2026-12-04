// Conts only (not part of Houzs's code): Maintenance spend — /scm/maintenance-spend (chew 4 Dec 2026; backend
// conts/maintenance-spend.ts). What staff spent on maintenance in a month, one row per receipt line: the lines handed
// in for a maintenance job (the job's Claim box in Property OS) or put on Maintenance (the Receipts page). Each shows
// the day on the receipt, the unit, the job, what was bought, the shop, the receipt and its status, who handed it in,
// and the amount; the receipt's photos open from the row. A receipt kept on a job only as a photo has no amount, so the
// page says it is not here.
import { useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "../components/Layout";
import { StatCard } from "../components/StatCard";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";
import { FileButtons } from "./ClaimsParts";
import { RECEIPT_STATUS, financeReceiptFileUrl } from "./claimsQueries";
import { monthName, shiftMonth } from "./CleaningPnl";

export type SpendRow = {
  receiptId: string; receiptNo: string; lineId: string; spendDate: string;
  unitId: string | null; unitLabel: string | null; jobId: string | null; jobTitle: string | null;
  what: string | null; shop: string | null; amountSen: number; status: string; handedInBy: string;
  files: Array<{ id: string; fileName: string; mime: string }>;
};
export type Spend = {
  month: string; from: string; to: string; maintenance: string | null; rows: SpendRow[];
  totals: { lines: number; amountSen: number; onJob: { lines: number; amountSen: number }; noJob: { lines: number; amountSen: number } };
};

const MUTED = "var(--fg-muted)";
const num: CSSProperties = { fontVariantNumeric: "tabular-nums", textAlign: "right", whiteSpace: "nowrap" };
const th: CSSProperties = { padding: "8px 12px", fontSize: "var(--fs-12)", fontWeight: 600, color: MUTED, borderBottom: "1px solid var(--line)", textAlign: "left", whiteSpace: "nowrap" };
const td: CSSProperties = { padding: "8px 12px", borderBottom: "1px solid var(--line)", verticalAlign: "top" };
const card: CSSProperties = { border: "1px solid var(--line)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 12 };
const note: CSSProperties = { margin: 0, color: MUTED, fontSize: "var(--fs-13)" };
const button: CSSProperties = { padding: "4px 10px", border: "1px solid var(--line)", borderRadius: 8, background: "transparent", cursor: "pointer" };
const dash = <span style={{ color: MUTED }}>—</span>;

const rm = (sen: number): string => {
  const s = new Intl.NumberFormat("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(sen) / 100);
  return sen < 0 ? `(${s})` : s;
};
/** This month in Malaysia, YYYY-MM. */
const thisMonth = (): string => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7);
export const lineCount = (n: number): string => `${n} ${n === 1 ? "receipt line" : "receipt lines"}`;
/** A receipt's status in words, as on Petty cash. */
export const statusLabel = (s: string): string => (RECEIPT_STATUS as Record<string, string>)[s] ?? s;

export function MaintenanceSpend() {
  const latest = thisMonth();
  const [month, setMonth] = useState(shiftMonth(latest, -1));
  const q = useQuery({
    queryKey: ["conts-maintenance-spend", month],
    queryFn: () => authedFetch<Spend>(`/accounting/reports/maintenance-spend?month=${encodeURIComponent(month)}`),
    staleTime: 60_000,
  });
  const d = q.data;
  const stats = [
    { label: "Spent", sen: d?.totals.amountSen, lines: d?.totals.lines },
    { label: "For a job", sen: d?.totals.onJob.amountSen, lines: d?.totals.onJob.lines },
    { label: "No job named", sen: d?.totals.noJob.amountSen, lines: d?.totals.noJob.lines },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 1280 }}>
      <PageHeader
        eyebrow="Maintenance"
        title="Maintenance spend"
        description={`${monthName(month)}. What staff spent on maintenance, one line per receipt line, by the day on the receipt. Amounts in RM.`}
        actions={(
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
            <button type="button" style={button} aria-label="Previous month" onClick={() => setMonth((m) => shiftMonth(m, -1))}>‹</button>
            <label className={styles.field} style={{ minWidth: 160 }}>
              <span className={styles.fieldLabel}>Month</span>
              <input type="month" value={month} max={latest} aria-label="Month" className={styles.fieldInput}
                onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value); }} />
            </label>
            <button type="button" style={button} aria-label="Next month" disabled={month >= latest} onClick={() => setMonth((m) => shiftMonth(m, 1))}>›</button>
          </div>
        )}
      />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 16 }}>
        {stats.map((s) => (
          <div key={s.label} role="group" aria-label={s.label}>
            <StatCard label={`${s.label} (RM)`} value={s.sen == null ? null : rm(s.sen)} subtitle={s.lines == null ? undefined : lineCount(s.lines)}
              pending={q.isLoading} failed={q.isError} onRetry={() => void q.refetch()} />
          </div>
        ))}
      </div>
      {q.isError && (
        <div role="alert" style={{ color: "var(--c-error)" }}>The list did not load. <button type="button" onClick={() => void q.refetch()}>Retry</button></div>
      )}

      <section style={card}>
        <p style={note}>
          Receipts handed in for a maintenance job (the job's Claim box), or put on Maintenance (the Receipts page). Rejected
          and replaced receipts are left out. A receipt kept on a job only as a photo or a file has no amount, so it is not
          here: ask for it to be handed in from the job's Claim box.
        </p>
        {d && d.maintenance == null && (
          <p role="status" style={note}>No department is set as Maintenance, so only receipts for a job are listed.</p>
        )}
        {q.isLoading && <div style={{ height: 160, borderRadius: 8, background: "var(--line)", opacity: 0.4 }} aria-hidden />}
        {d && d.rows.length === 0 && <p style={{ margin: 0, color: MUTED }}>No maintenance receipts for {monthName(d.month)}.</p>}
        {d && d.rows.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table aria-label="Maintenance spend" style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
              <thead>
                <tr>
                  <th style={th}>Date</th><th style={th}>Unit</th><th style={th}>Job</th><th style={th}>What</th><th style={th}>Shop</th>
                  <th style={th}>Receipt</th><th style={th}>Handed in by</th><th style={{ ...th, textAlign: "right" }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.lineId}>
                    <td style={{ ...td, whiteSpace: "nowrap" }}>{r.spendDate}</td>
                    <td style={{ ...td, whiteSpace: "nowrap" }}>{r.unitLabel ?? dash}</td>
                    <td style={td}>{r.jobId ? r.jobTitle ?? "A job no longer listed" : <span style={{ color: MUTED }}>No job named</span>}</td>
                    <td style={td}>{r.what ?? dash}</td>
                    <td style={td}>{r.shop ?? dash}</td>
                    <td style={td}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <span style={{ fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>{r.receiptNo}</span>
                        <span style={{ color: MUTED, whiteSpace: "nowrap" }}>{statusLabel(r.status)}</span>
                        <FileButtons compact files={r.files} open={(fid, mime) => financeReceiptFileUrl(r.receiptId, fid, mime)} />
                      </div>
                    </td>
                    <td style={td}>{r.handedInBy || dash}</td>
                    <td style={{ ...td, ...num }}>{rm(r.amountSen)}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={7} style={{ ...td, fontWeight: 700, borderBottom: 0 }}>Total · {lineCount(d.totals.lines)}</td>
                  <td style={{ ...td, ...num, fontWeight: 700, borderBottom: 0 }}>{rm(d.totals.amountSen)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
