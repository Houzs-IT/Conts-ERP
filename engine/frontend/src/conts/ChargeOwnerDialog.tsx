// Conts only (not part of Houzs's code): Charge owner on a payment finance made itself, from Maintenance spend's
// "Paid by finance" (chew, 4 Dec 2026: "那边他们会计算要 charge 多少，或者说直接fully cover by owner"; backend
// conts/finance-payments.ts, migration 0440). Finance chooses which units' owners pay how much; one payment for
// several units is split between them. The owners may pay more than the payment, a markup (chew: "这个我要可以markup",
// migration 0444): the dialog shows it, and how much it is on top of the payment. Each charge says where it goes on the
// owner's statement ("每笔让财务自己选"): O2, the owner's alone after the split (the default), or Add. ded., shared
// before the split. The statement lists an O2 charge with what was paid for, and an Add. ded. only as "Additional
// Deduction" ("O2可以list， deduction 不要detail"); the dialog says so. Nothing is charged until Save.
// The payment opens from its row with a double-click, laid out as a document: the payment, who pays, then what the
// owners and the company bear ("做好看整齐，要可以双击点开"). Anyone who may not charge owners sees it without the editing.
// A payment no owner is charged for yet opens with the whole of it on its own unit, as O2, the amount picked so a
// figure typed replaces it ("那个amount 可以让他自动填吗，就是我点开时"); not when an owner pays the request back. That
// is what Owner pays all did, so the button is gone (chew: "拿掉").
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Modal } from "../vendor/scm/components/Modal";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtSenPlain, fmtDate } from "../vendor/shared/format";
import styles from "../pages/scm/SalesOrderDetail.module.css";
import { monthName } from "./months";
import { UnitPicker } from "./Pickers";
import { userErrorText } from "../lib/error-sentences";

export type Placement = "o2" | "deduction";
/** Where a charge goes on the owner's statement, in the statement's own words. */
export const PLACEMENT: Record<Placement, string> = {
  o2: "O2: the owner's alone, after the split",
  deduction: "Add. ded.: before the split, shared",
};
export const PLACEMENT_SHORT: Record<Placement, string> = { o2: "O2", deduction: "Add. ded." };
export type FinanceCharge = {
  unitId: string; unitLabel: string | null; amountSen: number; placement: Placement; landsIn: string | null;
  setBy?: string | null; setAt?: string | null;
};
export type FinanceSource = "PV" | "API" | "ACJ";
export type FinanceRow = {
  lineId: string; date: string; source: FinanceSource; docNo: string; jeNo: string;
  what: string | null; paidTo: string | null; unitId: string | null; unitLabel: string | null; amountSen: number;
  reversed: boolean;
  requestRecoveries: Array<{ unitId: string; unitLabel: string | null; amountSen: number; charged: boolean }>;
  charges: FinanceCharge[];
};
/** A payment's document, in words. */
export const SOURCE: Record<FinanceSource, string> = { PV: "Payment voucher", API: "AP invoice", ACJ: "AutoCount" };

/** What a payment's owners are charged, in sen. */
export const chargedOf = (r: FinanceRow): number => r.charges.reduce((n, c) => n + c.amountSen, 0);

/** Where a payment stands with its owners, one word for the list and the payment. */
export type ChargeState = "none" | "all" | "part" | "request" | "reversed";
export function chargeState(r: FinanceRow): ChargeState {
  if (r.reversed) return "reversed";
  const sen = chargedOf(r);
  if (sen > 0) return sen >= r.amountSen ? "all" : "part";
  return r.requestRecoveries.length > 0 ? "request" : "none";
}
export const CHARGE_STATE: Record<ChargeState, { label: string; tone: "neutral" | "success" | "accent" | "error"; about: string }> = {
  none: { label: "Not charged", tone: "neutral", about: "No owner is charged for it: the company bears it." },
  all: { label: "Charged", tone: "success", about: "The owners pay all of it, or more: a markup." },
  part: { label: "Part charged", tone: "accent", about: "The owners pay part of it; the company bears the rest." },
  request: { label: "On the request", tone: "accent", about: "An owner pays it back on its payment request." },
  reversed: { label: "Reversed", tone: "error", about: "Reversed in the ledger: remove its charges." },
};
export function ChargeBadge({ row }: { row: FinanceRow }) {
  const s = CHARGE_STATE[chargeState(row)];
  return <Badge tone={s.tone} size="sm" caseless title={s.about}>{s.label}</Badge>;
}

/** RM typed by hand, in sen ("1,234.5" is 123450); null when it is not an amount. */
export function senOf(text: string): number | null {
  const t = text.replace(/[,\s]/g, "").replace(/^RM/i, "");
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

type Draft = { key: number; unitId: string | null; amount: string; placement: Placement };
type Wanted = { unitId: string; amountSen: number; placement: Placement };

/** The charges as typed, or what is wrong with them. `paidBack`: units whose owner already pays the payment request
 *  back, so not charged again. */
export function checkCharges(drafts: Array<Omit<Draft, "key">>, paidBack: Map<string, string> = new Map()):
  { charges: Wanted[]; totalSen: number; problem: string | null } {
  const charges: Wanted[] = [];
  let problem: string | null = null;
  for (const d of drafts) {
    const sen = senOf(d.amount);
    if (!d.unitId) problem ??= "Choose the unit for each line.";
    else if (sen == null || sen <= 0) problem ??= "Enter what each owner pays, more than RM 0.00.";
    else if (charges.some((c) => c.unitId === d.unitId)) problem ??= "Each unit once: put its amounts together.";
    else if (paidBack.has(d.unitId)) problem ??= `${paidBack.get(d.unitId)}'s owner already pays this back on the payment request.`;
    if (d.unitId && sen != null && sen > 0) charges.push({ unitId: d.unitId, amountSen: sen, placement: d.placement });
  }
  /* More than the payment in all is a markup, and allowed (0444). */
  const totalSen = charges.reduce((n, c) => n + c.amountSen, 0);
  return { charges: problem ? [] : charges, totalSen, problem };
}

const MUTED = "var(--fg-muted)";
const num: CSSProperties = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
const box: CSSProperties = { border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" };
const panel: CSSProperties = { ...box, background: "var(--c-paper)", padding: "12px 16px", display: "flex", flexDirection: "column", gap: 12 };
const th: CSSProperties = { textAlign: "left", padding: "8px 12px", background: "var(--c-paper)", borderBottom: "1px solid var(--line)", whiteSpace: "nowrap" };
const td: CSSProperties = { padding: "8px 12px", verticalAlign: "middle" };
const note: CSSProperties = { margin: 0, color: MUTED, fontSize: "var(--fs-12)", lineHeight: 1.5 };
const clip: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const footer: CSSProperties = { display: "flex", justifyContent: "flex-end", gap: 8, borderTop: "1px solid var(--line)", paddingTop: 12 };
const toggle: CSSProperties = { display: "inline-flex", border: "1px solid var(--line-strong)", borderRadius: 999, overflow: "hidden" };
const toggleButton = (on: boolean, first: boolean): CSSProperties => ({
  padding: "5px 12px", border: 0, borderLeft: first ? 0 : "1px solid var(--line-strong)", cursor: "pointer", whiteSpace: "nowrap",
  fontSize: "var(--fs-12)", fontWeight: 600, background: on ? "var(--c-ink)" : "transparent", color: on ? "var(--c-paper)" : MUTED,
});
/** A line under the one before it, but not under the table's head. */
const ruled = (i: number): CSSProperties => (i > 0 ? { borderTop: "1px solid var(--line)" } : {});

/** The payment, as its document has it. */
function PaymentPanel({ row }: { row: FinanceRow }) {
  const facts: Array<[string, string]> = [["Date", fmtDate(row.date)], ["Paid to", row.paidTo ?? "—"], ["Booked on", row.unitLabel ?? "—"]];
  return (
    <section aria-label="Payment" style={panel}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6, minWidth: 0 }}>
          <span style={{ fontWeight: 600, fontSize: "var(--fs-14)", lineHeight: 1.35 }}>{row.what ?? "Payment"}</span>
          <ChargeBadge row={row} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
          <span className={styles.fieldLabel}>Amount</span>
          <span style={{ ...num, fontWeight: 700, fontSize: "var(--fs-18)", textDecoration: row.reversed ? "line-through" : undefined }}>
            {`RM ${fmtSenPlain(row.amountSen)}`}
          </span>
        </div>
      </div>
      {/* Each as wide as it needs, so a unit or a payee is not cut short; they wrap on a narrow screen. */}
      <dl style={{ display: "flex", flexWrap: "wrap", gap: "8px 32px", margin: 0 }}>
        {facts.map(([k, v]) => (
          <div key={k} style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, maxWidth: k === "Paid to" ? 320 : "100%" }}>
            <dt className={styles.fieldLabel}>{k}</dt>
            <dd title={v} style={{ ...clip, margin: 0, fontSize: "var(--fs-13)" }}>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The dialog's head: what it does, the payment's number, and its document and journal entry. */
function Title({ doing, row }: { doing: string | null; row: FinanceRow }) {
  return (
    <span>
      {doing ? `${doing} · ${row.docNo}` : row.docNo}
      <span style={{ marginLeft: 10, fontWeight: 400, fontSize: "var(--fs-12)", color: MUTED }}>{`${SOURCE[row.source]} · ${row.jeNo}`}</span>
    </span>
  );
}

/** The payment request's own recovery: that owner is not charged again here. */
function RequestNote({ row }: { row: FinanceRow }) {
  if (!row.requestRecoveries.length) return null;
  const who = row.requestRecoveries.map((x) => `${x.unitLabel ?? "a unit"} (RM ${fmtSenPlain(x.amountSen)})`).join(", ");
  return <p style={note}>{`The payment request behind it already has ${who} pay it back: that owner is not charged again here.`}</p>;
}

/** What the owners are charged, as saved. */
function ChargesTable({ charges }: { charges: FinanceCharge[] }) {
  if (!charges.length) return <p style={{ ...note, fontSize: "var(--fs-13)" }}>No owner is charged for this payment.</p>;
  return (
    <div style={box}>
      <table aria-label="Owners charged" style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
        <thead>
          <tr>
            <th className={styles.fieldLabel} style={th}>Unit</th>
            <th className={styles.fieldLabel} style={{ ...th, textAlign: "right" }}>Owner pays (RM)</th>
            <th className={styles.fieldLabel} style={th}>On the statement</th>
            <th className={styles.fieldLabel} style={th}>Month</th>
          </tr>
        </thead>
        <tbody>
          {charges.map((c, i) => (
            <tr key={c.unitId} style={ruled(i)}>
              <td style={{ ...td, fontWeight: 600 }}>{c.unitLabel ?? "A unit"}</td>
              <td style={{ ...td, ...num, textAlign: "right" }}>{fmtSenPlain(c.amountSen)}</td>
              <td style={td} title={PLACEMENT[c.placement]}>{PLACEMENT_SHORT[c.placement]}</td>
              <td style={td}>{c.landsIn ? monthName(c.landsIn) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** O2 or Add. ded., both in sight. */
function PlacementToggle({ value, onChange, label }: { value: Placement; onChange: (p: Placement) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} style={toggle}>
      {(Object.keys(PLACEMENT_SHORT) as Placement[]).map((p, i) => (
        <button key={p} type="button" role="radio" aria-checked={value === p} title={PLACEMENT[p]} style={toggleButton(value === p, i === 0)}
          onClick={() => onChange(p)}>
          {PLACEMENT_SHORT[p]}
        </button>
      ))}
    </div>
  );
}

/** "+50%", "+15.4%": a markup on top of the payment. */
export const markupPercent = (markupSen: number, paymentSen: number): string | null =>
  paymentSen > 0 ? `+${Math.round((markupSen / paymentSen) * 1000) / 10}%` : null;

/** The payment, what the owners pay, and what the company bears; when the owners pay more, the markup instead. */
function Figures({ paymentSen, ownersSen }: { paymentSen: number; ownersSen: number }) {
  const markup = ownersSen - paymentSen;
  const figures: Array<[string, number, string | null]> = [
    ["Payment", paymentSen, null], ["Owners pay", ownersSen, null],
    markup > 0 ? ["Markup", markup, markupPercent(markup, paymentSen)] : ["Company bears", -markup, null],
  ];
  return (
    <div style={{ ...box, display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
      {figures.map(([k, sen, extra], i) => (
        <div key={k} role="group" aria-label={k}
          style={{ padding: "10px 16px", display: "flex", flexDirection: "column", gap: 2, borderLeft: i ? "1px solid var(--line)" : undefined }}>
          <span className={styles.fieldLabel}>{k}</span>
          <span style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
            <span style={{ ...num, fontWeight: 700, fontSize: "var(--fs-15)" }}>{`RM ${fmtSenPlain(sen)}`}</span>
            {extra && <span style={{ ...num, color: MUTED, fontSize: "var(--fs-12)", fontWeight: 600 }}>{extra}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

/** `may`: this person may charge owners here now; `whyNot` says why not, when they may not. */
export function ChargeOwnerDialog({ row, may, whyNot, onClose, onSaved }: {
  row: FinanceRow; may: boolean; whyNot?: string | null; onClose: () => void; onSaved: () => void;
}) {
  const paidBack = new Map(row.requestRecoveries.map((x) => [x.unitId, x.unitLabel ?? "This unit"]));
  /* The payment's own unit to start with, unless its owner already pays the request back. */
  const ownUnit = row.unitId && !paidBack.has(row.unitId) ? row.unitId : null;
  /* Nothing charged yet: the whole payment, filled in. Left empty when an owner already pays the request back, so a
     Save never charges a second owner for it unasked. */
  const fill = row.requestRecoveries.length ? "" : fmtSenPlain(row.amountSen);
  const start: Draft[] = row.charges.length
    ? row.charges.map((c, i) => ({ key: i, unitId: c.unitId, amount: fmtSenPlain(c.amountSen), placement: c.placement }))
    : [{ key: 0, unitId: ownUnit, amount: fill, placement: "o2" }];
  const [drafts, setDrafts] = useState<Draft[]>(start);
  const [nextKey, setNextKey] = useState(start.length);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /* What is wrong shows once something is typed or chosen, not on opening. */
  const [touched, setTouched] = useState(false);
  /* On opening, the first amount has the cursor, picked, so a figure typed replaces it. */
  const firstAmount = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (row.charges.length) return;
    firstAmount.current?.focus();
    firstAmount.current?.select();
  }, [row.charges.length]);
  const check = checkCharges(drafts, paidBack);

  const edit = (next: (ds: Draft[]) => Draft[]) => { setTouched(true); setProblem(null); setDrafts(next); };
  const change = (key: number, part: Partial<Draft>) => edit((ds) => ds.map((d) => (d.key === key ? { ...d, ...part } : d)));
  const add = () => { edit((ds) => [...ds, { key: nextKey, unitId: null, amount: "", placement: "o2" }]); setNextKey((k) => k + 1); };
  /* An amount typed as "400" reads "400.00" once the field is left. */
  const tidy = (d: Draft) => { const sen = senOf(d.amount); if (sen != null && fmtSenPlain(sen) !== d.amount) change(d.key, { amount: fmtSenPlain(sen) }); };
  const save = async (charges: Wanted[]) => {
    setSaving(true);
    setProblem(null);
    try {
      await authedFetch(`/accounting/reports/maintenance-spend/finance-lines/${encodeURIComponent(row.lineId)}/charges`, {
        method: "PUT", body: JSON.stringify({ charges }),
      });
      onSaved();
    } catch (e) {
      setProblem(userErrorText(e, "Not saved. Try again."));
    } finally {
      setSaving(false);
    }
  };
  const alert = (text: string | null) => text && <div role="alert" style={{ color: "var(--c-error)", fontSize: "var(--fs-13)" }}>{text}</div>;

  /* Anyone who may not charge owners: the payment and its charges, nothing to change. */
  if (!may) {
    return (
      <Modal title={<Title doing={null} row={row} />} onClose={onClose} width="min(720px, 100%)" ariaLabel="Payment">
        <PaymentPanel row={row} />
        <RequestNote row={row} />
        <ChargesTable charges={row.charges} />
        {whyNot && <p style={note}>{whyNot}</p>}
        <div style={footer}><Button type="button" variant="secondary" onClick={onClose}>Close</Button></div>
      </Modal>
    );
  }

  if (row.reversed) {
    return (
      <Modal title={<Title doing="Remove charges" row={row} />} onClose={onClose} width="min(720px, 100%)" ariaLabel="Charge owner">
        <PaymentPanel row={row} />
        <ChargesTable charges={row.charges} />
        <p style={note}>
          This payment was reversed in the ledger, so its owners are no longer charged for it here. Remove its charges,
          then charge the payment that stands, if there is one.
        </p>
        {alert(problem)}
        <div style={footer}>
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="button" variant="danger" disabled={saving} onClick={() => void save([])}>Remove the charges</Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={<Title doing="Charge owner" row={row} />} onClose={onClose} width="min(760px, 100%)" ariaLabel="Charge owner">
      <PaymentPanel row={row} />
      <RequestNote row={row} />
      <section aria-label="Who pays" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600, fontSize: "var(--fs-14)" }}>Who pays</span>
          <Button type="button" variant="secondary" className="h-8 px-3" icon={<Plus size={14} strokeWidth={2} />} onClick={add}>Add a unit</Button>
        </div>
        <div style={box}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
            <thead>
              <tr>
                <th className={styles.fieldLabel} style={th}>Unit</th>
                <th className={styles.fieldLabel} style={{ ...th, textAlign: "right", width: 150 }}>Owner pays (RM)</th>
                <th className={styles.fieldLabel} style={{ ...th, width: 150 }}>On the statement</th>
                <th style={{ ...th, width: 44 }}><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {drafts.map((d, i) => (
                <tr key={d.key} style={ruled(i)}>
                  <td style={td}>
                    <UnitPicker value={d.unitId} onChange={(u) => change(d.key, { unitId: u })} ariaLabel={`Unit ${i + 1}`} placeholder="Choose a unit" inputClass={styles.fieldInput} />
                  </td>
                  <td style={td}>
                    <input aria-label={`Owner pays (RM), line ${i + 1}`} inputMode="decimal" className={styles.fieldInput}
                      style={{ ...num, textAlign: "right", width: "100%", boxSizing: "border-box" }}
                      value={d.amount} placeholder="0.00" ref={i === 0 ? firstAmount : undefined}
                      onChange={(e) => change(d.key, { amount: e.target.value })} onBlur={() => tidy(d)} />
                  </td>
                  <td style={td}>
                    <PlacementToggle value={d.placement} onChange={(p) => change(d.key, { placement: p })} label={`On the owner's statement, line ${i + 1}`} />
                  </td>
                  <td style={{ ...td, textAlign: "center" }}>
                    <button type="button" className={`${styles.iconBtn} ${styles.iconBtnDanger}`} aria-label={`Remove line ${i + 1}`} title="Remove this unit"
                      onClick={() => edit((ds) => ds.filter((x) => x.key !== d.key))}>
                      <Trash2 size={15} strokeWidth={1.75} />
                    </button>
                  </td>
                </tr>
              ))}
              {drafts.length === 0 && (
                <tr><td colSpan={4} style={{ ...td, color: MUTED }}>No owner is charged. Save to remove the charges.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <Figures paymentSen={row.amountSen} ownersSen={check.totalSen} />
      <p style={note}>
        {`O2 is the owner's alone, after the split, and the statement lists what was paid for; Add. ded. is shared, before the split, and the statement shows only "Additional Deduction". Each charge goes on the owner's statement for ${monthName(row.date.slice(0, 7))}, or on the next month not yet final or locked for that owner.`}
      </p>
      {alert(problem ?? (touched ? check.problem : null))}
      <div style={footer}>
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="button" variant="primary" disabled={saving || !!check.problem || (drafts.length === 0 && row.charges.length === 0)}
          onClick={() => void save(check.charges)}>
          {drafts.length === 0 ? "Remove the charges" : "Save"}
        </Button>
      </div>
    </Modal>
  );
}
