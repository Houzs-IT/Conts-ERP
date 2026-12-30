// Conts only (not part of Houzs's code): Profit and loss · Renovation · Performance (owner, 29 Dec 2026), the side of the
// page's switch that starts from the orders signed in the period (pnlReno.ts says what is in it). The page has the parts of
// the other views', then the comparison with Actual, the orders it counts and the ones it does not, with why, and what
// finance should check. Finance sets two things here: the expected cost percentages (Cost %), and the day an order was
// signed, for one that was entered later: a click on the day.
import { useState, type CSSProperties, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CalendarCheck, ChevronDown, ChevronRight, Percent } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { Button } from "../components/Button";
import { ModalOverlay } from "../components/scm/DocumentRelationshipMapModal";
import { userErrorText } from "../lib/error-sentences";
import { refusalOf } from "../lib/renovation/api";
import { ErrorBanner, Field, PercentInput, inputCls, pctLabel } from "../pages/renovation/shared";
import { DateField } from "../vendor/scm/components/DateField";
import { serviceConfirm } from "../vendor/scm/lib/dialog-service";
import type { ReportSheet } from "../vendor/scm/lib/report-sheet";
import { fmtDate, fmtSenPlain, todayMY } from "../vendor/shared/format";
import { startsIn, useSaveCostShares, useSaveSignedOn, type PerformanceRead } from "./pnlQueries";
import { recordsSideOf } from "./pnlRecords";
import {
  BRAND_LABEL, KINDS_OF, KIND_LABEL, PERFORMANCE_NOTES, RENO_COLUMN, RENO_KINDS, WHY, amountOf, countedOf, dayOf, notCountedOf, ordersSheets, ordersWords, performanceChecks,
  sharesAt, type CostShareSet, type CostShares, type RenoBrand, type RenoOrder, type RenoPerformanceAnswer,
} from "./pnlReno";
import { PCT_NOTE, linesAtLevel, monthWords, sideSheet, statementSheet, viewInfo, viewName } from "./profitAndLossData";
import { C, ChecksCard, DepartmentRow, SideTable, StatTiles, StatementHead, StatementTable, ToolButton, card, profitStats, td, th, type StatementPeriod } from "./statementParts";

/** Who sets the percentages and the signed days: finance, as the server asks. */
const FINANCE = "scm.payment_voucher.post";
const COMPARED = "Compared with Actual";

/** The page. `children`: its switch, for the toolbar. */
export function RenoPerformance({ read, period, children }: { read: PerformanceRead; period: StatementPeriod; children: ReactNode }) {
  const { level, months, latest } = period;
  const info = viewInfo("renovation");
  const ready = read.state === "ready" ? read : null;
  const words = ready?.words ?? period.words;
  const columns = ready?.columns ?? [];
  const shown = ready ? linesAtLevel(ready.lines, level) : [];
  const comparison = ready ? linesAtLevel(ready.comparison, level) : [];
  const checks = ready ? performanceChecks(ready.answer) : [];
  const notes = [...(period.open ? [period.open] : []), ...(ready && ready.tiles.marginPct !== null ? [PCT_NOTE] : []), ...PERFORMANCE_NOTES];
  const stats = profitStats(ready?.tiles ?? null, {
    names: ["GROSS PROFIT", "ORDERS SIGNED", "COST OF SALES", "GROSS MARGIN"],
    says: [ready ? ordersWords(countedOf(ready.answer).length) : "", "Expected cost, with the other costs as booked", "Gross profit ÷ orders signed"],
  }, `${words} · ${info.label}`, true);
  const sheet = (): ReportSheet => ({
    title: info.title,
    subtitle: `${words} · level ${level}`,
    meta: [{ label: "Period", value: words }, { label: "Department", value: info.label }, { label: "Figures from", value: "Performance" }],
    tables: [statementSheet(columns, shown), sideSheet(COMPARED, [RENO_COLUMN], comparison), ...(ready ? ordersSheets(ready.answer) : [])],
    notes: [...(ready?.cut ? [ready.cut] : []), ...checks, ...notes],
    fmt: fmtSenPlain,
  });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18, color: C.ink, paddingBottom: 72 }}>
      <StatementHead title="Profit and loss" name={viewName("renovation")} period={period} description={recordsSideOf("renovation")!.description}
        file={ready && { name: `pnl-renovation-performance-${months[months.length - 1]!}-to-${latest}`, sheet }}>
        {children}
      </StatementHead>
      <DepartmentRow view="renovation" />
      <StatTiles stats={stats} />
      {!ready && <div style={{ height: 240, borderRadius: 14, background: C.surface, opacity: 0.6 }} aria-hidden />}
      {ready && (
        <>
          {ready.cut && <p role="note" style={{ margin: 0, color: C.muted, fontSize: 13 }}>{ready.cut}</p>}
          <StatementTable title={info.title} heading={`${info.label} P&L`} columns={columns} lines={shown} pct />
          <SideTable title={COMPARED} columns={[RENO_COLUMN]} rows={comparison} />
          <Orders answer={ready.answer} />
          <ChecksCard checks={checks}>
            {checks.length === 0 && <p style={{ margin: 0, color: C.muted }}>Nothing to check for {words}.</p>}
          </ChecksCard>
        </>
      )}
      <p style={{ margin: 0, color: C.muted, fontSize: 12 }}>{notes.join(" ")}</p>
    </div>
  );
}

/** Why the page shows Actual though Performance is chosen; nothing when it is not. */
export function PerformanceMissing({ read, words }: { read: PerformanceRead; words: string }) {
  if (read.state === "none") {
    const start = read.answer.startMonth;
    return <p role="note" style={{ margin: 0, color: C.muted, fontSize: 13 }}>{start ? startsIn(start) : "Performance needs the expected cost percentages, and none are set yet"}, so this is Actual.</p>;
  }
  if (read.state !== "failed") return null;
  return (
    <div role="alert" style={{ color: C.bad }}>
      Performance for {words} did not load ({userErrorText(read.why, "no answer")}), so this is Actual. <button type="button" onClick={read.retry}>Retry</button>
    </div>
  );
}

/* ── The orders ─────────────────────────────────────────────────────────── */

const left: CSSProperties = { ...td, textAlign: "left", paddingRight: 12 };
const right: CSSProperties = { ...td, paddingRight: 12 };
const textButton: CSSProperties = { border: 0, background: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer", textAlign: "left" };
const orderPath = (o: RenoOrder): string => `/scm/sales-orders/${encodeURIComponent(o.docNo)}`;

/** An order's row: a double click opens it, as on every list. `before` and `after` its number and project. */
function OrderRow({ order, before, after }: { order: RenoOrder; before: ReactNode; after: ReactNode }) {
  const navigate = useNavigate();
  return (
    <tr onDoubleClick={() => navigate(orderPath(order))}>
      <td style={left}>{before}</td>
      <td style={left}><Link to={orderPath(order)} className="hover:underline" style={{ color: "inherit" }}>{order.docNo}</Link></td>
      <td style={{ ...left, whiteSpace: "normal" }}>{order.name}</td>
      {after}
    </tr>
  );
}

function OrdersTable({ title, heads, amounts, rows, total }: { title: string; heads: readonly string[]; amounts: readonly string[]; rows: ReactNode; total: ReactNode }) {
  return (
    <div style={{ overflowX: "auto", scrollbarWidth: "thin" }}>
      <table aria-label={title} style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
        <thead>
          <tr>
            {heads.map((h) => <th key={h} style={{ ...th, textAlign: "left" }}>{h}</th>)}
            {amounts.map((h) => <th key={h} style={th}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows}
          <tr style={{ background: C.band, fontWeight: 600 }}>{total}</tr>
        </tbody>
      </table>
    </div>
  );
}

/** The orders the period lists: the ones counted, which add up to the statement's Orders signed, then the others. */
function Orders({ answer }: { answer: RenoPerformanceAnswer }) {
  const { can } = useAuth();
  const [isUnfolded, setIsUnfolded] = useState(false);
  const [dating, setDating] = useState<RenoOrder | null>(null);
  const [counted, others] = [countedOf(answer), notCountedOf(answer)];
  const brands: RenoBrand[] = ["theconts", "dreamcrafter"];
  const isFinance = can(FINANCE);
  const signedOn = (o: RenoOrder, words: string): ReactNode => (isFinance && o.why !== "not_contract"
    ? <button type="button" className="hover:underline" style={textButton} title="Change the day it was signed" onDoubleClick={(e) => e.stopPropagation()} onClick={() => setDating(o)}>{words}</button>
    : words);
  const Arrow = isUnfolded ? ChevronDown : ChevronRight;
  return (
    <section aria-label="Orders" style={{ ...card, padding: "14px 18px 16px", fontSize: 13, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "2px 12px" }}>
        <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>Orders signed</h2>
        {isFinance && <span style={{ color: C.muted, fontSize: 12 }}>Click a signed day to change it.</span>}
      </div>
      <OrdersTable title="Orders signed" heads={["Signed on", "Order", "Project"]} amounts={brands.map((b) => BRAND_LABEL[b])}
        rows={counted.map((o) => (
          <OrderRow key={o.docNo} order={o} before={signedOn(o, fmtDate(dayOf(o)))}
            after={brands.map((b) => <td key={b} style={right}>{o.brand === b ? fmtSenPlain(o.salesSen) : ""}</td>)} />
        ))}
        total={<><td colSpan={3} style={left}>{ordersWords(counted.length)}</td>{brands.map((b) => <td key={b} style={right}>{fmtSenPlain(amountOf(counted, b))}</td>)}</>} />
      {others.length > 0 && (
        <button type="button" aria-expanded={isUnfolded} style={{ ...textButton, display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }} onClick={() => setIsUnfolded(!isUnfolded)}>
          <Arrow size={14} strokeWidth={2.5} aria-hidden /> Not counted: {ordersWords(others.length)}
        </button>
      )}
      {isUnfolded && others.length > 0 && (
        <OrdersTable title="Orders not counted" heads={["Order date", "Order", "Project", "Signed on", "Why"]} amounts={["Amount"]}
          rows={others.map((o) => (
            <OrderRow key={o.docNo} order={o} before={fmtDate(o.orderDate)} after={(
              <>
                <td style={left}>{signedOn(o, o.signedOn ? fmtDate(o.signedOn) : o.why === "not_contract" ? "–" : "Not given")}</td>
                <td style={left}>{WHY[o.why!]}</td>
                <td style={right}>{fmtSenPlain(o.salesSen)}</td>
              </>
            )} />
          ))}
          total={<><td colSpan={5} style={left}>{ordersWords(others.length)}</td><td style={right}>{fmtSenPlain(amountOf(others))}</td></>} />
      )}
      {dating && <SignedOnDialog order={dating} onClose={() => setDating(null)} />}
    </section>
  );
}

function SignedOnDialog({ order, onClose }: { order: RenoOrder; onClose: () => void }) {
  const given = order.signedOn ?? "";
  const [day, setDay] = useState(given);
  const save = useSaveSignedOn();
  return (
    <ModalOverlay open onClose={onClose} title={`When ${order.docNo} was signed`} icon={<CalendarCheck size={16} />}
      footer={(
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={save.isPending || day === given} onClick={() => save.mutate({ docNo: order.docNo, signedOn: day || null }, { onSuccess: onClose })}>Save</Button>
        </div>
      )}>
      <div className="space-y-3 text-[13px] text-ink">
        <ErrorBanner error={save.isError ? refusalOf(save.error).message : null} />
        <p className="text-ink-secondary">{order.name}. Performance counts an order in the month it was signed. Nothing in the ledger changes.</p>
        <Field label="Signed on" hint={`Blank: the order's own date, ${fmtDate(order.orderDate)}. A contract AutoCount already had is not counted while it is blank.`}>
          <DateField fullWidth value={day} max={todayMY()} onChange={setDay} aria-label="Signed on" />
        </Field>
      </div>
    </ModalOverlay>
  );
}

/* ── The expected cost percentages ──────────────────────────────────────── */

/** Opens the percentages; only finance has it. `month`: the page's, where a first set starts. */
export function CostSharesButton({ rates, month }: { rates: readonly CostShareSet[]; month: string }) {
  const { can } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  if (!can(FINANCE)) return null;
  return (
    <>
      <ToolButton onClick={() => setIsOpen(true)}>Cost %</ToolButton>
      {isOpen && <CostSharesDialog rates={rates} month={month} onClose={() => setIsOpen(false)} />}
    </>
  );
}

function CostSharesDialog({ rates, month, onClose }: { rates: readonly CostShareSet[]; month: string; onClose: () => void }) {
  /* On the set the page's month goes by; with none yet, on that month. */
  const [from, setFrom] = useState(() => rates.map((r) => r.fromMonth).filter((m) => m <= month).sort().at(-1) ?? month);
  const [shares, setShares] = useState<CostShares>(() => sharesAt(rates, from));
  const save = useSaveCostShares();
  const own = rates.find((r) => r.fromMonth === from);
  const isUnchanged = own !== undefined && RENO_KINDS.every((k) => own[k] === shares[k]);
  const choose = (m: string): void => { save.reset(); setFrom(m); setShares(sharesAt(rates, m)); };
  const send = (value: CostShares | null): void => save.mutate({ fromMonth: from, rates: value }, { onSuccess: onClose });
  const remove = async (): Promise<void> => {
    if (await serviceConfirm({
      title: `Remove the percentages from ${monthWords(from)}?`, body: "Orders signed from then on take the set before it. With none before it, Performance starts later.", confirmLabel: "Remove",
    })) send(null);
  };
  return (
    <ModalOverlay open onClose={onClose} title="Expected cost percentages" icon={<Percent size={16} />}
      footer={(
        <div className="flex w-full items-center justify-end gap-2">
          {own && <Button variant="danger" className="mr-auto" disabled={save.isPending} onClick={() => void remove()}>Remove</Button>}
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={save.isPending || isUnchanged} onClick={() => send(shares)}>Save</Button>
        </div>
      )}>
      <div className="space-y-4 text-[13px] text-ink">
        <ErrorBanner error={save.isError ? refusalOf(save.error).message : null} />
        <p className="text-ink-secondary">What an order is expected to cost, as a share of its price. They count for the orders signed from this month on, until the next set.</p>
        <Field label="From month">
          <input type="month" className={inputCls} value={from} onChange={(e) => { if (e.target.value) choose(e.target.value); }} />
        </Field>
        {(["theconts", "dreamcrafter"] as const).map((brand) => (
          <fieldset key={brand} className="space-y-2">
            <legend className="font-semibold">{BRAND_LABEL[brand]}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {KINDS_OF[brand].map((k) => (
                <Field key={k} label={`${KIND_LABEL[k]} %`}>
                  <PercentInput value={shares[k]} onChange={(bp) => setShares({ ...shares, [k]: bp })} />
                </Field>
              ))}
            </div>
          </fieldset>
        ))}
        {rates.length > 0 && (
          <div>
            <p className="font-semibold">Set so far</p>
            <ul aria-label="Set so far" className="mt-1 space-y-1.5 text-[12.5px]">
              {rates.map((r) => (
                <li key={r.fromMonth}>
                  <button type="button" className="block text-left hover:underline" onClick={() => choose(r.fromMonth)}>
                    From {monthWords(r.fromMonth)}: {RENO_KINDS.map((k) => `${KIND_LABEL[k]} ${pctLabel(r[k])}`).join(", ")}
                  </button>
                  <span className="text-ink-muted">{r.setBy ?? "unknown"}, {fmtDate(r.setAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </ModalOverlay>
  );
}
