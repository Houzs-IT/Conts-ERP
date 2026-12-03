// Conts only (not part of Houzs's code): Cleaning P&L — /scm/cleaning-pnl (chew 2 Dec 2026; backend acc/cleaning-pnl.ts).
// One month's cleans, each in its own month ("这个工作是 10 月的就会是 10 月的，11 月就是 11 月的"): what they were
// charged, the cleaners' pay and the company's share; less the Cleaning team's costs from the ledger, with the laundry
// saved under Rental (general) (chew 3 Dec 2026: "要算cleaning part"); the profit. Company totals only. Then the cleans
// by type, the team's costs line by line, and what finance should check: cleans left out (no price, no cleaner's pay),
// owners' cleans not charged yet, and other cleaning costs saved under Rental (general) instead of Cleaning.
import { useState, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "../components/Layout";
import { StatCard } from "../components/StatCard";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";

type CleanRow = { who: "owner" | "outside"; kind: string; label: string; cleans: number; chargedSen: number; cleanerPaySen: number; companySen: number };
/** underGeneral: laundry saved under Rental (general), counted as the team's. */
type CostLine = { jeNo: string; date: string; source: string; accountCode: string; accountName: string; amountSen: number; notes: string | null; underGeneral?: boolean };
type Pnl = {
  month: string; from: string; to: string;
  rows: CleanRow[];
  cleans: { cleans: number; chargedSen: number; cleanerPaySen: number; companySen: number };
  team: { name: string | null; costSen: number; accounts: Array<{ accountCode: string; accountName: string; amountSen: number }>; lines: CostLine[] };
  profitSen: number;
  checks: {
    noPrice: number;
    noPay: { cleans: number; chargedSen: number };
    notCharged: { cleans: number; amountSen: number };
    elsewhere: { amountSen: number; lines: CostLine[] };
  };
};

const MUTED = "var(--fg-muted)";
const num: CSSProperties = { fontVariantNumeric: "tabular-nums", textAlign: "right", whiteSpace: "nowrap" };
const th: CSSProperties = { padding: "8px 12px", fontSize: "var(--fs-12)", fontWeight: 600, color: MUTED, borderBottom: "1px solid var(--line)", textAlign: "left" };
const td: CSSProperties = { padding: "8px 12px", borderBottom: "1px solid var(--line)" };
const card: CSSProperties = { border: "1px solid var(--line)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 12 };
const h2: CSSProperties = { margin: 0, fontSize: 14, fontWeight: 600 };
const note: CSSProperties = { margin: 0, color: MUTED, fontSize: "var(--fs-13)" };
const button: CSSProperties = { padding: "4px 10px", border: "1px solid var(--line)", borderRadius: 8, background: "transparent", cursor: "pointer" };

const rm = (sen: number): string => {
  const s = new Intl.NumberFormat("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(sen) / 100);
  return sen < 0 ? `(${s})` : s;
};
/** This month in Malaysia, YYYY-MM. */
const thisMonth = (): string => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7);
/** The month `by` months from YYYY-MM. */
export const shiftMonth = (m: string, by: number): string => {
  const n = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};
export const monthName = (m: string): string =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-MY", { month: "long", year: "numeric", timeZone: "UTC" });
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What finance should check, in words; empty when there is nothing. */
export function checkLines(c: Pnl["checks"]): string[] {
  const out: string[] = [];
  if (c.noPrice) out.push(`${count(c.noPrice, "cleaning job has", "cleaning jobs have")} no price: left out.`);
  if (c.noPay.cleans) out.push(`${count(c.noPay.cleans, "cleaning job has", "cleaning jobs have")} no cleaner's pay: left out (charged RM ${rm(c.noPay.chargedSen)}).`);
  if (c.notCharged.cleans) out.push(`${count(c.notCharged.cleans, "cleaning job is", "cleaning jobs are")} not charged to the owner yet: counted at the price, RM ${rm(c.notCharged.amountSen)}.`);
  if (c.elsewhere.lines.length) out.push(`Cleaning costs saved under Rental (general), not counted: RM ${rm(c.elsewhere.amountSen)}. Tag them to Cleaning on the voucher to count them here.`);
  return out;
}

function LinesTable({ label, lines }: { label: string; lines: CostLine[] }) {
  return (
    <div style={{ overflowX: "auto", maxHeight: 420 }}>
      <table aria-label={label} style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
        <thead>
          <tr>
            <th style={th}>Date</th><th style={th}>Entry</th><th style={th}>Document</th><th style={th}>Account</th>
            <th style={{ ...th, textAlign: "right" }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={`${l.jeNo}-${i}`}>
              <td style={{ ...td, whiteSpace: "nowrap" }}>{l.date}</td>
              <td style={{ ...td, fontFamily: "var(--font-mono)" }}>{l.jeNo}</td>
              <td style={td}>
                {l.source}{l.notes ? <span style={{ color: MUTED }}> · {l.notes}</span> : null}
                {l.underGeneral ? <span style={{ color: MUTED }}> · saved under Rental (general)</span> : null}
              </td>
              <td style={td}><span style={{ fontFamily: "var(--font-mono)" }}>{l.accountCode}</span> {l.accountName}</td>
              <td style={{ ...td, ...num }}>{rm(l.amountSen)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CleaningPnl() {
  const latest = thisMonth();
  const [month, setMonth] = useState(shiftMonth(latest, -1));
  const pnl = useQuery({
    queryKey: ["conts-cleaning-pnl", month],
    queryFn: () => authedFetch<Pnl>(`/accounting/reports/cleaning-pnl?month=${encodeURIComponent(month)}`),
    staleTime: 60_000,
  });
  const d = pnl.data;
  const outside = (d?.rows ?? []).some((r) => r.who === "outside");
  const checks = d ? checkLines(d.checks) : [];
  const failed = pnl.isError ? (
    <div role="alert" style={{ color: "var(--c-error)" }}>The report did not load. <button type="button" onClick={() => void pnl.refetch()}>Retry</button></div>
  ) : null;
  const loading = pnl.isLoading ? <div style={{ height: 160, borderRadius: 8, background: "var(--line)", opacity: 0.4 }} aria-hidden /> : null;
  const stats: Array<{ label: string; sen: number | undefined; sub?: ReactNode }> = [
    { label: "Charged", sen: d?.cleans.chargedSen, sub: d ? count(d.cleans.cleans, "cleaning job") : undefined },
    { label: "Cleaners' pay", sen: d?.cleans.cleanerPaySen },
    { label: "Company's share", sen: d?.cleans.companySen },
    { label: "Cleaning team costs", sen: d?.team.costSen },
    { label: "Profit", sen: d?.profitSen },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 1280 }}>
      <PageHeader
        eyebrow="Finance"
        title="Cleaning P&L"
        description={`${monthName(month)}. Each cleaning job counts in its own month: the day it was scheduled for. Amounts in RM.`}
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
            <StatCard label={`${s.label} (RM)`} value={s.sen == null ? null : rm(s.sen)} subtitle={s.sub}
              tone={s.label === "Profit" && s.sen != null ? (s.sen < 0 ? "error" : "success") : "default"}
              pending={pnl.isLoading} failed={pnl.isError} onRetry={() => void pnl.refetch()} />
          </div>
        ))}
      </div>
      {failed}

      <section style={card}>
        <h2 style={h2}>Cleaning jobs (RM)</h2>
        <p style={note}>Charged: what the owner was charged, or the outside client's invoice; else the job's price. Cleaners' pay: the cleaner's invoice, else the job's pay. A job with no price or no pay is left out (see Checks).</p>
        {loading}
        {d && d.rows.length === 0 && <p style={{ margin: 0, color: MUTED }}>No cleaning jobs counted in {monthName(d.month)}.</p>}
        {d && d.rows.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table aria-label="Cleaning jobs" style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
              <thead>
                <tr>
                  <th style={th}>Type</th>
                  <th style={{ ...th, textAlign: "right" }}>Jobs</th>
                  <th style={{ ...th, textAlign: "right" }}>Charged</th>
                  <th style={{ ...th, textAlign: "right" }}>Cleaners' pay</th>
                  <th style={{ ...th, textAlign: "right" }}>Company's share</th>
                </tr>
              </thead>
              <tbody>
                {(["owner", "outside"] as const).flatMap((who) => {
                  const rows = d.rows.filter((r) => r.who === who);
                  if (!rows.length) return [];
                  return [
                    ...(outside ? [<tr key={who}><td colSpan={5} style={{ ...td, fontWeight: 600 }}>{who === "owner" ? "Owners' units" : "Outside clients"}</td></tr>] : []),
                    ...rows.map((r) => (
                      <tr key={`${r.who}-${r.kind}`}>
                        <td style={{ ...td, paddingLeft: outside ? 28 : 12 }}>{r.label}</td>
                        <td style={{ ...td, ...num }}>{r.cleans}</td>
                        <td style={{ ...td, ...num }}>{rm(r.chargedSen)}</td>
                        <td style={{ ...td, ...num }}>{rm(r.cleanerPaySen)}</td>
                        <td style={{ ...td, ...num }}>{rm(r.companySen)}</td>
                      </tr>
                    )),
                  ];
                })}
                <tr>
                  <td style={{ ...td, fontWeight: 700, borderBottom: 0 }}>Total</td>
                  <td style={{ ...td, ...num, fontWeight: 700, borderBottom: 0 }}>{d.cleans.cleans}</td>
                  <td style={{ ...td, ...num, fontWeight: 700, borderBottom: 0 }}>{rm(d.cleans.chargedSen)}</td>
                  <td style={{ ...td, ...num, fontWeight: 700, borderBottom: 0 }}>{rm(d.cleans.cleanerPaySen)}</td>
                  <td style={{ ...td, ...num, fontWeight: 700, borderBottom: 0 }}>{rm(d.cleans.companySen)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={card}>
        <h2 style={h2}>Cleaning team costs (RM){d && d.team.lines.length > 0 ? ` · ${count(d.team.lines.length, "line")}, ${rm(d.team.costSen)}` : ""}</h2>
        <p style={note}>Expense lines tagged to the Cleaning department in the ledger this month, and the laundry saved under Rental (general). Cleaners' pay comes from the cleaning jobs above, so a voucher paying cleaners should not be tagged to Cleaning, or the pay counts twice.</p>
        {loading}
        {d && d.team.name == null && <p style={{ margin: 0, color: MUTED }}>The ledger has no Cleaning department.</p>}
        {d && d.team.name != null && d.team.lines.length === 0 && <p style={{ margin: 0, color: MUTED }}>No costs tagged to Cleaning in {monthName(d.month)}.</p>}
        {d && d.team.accounts.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table aria-label="Cleaning team costs by account" style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
              <thead><tr><th style={th}>Account</th><th style={{ ...th, textAlign: "right" }}>Amount</th></tr></thead>
              <tbody>
                {d.team.accounts.map((a) => (
                  <tr key={a.accountCode}>
                    <td style={td}><span style={{ fontFamily: "var(--font-mono)" }}>{a.accountCode}</span> {a.accountName}</td>
                    <td style={{ ...td, ...num }}>{rm(a.amountSen)}</td>
                  </tr>
                ))}
                <tr>
                  <td style={{ ...td, fontWeight: 700, borderBottom: 0 }}>Total</td>
                  <td style={{ ...td, ...num, fontWeight: 700, borderBottom: 0 }}>{rm(d.team.costSen)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {d && d.team.lines.length > 0 && <LinesTable label="Cleaning team cost lines" lines={d.team.lines} />}
      </section>

      <section style={card}>
        <h2 style={h2}>Checks</h2>
        {loading}
        {d && checks.length === 0 && <p style={{ margin: 0, color: MUTED }}>Nothing to check for {monthName(d.month)}.</p>}
        {d && checks.length > 0 && (
          <ul aria-label="Checks" style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>
            {checks.map((c) => <li key={c}>{c}</li>)}
          </ul>
        )}
        {d && d.checks.elsewhere.lines.length > 0 && <LinesTable label="Cleaning costs under Rental (general)" lines={d.checks.elsewhere.lines} />}
      </section>
    </div>
  );
}
