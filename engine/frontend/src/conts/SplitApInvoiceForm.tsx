// Conts only (not part of Houzs's code): one payment request booked as two AP invoices (finance, 24 Dec 2026: "provide me
// the option to split bill, so that i can create 2 ap invoices"). Each invoice is the AP invoice form itself without its
// supplier and buttons (ApInvoiceForm `half`): its own number, date, lines and papers. The supplier is one for both, and
// one button saves both. With one half (the other was cancelled) it makes the missing one.
import { useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@2990s/design-system";
import { ApInvoiceForm, lineProblemsOf, type ApFormSubmit, type ApFormValues } from "../pages/scm/ApInvoiceForm";
import type { Account } from "../vendor/scm/lib/accounting-queries";
import { SearchCombo } from "../vendor/scm/components/SearchCombo";
import { sortByText } from "../vendor/scm/lib/sort-options";
import { fmtSen } from "../vendor/shared/format";
import styles from "../pages/scm/SalesOrderDetail.module.css";
import { requestFileUrl } from "./claimsQueries";

export type RequestPaper = { id: string; fileName: string; mime: string };
/** One invoice as the form opens it; `read` when its amounts came from its own paper, so they are not worked out again. */
export type SplitHalf = { values: ApFormValues; fileIds: string[]; read?: boolean; note?: string | null };
export type SplitBillInput = Omit<ApFormSubmit, "supplierId" | "provisional"> & { fileIds: string[] };

/** The request's lines and papers dealt out over two invoices to start from: the first line and paper to the first, the
 *  rest to the second. A request of one line starts both at nothing: what the first takes, the second is given the rest. */
export function splitHalves(base: ApFormValues, files: ReadonlyArray<{ id: string }>): [SplitHalf, SplitHalf] {
  const first = base.lines.at(0);
  const rest = base.lines.slice(1);
  const one = rest.length === 0;
  const lines1 = first ? [{ ...first, rid: 1, ...(one ? { amountSen: 0 } : {}) }] : [];
  const lines2 = one ? (first ? [{ ...first, rid: 1, amountSen: 0, sourceRequestLineId: null }] : []) : rest.map((l, i) => ({ ...l, rid: i + 1 }));
  const ids = files.map((f) => f.id);
  const half = (lines: ApFormValues["lines"], fileIds: string[]): SplitHalf => ({ values: { ...base, provisional: false, supplierRef: "", lines }, fileIds });
  return [half(lines1, ids.slice(0, 1)), half(lines2, ids.length > 1 ? ids.slice(1) : ids)];
}

const totalOf = (v: ApFormValues) => v.lines.reduce((n, l) => n + Math.max(0, l.amountSen), 0);

export function SplitApInvoiceForm({ requestId, supplierId: initialSupplier, supplierFixed = false, halves, files, askedSen, alreadySen = 0, suppliers, suppliersLoading, lineAccounts, saving, onSubmit, onCancel }: {
  requestId: string;
  supplierId: string;
  /** The other half is already made: this one is its supplier's too. */
  supplierFixed?: boolean;
  halves: readonly SplitHalf[];
  files: readonly RequestPaper[];
  /** What the request asks. */
  askedSen: number;
  /** What the half already made comes to. */
  alreadySen?: number;
  suppliers: Array<{ id: string; code: string; name: string }>;
  suppliersLoading?: boolean;
  lineAccounts: Account[];
  saving: boolean;
  onSubmit: (supplierId: string, bills: SplitBillInput[]) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [supplierId, setSupplierId] = useState(initialSupplier);
  const [state, setState] = useState(() => halves.map((h) => ({ values: h.values, submit: null as ApFormSubmit | null, ready: false })));
  const [fileIds, setFileIds] = useState(() => halves.map((h) => h.fileIds));
  const change = useCallback((i: number, values: ApFormValues, submit: ApFormSubmit, ready: boolean) => {
    setState((prev) => prev.map((s, at) => (at === i ? { values, submit, ready } : s)));
  }, []);
  const two = halves.length === 2;
  const total = alreadySen + state.reduce((n, s) => n + totalOf(s.values), 0);
  const refs = state.map((s) => s.values.supplierRef.trim().toUpperCase());
  const sameNo = two && !!refs[0] && refs[0] === refs[1];
  const left = files.filter((f) => two && !fileIds.some((ids) => ids.includes(f.id)));
  const ready = !!supplierId && !sameNo && state.every((s) => s.ready && s.submit);
  const nameOf = (f: RequestPaper) => `${f.mime === "application/pdf" ? "PDF" : "Photo"} ${files.indexOf(f) + 1}`;
  const formRef = useRef<HTMLDivElement>(null);
  const [hasTriedToSave, setHasTriedToSave] = useState(false);
  const save = () => {
    if (state.some((s) => lineProblemsOf(s.values.lines).length > 0)) {
      flushSync(() => setHasTriedToSave(true));
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    void onSubmit(supplierId, state.map((s, i) => {
      const { supplierId: _s, provisional: _p, ...bill } = s.submit!;
      return { ...bill, fileIds: fileIds[i]! };
    }));
  };

  return (
    <div ref={formRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)", fontSize: "var(--fs-13)" }}>
      <label className={styles.field} style={{ maxWidth: 420 }}>
        <span className={styles.fieldLabel}>{two ? "Supplier (both invoices) *" : "Supplier *"}</span>
        <SearchCombo options={sortByText(suppliers).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          value={supplierId} onChange={setSupplierId} aria-label="AP invoice supplier" className={styles.fieldInput} disabled={supplierFixed}
          placeholder={suppliersLoading ? "Loading suppliers…" : "Type to find the supplier"} />
      </label>
      {halves.map((h, i) => {
        const title = two ? `Invoice ${i + 1}` : "The other invoice";
        return (
          <section key={i} aria-label={title} style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "var(--space-3)", display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <div style={{ display: "flex", gap: "var(--space-3)", alignItems: "center", flexWrap: "wrap" }}>
              <strong style={{ fontSize: "var(--fs-14)" }}>{title}</strong>
              {files.length > 0 && <span style={{ color: "var(--fg-muted)" }}>Its files:</span>}
              {files.map((f) => (
                <span key={f.id} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                  <label title={f.fileName} style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                    <input type="checkbox" checked={fileIds[i]!.includes(f.id)}
                      onChange={(e) => setFileIds((prev) => prev.map((ids, at) => (at !== i ? ids : e.target.checked ? [...ids, f.id] : ids.filter((id) => id !== f.id))))} />
                    {nameOf(f)}
                  </label>
                  <button type="button" className="text-xs underline" aria-label={`Open ${nameOf(f)}`}
                    onClick={() => void requestFileUrl(requestId, f.id, f.mime).then((url) => window.open(url, "_blank", "noopener"), () => undefined)}>open</button>
                </span>
              ))}
            </div>
            {h.note && <span style={{ fontSize: "var(--fs-12)", color: "var(--c-orange)" }}>{h.note}</span>}
            <ApInvoiceForm mode="new" initial={h.values} suppliers={suppliers} lineAccounts={lineAccounts} saving={saving} onSubmit={() => undefined} onCancel={onCancel}
              half={{ index: i, onChange: change, hasTriedToSave, restSen: i === 1 && !h.read && totalOf(state[0]!.values) > 0 ? Math.max(0, askedSen - totalOf(state[0]!.values)) : null }} />
          </section>
        );
      })}
      <div role="status" style={{ display: "flex", gap: "var(--space-4)", flexWrap: "wrap", fontWeight: 600 }}>
        <span>Request {fmtSen(askedSen)}</span>
        <span>{two || alreadySen > 0 ? "Both invoices" : "Invoice"} {fmtSen(total)}</span>
        <span style={{ color: total === askedSen ? "var(--c-secondary-a)" : "var(--c-orange)" }}>
          {total === askedSen ? "Same as the request" : `The request will change to ${fmtSen(total)}`}
        </span>
      </div>
      {left.length > 0 && <span style={{ color: "var(--c-orange)" }}>{left.map(nameOf).join(", ")} is on neither invoice.</span>}
      {sameNo && <span role="alert" style={{ color: "var(--c-festive-b)" }}>Both invoices have the same supplier&apos;s invoice number.</span>}
      <div style={{ display: "flex", gap: "var(--space-2)", justifyContent: "flex-end" }}>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" disabled={saving || !ready} onClick={save}>{saving ? "Saving…" : two ? "Save 2 AP invoices" : "Save as draft"}</Button>
      </div>
    </div>
  );
}
