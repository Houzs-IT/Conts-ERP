// Conts only (not part of Houzs's code): "A contract AutoCount booked, entered again" on the Ledger setup page (chew,
// 3 Dec 2026). Six ASTRUM contracts AutoCount booked in July and August were entered again as orders after go-live, and
// the ledger signed each as a new contract, so each was in the books twice. Finance names the order, AutoCount's
// customer code and advance account and what AutoCount invoiced on it; Check shows what would happen (the contract
// journals reversed, the customer code merged into the order's) and Apply does it. The order stays as it is.
import { useState } from "react";
import { Button } from "@2990s/design-system";
import { SetupCard } from "./SetupCard";
import { useConfirm } from "../vendor/scm/components/ConfirmDialog";
import { toSen } from "./opening";
import { useAutocountContractApply, useAutocountContractCheck, type AutocountContractInput, type AutocountContractPreview } from "./autocountContractApi";
import { fmtDate } from "../vendor/shared/format";
import { userErrorText } from "../lib/error-sentences";

const GOOD = "var(--c-success)";
const BAD = "var(--c-error)";
const MUTED = "var(--fg-muted)";
const num: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", padding: "4px 8px", whiteSpace: "nowrap" };
const cell: React.CSSProperties = { padding: "4px 8px" };
const field: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 4, fontSize: "var(--fs-12)", color: MUTED };
const input: React.CSSProperties = { padding: "6px 8px", border: "1px solid var(--line)", borderRadius: 6, minWidth: 150, fontSize: "var(--fs-13)", color: "var(--fg)", background: "var(--bg)" };
const rm = (sen: number): string => {
  const s = (Math.abs(sen) / 100).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return sen < 0 ? `(${s})` : s;
};
const errText = (e: unknown, fallback: string): string => (userErrorText(e, fallback));

/** The form as the server reads it; null while the amount is not a plain RM figure. */
export function readForm(f: { soDocNo: string; autocountDebtorCode: string; advanceAccountCode: string; billed: string }): AutocountContractInput | null {
  const sen = toSen(f.billed);
  if (sen == null || f.billed.trim() === "") return null;
  return { soDocNo: f.soDocNo.trim(), autocountDebtorCode: f.autocountDebtorCode.trim(), advanceAccountCode: f.advanceAccountCode.trim(), billedBeforeGoLiveSen: sen };
}

export function AutocountContract({ canSave }: { canSave: boolean }) {
  const [form, setForm] = useState({ soDocNo: "", autocountDebtorCode: "", advanceAccountCode: "", billed: "" });
  const [checked, setChecked] = useState<{ input: AutocountContractInput; preview: AutocountContractPreview } | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const check = useAutocountContractCheck();
  const apply = useAutocountContractApply();
  const askConfirm = useConfirm();
  const parsed = readForm(form);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => { setForm({ ...form, [k]: e.target.value }); setChecked(null); setNote(null); };

  const onCheck = async () => {
    if (!parsed) { setNote({ ok: false, text: "What AutoCount invoiced before go-live must be a plain RM figure." }); return; }
    setNote(null);
    try {
      const r = await check.mutateAsync(parsed);
      setChecked({ input: parsed, preview: r.preview });
    } catch (e) {
      setChecked(null);
      setNote({ ok: false, text: errText(e, "The contract could not be checked.") });
    }
  };

  const p = checked?.preview ?? null;
  const canApply = canSave && !!p && p.problems.length === 0 && !apply.isPending;

  const onApply = async () => {
    if (!checked || !p) return;
    if (!(await askConfirm({
      title: `Hand ${p.soDocNo} back to AutoCount's figures?`,
      body: `${p.reverse.length} contract journal${p.reverse.length === 1 ? " is" : "s are"} reversed${p.merge ? `, and customer ${p.merge.from} is merged into ${p.merge.to}` : ""}. The order itself stays as it is.`,
      confirmLabel: "Apply",
    }))) return;
    setNote(null);
    try {
      const r = await apply.mutateAsync(checked.input);
      const contras = r.reversed.map((x) => x.contraJeNo ?? x.jeNo).join(", ");
      setNote({ ok: true, text: `${p.soDocNo} is handed back to AutoCount's figures.${contras ? ` Reversed by ${contras}.` : ""}${r.merge ? ` Customer ${r.merge.from} merged into ${r.merge.to}${r.merge.jeNo ? ` (${r.merge.jeNo})` : ""}.` : ""}` });
      setChecked(null);
    } catch (e) {
      setNote({ ok: false, text: errText(e, "Nothing was changed.") });
    }
  };

  return (
    <SetupCard title="A contract AutoCount booked, entered again">
      <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>
        For a renovation contract AutoCount booked before go-live that was entered again as an order after it, so the ledger
        signed it a second time. Its contract journals are reversed (each on its own day), it takes AutoCount&apos;s advance account
        and what AutoCount invoiced on it, and AutoCount&apos;s customer code is merged into the order&apos;s. The order itself
        stays as it is. Check first: nothing changes until Apply.
      </span>
      <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={field}>SO doc no<input style={input} value={form.soDocNo} onChange={set("soDocNo")} aria-label="SO doc no" /></label>
        <label style={field}>AutoCount customer code<input style={input} value={form.autocountDebtorCode} onChange={set("autocountDebtorCode")} aria-label="AutoCount customer code" /></label>
        <label style={field}>AutoCount advance account<input style={input} value={form.advanceAccountCode} onChange={set("advanceAccountCode")} aria-label="AutoCount advance account" /></label>
        <label style={field}>Invoiced in AutoCount before go-live (RM)<input style={input} value={form.billed} onChange={set("billed")} inputMode="decimal" aria-label="Invoiced in AutoCount before go-live (RM)" /></label>
        <Button variant="secondary" size="sm" onClick={() => void onCheck()} disabled={!canSave || !form.soDocNo.trim() || check.isPending}>Check</Button>
      </div>
      {check.isPending && <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>Checking…</span>}
      {p && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", fontSize: "var(--fs-13)" }} data-testid="autocount-contract-preview">
          <div>
            <b>{p.soDocNo}</b> · {p.customer.name ?? "—"} ({p.customer.code}) · contract RM {rm(p.contractSen)}
          </div>
          {p.reverse.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table aria-label="Contract journals reversed" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ textAlign: "left", color: MUTED }}>
                    <th style={cell}>Reversed</th><th style={cell}>Date</th><th style={cell}>Type</th><th style={{ ...num, fontWeight: 400 }}>On {p.current.advanceAccountCode ?? "the advance"} (RM)</th>
                  </tr>
                </thead>
                <tbody>
                  {p.reverse.map((j) => (
                    <tr key={j.jeId} style={{ borderTop: "1px solid var(--line)" }}>
                      <td style={cell}>{j.jeNo}</td><td style={cell}>{fmtDate(j.entryDate)}</td>
                      <td style={cell}>{j.sourceType === "RCON" ? "Contract signed" : "Variation order"} ({j.sourceDocNo})</td>
                      <td style={num}>{rm(j.advanceSen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div>
            Then the contract takes advance account <b>{checked?.input.advanceAccountCode}</b>
            {p.current.advanceAccountCode && p.current.advanceAccountCode !== checked?.input.advanceAccountCode ? <span style={{ color: MUTED }}> (was {p.current.advanceAccountCode})</span> : null},
            {" "}RM {rm(p.contractSen)} as its go-live amount and RM {rm(checked?.input.billedBeforeGoLiveSen ?? 0)} invoiced in AutoCount before go-live.
          </div>
          {p.merge && (
            <div>
              Customer <b>{p.merge.from}</b> is merged into <b>{p.merge.to}</b>
              {p.merge.moves.length > 0 && <> (moves {p.merge.moves.map((m) => `${m.accountCode} RM ${rm(m.balanceSen)}`).join(", ")})</>}
              {p.merge.invoices.length > 0 && <>; its invoices {p.merge.invoices.join(", ")} go with it</>}
              , then {p.merge.from} is switched off.
            </div>
          )}
          {p.problems.length > 0 && (
            <ul aria-label="Problems" style={{ margin: 0, paddingLeft: 20, color: BAD }}>
              {p.problems.map((x) => <li key={x}>{x}</li>)}
            </ul>
          )}
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <Button variant="primary" size="sm" onClick={() => void onApply()} disabled={!canApply}>Apply</Button>
            <Button variant="secondary" size="sm" onClick={() => { setChecked(null); setNote(null); }}>Clear</Button>
          </div>
        </div>
      )}
      {note && <p style={{ margin: 0, color: note.ok ? GOOD : BAD }}>{note.text}</p>}
    </SetupCard>
  );
}
