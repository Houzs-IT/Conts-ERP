// Conts only (not part of Houzs's code): Charge owner on a payment finance made itself, from Maintenance spend's
// "Paid by finance" (chew, 4 Dec 2026: "那边他们会计算要 charge 多少，或者说直接fully cover by owner"; backend
// conts/finance-payments.ts, migration 0440). Finance chooses which units' owners pay how much, no more than the
// payment in all; one payment for several units is split between them. Each charge says where it goes on the owner's
// statement ("每笔让财务自己选"): O2, the owner's alone after the split (the default), or Add. ded., shared before the
// split. Nothing is charged until Save.
import { useState, type CSSProperties } from "react";
import { Modal } from "../vendor/scm/components/Modal";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtSenPlain } from "../vendor/shared/format";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";
import { monthName } from "./CleaningPnl";
import { UnitPicker } from "./Pickers";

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
export function checkCharges(drafts: Array<Omit<Draft, "key">>, paymentSen: number, paidBack: Map<string, string> = new Map()):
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
  const totalSen = charges.reduce((n, c) => n + c.amountSen, 0);
  if (!problem && totalSen > paymentSen) problem = `The owners pay no more than the payment, RM ${fmtSenPlain(paymentSen)}.`;
  return { charges: problem ? [] : charges, totalSen, problem };
}

const MUTED = "var(--fg-muted)";
const button: CSSProperties = { padding: "6px 12px", border: "1px solid var(--line)", borderRadius: 8, background: "transparent", cursor: "pointer" };
const primary: CSSProperties = { ...button, background: "var(--c-ink)", color: "var(--c-paper)", borderColor: "var(--c-ink)" };
const th: CSSProperties = { textAlign: "left", fontWeight: 600, fontSize: "var(--fs-12)", color: MUTED, padding: "4px 6px" };
const td: CSSProperties = { padding: "4px 6px", verticalAlign: "middle" };
const note: CSSProperties = { margin: 0, color: MUTED, fontSize: "var(--fs-13)" };

export function ChargeOwnerDialog({ row, onClose, onSaved }: { row: FinanceRow; onClose: () => void; onSaved: () => void }) {
  const start: Draft[] = row.charges.length
    ? row.charges.map((c, i) => ({ key: i, unitId: c.unitId, amount: (c.amountSen / 100).toFixed(2), placement: c.placement }))
    : [{ key: 0, unitId: row.unitId, amount: "", placement: "o2" }];
  const [drafts, setDrafts] = useState<Draft[]>(start);
  const [nextKey, setNextKey] = useState(start.length);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const paidBack = new Map(row.requestRecoveries.map((x) => [x.unitId, x.unitLabel ?? "This unit"]));
  const check = checkCharges(drafts, row.amountSen, paidBack);
  const full = (row.amountSen / 100).toFixed(2);

  const change = (key: number, part: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...part } : d)));
  const add = () => { setDrafts((ds) => [...ds, { key: nextKey, unitId: null, amount: "", placement: "o2" }]); setNextKey((k) => k + 1); };
  /* The whole payment on one owner ("直接fully cover by owner"): the first line's unit, else the payment's own. */
  const ownerPaysAll = () => setDrafts((ds) => [{ key: ds[0]?.key ?? 0, unitId: ds[0]?.unitId ?? row.unitId, amount: full, placement: ds[0]?.placement ?? "o2" }]);
  const save = async (charges: Wanted[]) => {
    setSaving(true);
    setProblem(null);
    try {
      await authedFetch(`/accounting/reports/maintenance-spend/finance-lines/${encodeURIComponent(row.lineId)}/charges`, {
        method: "PUT", body: JSON.stringify({ charges }),
      });
      onSaved();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Not saved. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const heading = `Charge owner: ${row.docNo}, RM ${fmtSenPlain(row.amountSen)}`;
  const about = (
    <p style={{ margin: 0 }}>
      <span style={{ fontWeight: 600 }}>{row.what ?? "Payment"}</span>
      <span style={{ color: MUTED }}>
        {` · ${row.date} · ${SOURCE[row.source]}${row.paidTo ? ` to ${row.paidTo}` : ""}${row.unitLabel ? ` · booked on ${row.unitLabel}` : ""}`}
      </span>
    </p>
  );

  if (row.reversed) {
    return (
      <Modal title={heading} onClose={onClose} width="min(560px, 100%)" ariaLabel="Charge owner">
        {about}
        <p style={note}>
          This payment was reversed in the ledger, so its owners are no longer charged for it here. Remove its charges,
          then charge the payment that stands, if there is one.
        </p>
        {problem && <div role="alert" style={{ color: "var(--c-error)", fontSize: "var(--fs-13)" }}>{problem}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" style={button} onClick={onClose}>Cancel</button>
          <button type="button" style={primary} disabled={saving} onClick={() => void save([])}>Remove the charges</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={heading} onClose={onClose} width="min(820px, 100%)" ariaLabel="Charge owner">
      {about}
      {row.requestRecoveries.length > 0 && (
        <p style={note}>
          {`The payment request behind it already has ${row.requestRecoveries.map((x) => `${x.unitLabel ?? "a unit"} (RM ${fmtSenPlain(x.amountSen)})`).join(", ")} pay it back: that owner is not charged again here.`}
        </p>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" style={button} onClick={ownerPaysAll}>{`Owner pays all (RM ${fmtSenPlain(row.amountSen)})`}</button>
        <button type="button" style={button} onClick={add}>Add a unit</button>
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
        <thead>
          <tr><th style={th}>Unit</th><th style={{ ...th, textAlign: "right" }}>Owner pays (RM)</th><th style={th}>On the owner&apos;s statement</th><th style={th} /></tr>
        </thead>
        <tbody>
          {drafts.map((d, i) => (
            <tr key={d.key}>
              <td style={{ ...td, minWidth: 220 }}>
                <UnitPicker value={d.unitId} onChange={(u) => change(d.key, { unitId: u })} ariaLabel={`Unit ${i + 1}`} placeholder="Choose a unit" inputClass={styles.fieldInput} />
              </td>
              <td style={{ ...td, width: 140 }}>
                <input aria-label={`Owner pays (RM), line ${i + 1}`} inputMode="decimal" className={styles.fieldInput} style={{ textAlign: "right", width: "100%" }}
                  value={d.amount} placeholder="0.00" onChange={(e) => change(d.key, { amount: e.target.value })} />
              </td>
              <td style={td}>
                <select aria-label={`On the owner's statement, line ${i + 1}`} className={styles.fieldInput} value={d.placement}
                  onChange={(e) => change(d.key, { placement: e.target.value as Placement })}>
                  {(Object.keys(PLACEMENT) as Placement[]).map((p) => <option key={p} value={p}>{PLACEMENT[p]}</option>)}
                </select>
              </td>
              <td style={{ ...td, width: 32 }}>
                <button type="button" style={{ ...button, padding: "2px 8px" }} aria-label={`Remove line ${i + 1}`}
                  onClick={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}>×</button>
              </td>
            </tr>
          ))}
          {drafts.length === 0 && (
            <tr><td colSpan={4} style={{ ...td, color: MUTED }}>No owner is charged. Save to remove the charges.</td></tr>
          )}
        </tbody>
      </table>
      <p style={{ margin: 0, fontVariantNumeric: "tabular-nums" }} aria-label="Owners pay">
        {`Owners pay RM ${fmtSenPlain(check.totalSen)} of RM ${fmtSenPlain(row.amountSen)}`}
        {check.totalSen <= row.amountSen && <span style={{ color: MUTED }}>{`; the company bears RM ${fmtSenPlain(row.amountSen - check.totalSen)}.`}</span>}
      </p>
      <p style={note}>
        {`Each charge goes on the owner's statement for ${monthName(row.date.slice(0, 7))}, or on the next month that is not yet final or locked for that owner.`}
      </p>
      {(problem ?? check.problem) && <div role="alert" style={{ color: "var(--c-error)", fontSize: "var(--fs-13)" }}>{problem ?? check.problem}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" style={button} onClick={onClose}>Cancel</button>
        <button type="button" style={primary} disabled={saving || !!check.problem || (drafts.length === 0 && row.charges.length === 0)}
          onClick={() => void save(check.charges)}>
          {drafts.length === 0 ? "Remove the charges" : "Save"}
        </button>
      </div>
    </Modal>
  );
}
