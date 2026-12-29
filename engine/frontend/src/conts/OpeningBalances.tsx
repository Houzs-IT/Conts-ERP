// Conts only (not part of Houzs's code): the Opening balances block of the Ledger setup page (finance phase 1,
// spec 3.8). The check comes first — do the opening figures agree? — then the AutoCount lists to import:
// upload the file or paste its rows, look at the preview (a bad row is marked red and stops the import), import.
import { useRef, useState } from "react";
import { Button } from "@2990s/design-system";
import { SetupCard } from "./SetupCard";
import { useConfirm } from "../vendor/scm/components/ConfirmDialog";
import {
  AUTOCOUNT_COLUMNS, AUTOCOUNT_OPTIONAL, OPENING_COLUMNS, downloadTemplate, gridOfText, importAutocount, parseAutocountGrid, parseJournalGrid, parsePayablesGrid, parseReceiptsGrid, parseReceivablesGrid, readWorkbookGrid, useImportOpening,
  useOpeningCheck, useReverseOpening, type ControlLine, type OpeningCheck, type OpeningImportResult, type OpeningKind, type ParsedSheet, type AutocountImport, type AutocountSheet, useRefreshAfterOpening,
} from "./opening";
import { fmtDate } from "../vendor/shared/format";
import { userErrorText } from "../lib/error-sentences";
import styles from "../pages/scm/SalesOrderDetail.module.css";

const GOOD = "var(--c-secondary-a, #2F5D4F)";
const BAD = "var(--c-festive-b, #B8331F)";
const MUTED = "var(--fg-muted)";
const num: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", padding: "4px 8px" };
const cell: React.CSSProperties = { padding: "4px 8px" };
const CONTROL_LABEL: Record<ControlLine["role"], string> = { AR: "Trade debtors", AP: "Trade creditors", AP_OTHER: "Other creditors" };
const rm = (sen: number): string => (sen / 100).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function OpeningBalances({ canSave, ledgerStartDate }: { canSave: boolean; ledgerStartDate: string | null }) {
  const check = useOpeningCheck(!!ledgerStartDate);
  return (
    <SetupCard title="Opening balances" description="AutoCount's figures on the day before the books start: the trial balance, then the invoices customers still owe and the bills the company still owes.">
      {!ledgerStartDate ? (
        <p style={{ margin: 0, color: MUTED }}>Set the day the books start first: the opening balances are dated the day before it.</p>
      ) : (
        <>
          {check.isError && <p style={{ margin: 0, color: BAD }}>The opening check could not be loaded.</p>}
          {check.isSuccess && <CheckPanel check={check.data} canSave={canSave} />}
          <UploadPanel kind="journal" canSave={canSave} title="1. Opening journal — AutoCount's trial balance"
            hint={`Every account's balance on ${check.data?.openingDay ?? "the day before the books start"}, profit and loss of this year included. Amounts in RM.`} />
          <UploadPanel kind="receivables" canSave={canSave} title="2. Invoices customers still owe"
            hint="AutoCount's outstanding debtor list. They post nothing (the journal holds the amount) but show in the ageing and take payments. A minus (a receipt or credit note not yet knocked off) becomes a credit the customer spends on later invoices." />
          <UploadPanel kind="payables" canSave={canSave} title="3. Bills the company still owes"
            hint="AutoCount's outstanding creditor list. The supplier code must match a supplier in the system. A minus (a payment not yet knocked off) becomes an opening payment voucher holding an advance that knocks off later bills." />
          <AutocountPanel canSave={canSave} />
          <UploadPanel kind="receipts" canSave={canSave} title="5. Receipts for what customers had paid before go-live"
            hint="AutoCount's receipts for each order, all of them together: they must add up to what the order had paid before go-live. They post nothing. The order's page and its print then show each receipt with its date and number, instead of one line for the lot. Method (Bank, Cash) can be added where it is known." />
        </>
      )}
    </SetupCard>
  );
}

/** One figure against what should explain it: green when they agree, red with the difference when not. */
function Compare({ label, left, leftLabel, right, rightLabel }: { label: string; left: number; leftLabel: string; right: number; rightLabel: string }) {
  const diff = left - right;
  return (
    <tr style={{ borderTop: "1px solid var(--line)" }} data-ok={diff === 0}>
      <td style={cell}>{label}</td>
      <td style={num}><span style={{ color: MUTED, fontSize: "var(--fs-12)" }}>{leftLabel} </span>{rm(left)}</td>
      <td style={num}><span style={{ color: MUTED, fontSize: "var(--fs-12)" }}>{rightLabel} </span>{rm(right)}</td>
      <td style={{ ...num, fontWeight: 600, color: diff === 0 ? GOOD : BAD }}>{diff === 0 ? "✓ Agrees" : `✗ Off by ${rm(Math.abs(diff))}`}</td>
    </tr>
  );
}

function CheckPanel({ check, canSave }: { check: OpeningCheck; canSave: boolean }) {
  const reverse = useReverseOpening();
  const askConfirm = useConfirm();
  const [note, setNote] = useState<string | null>(null);
  const erpDocs = check.controls.reduce((t, c) => t + c.erpDocuments, 0);
  const unbilled = check.controls.filter((c) => (c.unbilledContractsSen ?? 0) !== 0);
  const onReverse = async () => {
    if (!check.openingJeNo) return;
    if (!(await askConfirm({
      title: `Reverse the opening journal ${check.openingJeNo}?`,
      body: "A reversal dated the same day takes every opening balance out, so a corrected trial balance can be imported. The opening invoices and bills stay.",
      confirmLabel: "Reverse it",
    }))) return;
    setNote(null);
    try { await reverse.mutateAsync(); } catch (e) { setNote(userErrorText(e, "The journal could not be reversed.")); }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
      <div style={{ fontWeight: 700, color: check.balanced ? GOOD : BAD }} data-testid="opening-verdict">
        {check.balanced ? "✓ The opening balances agree" : "✗ The opening balances do not agree yet"}
        <span style={{ fontWeight: 400, color: MUTED }}> — as at {check.documentsDay && check.documentsDay !== check.openingDay ? `${fmtDate(check.documentsDay)} (the documents' cut-over; the opening journal on ${fmtDate(check.openingDay)})` : fmtDate(check.openingDay)}
          {check.openingJeNo ? `, journal ${check.openingJeNo}` : ", no opening journal yet"}</span>
      </div>
      {note && <p style={{ margin: 0, color: BAD }}>{note}</p>}
      {check.openingJeDate && check.openingJeDate !== check.openingDay && (
        <p style={{ margin: 0, color: BAD }}>
          The opening journal is dated {fmtDate(check.openingJeDate)}, but the books now start the day after {fmtDate(check.openingDay)}. Reverse it and import it again, or move the start date back.
        </p>
      )}
      {erpDocs > 0 && (
        <p style={{ margin: 0, fontSize: "var(--fs-12)", color: MUTED }}>
          {erpDocs} invoice{erpDocs === 1 ? "" : "s"} or bill{erpDocs === 1 ? "" : "s"} raised in the ERP {erpDocs === 1 ? "is" : "are"} counted too, at what is still owed on them.
        </p>
      )}
      {unbilled.length > 0 && (
        <p style={{ margin: 0, fontSize: "var(--fs-12)", color: MUTED }} data-testid="opening-unbilled">
          Renovation contracts are posted whole to the customer when signed, so the control also carries what is not invoiced yet:{" "}
          {unbilled.map((c) => `${c.accountCode} RM ${rm(c.unbilledContractsSen ?? 0)}`).join(", ")}. It is counted on the documents side.
        </p>
      )}
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
          <thead>
            <tr style={{ textAlign: "left", color: MUTED }}>
              <th style={cell}>Check (RM)</th><th style={{ ...num, fontWeight: 400 }}>Books</th>
              <th style={{ ...num, fontWeight: 400 }}>Should be</th><th style={{ ...num, fontWeight: 400 }}>Result</th>
            </tr>
          </thead>
          <tbody>
            <Compare label="Trial balance" left={check.trialDebitSen} leftLabel="Dr" right={check.trialCreditSen} rightLabel="Cr" />
            {check.controls.map((c) => (
              <Compare key={c.accountCode} label={`${CONTROL_LABEL[c.role]} (${c.accountCode})`} left={c.controlSen} leftLabel="control"
                right={c.documentsSen + (c.unbilledContractsSen ?? 0)}
                rightLabel={c.role !== "AR" ? "bills" : c.unbilledContractsSen ? "invoices + unbilled contracts" : "invoices"} />
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ margin: 0, fontSize: "var(--fs-12)", color: MUTED }}>
        Also compare the trial balance total ({rm(check.trialDebitSen)}) and each bank below with AutoCount's figures on {check.documentsDay ?? check.openingDay}.
      </p>
      {check.banks.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", maxWidth: 560, borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
            <thead><tr style={{ textAlign: "left", color: MUTED }}><th style={cell}>Bank and cash</th><th style={{ ...num, fontWeight: 400 }}>Balance (RM)</th></tr></thead>
            <tbody>
              {check.banks.map((b) => (
                <tr key={b.accountCode} style={{ borderTop: "1px solid var(--line)" }}>
                  <td style={cell}>{b.accountCode} {b.name}</td><td style={num}>{rm(b.balanceSen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {check.openingJeNo && canSave && (
        <div><Button variant="secondary" size="sm" onClick={() => void onReverse()} disabled={reverse.isPending}>Reverse the opening journal</Button></div>
      )}
    </div>
  );
}

const PARSERS = { journal: parseJournalGrid, receivables: parseReceivablesGrid, payables: parsePayablesGrid, receipts: parseReceiptsGrid };
type AnyRow = Record<string, string | number | undefined>;
const PREVIEW_ROWS = 50;

/** Rows copied in Excel instead of a file: read as they are pasted, into the same preview. */
function PasteRows({ title, disabled, onText }: { title: string; disabled: boolean; onText: (text: string) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
      <textarea className={styles.fieldInput} aria-label={`${title} rows`} rows={6} wrap="off" autoFocus spellCheck={false} disabled={disabled}
        onChange={(e) => onText(e.target.value)} />
      <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>Copy the rows in Excel with the column names on top, and paste them here. Dates day first, as 31/12/2026.</span>
    </div>
  );
}

function UploadPanel({ kind, title, hint, canSave }: { kind: OpeningKind; title: string; hint: string; canSave: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<ParsedSheet<AnyRow> | null>(null);
  const [fileName, setFileName] = useState("");
  const [isPasting, setPasting] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [rowErrors, setRowErrors] = useState<OpeningImportResult["errors"]>([]);
  const imp = useImportOpening();

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setNote(null); setRowErrors([]); setFileName(f.name); setPasting(false);
    try {
      setSheet(PARSERS[kind](await readWorkbookGrid(f)) as unknown as ParsedSheet<AnyRow>);
    } catch (e) {
      setSheet(null);
      setNote({ ok: false, text: userErrorText(e, "The file could not be read.") });
    }
  };
  const onText = (text: string) => {
    setNote(null); setRowErrors([]); setFileName("");
    setSheet(text.trim() ? PARSERS[kind](gridOfText(text)) as unknown as ParsedSheet<AnyRow> : null);
  };

  const rows = sheet?.rows ?? [];
  const bad = rows.filter((r) => r.error);
  const dr = kind === "journal" ? rows.reduce((t, r) => t + Number(r.value.debitSen ?? 0), 0) : 0;
  const cr = kind === "journal" ? rows.reduce((t, r) => t + Number(r.value.creditSen ?? 0), 0) : 0;
  const total = kind === "journal" ? dr : rows.reduce((t, r) => t + Number(r.value[kind === "receipts" ? "amountSen" : "outstandingSen"] ?? 0), 0);
  const unbalanced = kind === "journal" && dr !== cr;
  const canImport = canSave && !!sheet && !sheet.error && rows.length > 0 && bad.length === 0 && !unbalanced && !imp.isPending;
  // Bad rows first, so a long list shows what to fix without scrolling.
  const shown = [...bad, ...rows.filter((r) => !r.error)].slice(0, PREVIEW_ROWS);

  const onImport = async () => {
    setNote(null); setRowErrors([]);
    try {
      const r = await imp.mutateAsync({ kind, items: rows.map((x) => x.value) });
      if ("jeNo" in r) setNote({ ok: true, text: `Posted as ${r.jeNo}.` });
      else {
        setRowErrors(r.errors);
        setNote({ ok: r.errors.length === 0, text: `${r.created} imported, ${r.skipped} already there${r.errors.length ? `, ${r.errors.length} refused` : ""}.` });
      }
      if (fileRef.current) fileRef.current.value = "";
      setSheet(null); setPasting(false);
    } catch (e) {
      setNote({ ok: false, text: userErrorText(e, "The import failed.") });
    }
  };

  const cols = kind === "journal"
    ? [["accountCode", "Account"], ["debitSen", "Debit"], ["creditSen", "Credit"]]
    : kind === "receipts"
    ? [["soDocNo", "Order"], ["receiptNo", "Receipt no"], ["receivedOn", "Date"], ["method", "Method"], ["amountSen", "Amount"]]
    : [["docNo", kind === "receivables" ? "Invoice no" : "Bill no"],
      ...(kind === "receivables" ? [["debtorCode", "Customer code"], ["debtorName", "Customer"]] : [["supplierCode", "Supplier code"]]),
      ["invoiceDate", "Date"], ["dueDate", "Due"], ["outstandingSen", "Outstanding"]];
  const isMoney = (k: string) => k.endsWith("Sen");

  return (
    <div style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--space-3)", display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
      <b>{title}</b>
      <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>{hint} Columns: {OPENING_COLUMNS[kind].join(", ")}.</span>
      <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "center", flexWrap: "wrap" }}>
        <Button variant="secondary" size="sm" onClick={() => downloadTemplate(kind)}>Template</Button>
        <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} disabled={!canSave}>Upload Excel</Button>
        <Button variant="secondary" size="sm" onClick={() => { onText(""); setPasting(!isPasting); }} disabled={!canSave}>Paste rows</Button>
        <input ref={fileRef} type="file" accept=".xlsx,.xls" style={{ display: "none" }} aria-label={`${title} file`}
          onChange={(e) => void onFile(e.target.files?.[0])} />
        {fileName && sheet && <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>{fileName}</span>}
      </div>
      {isPasting && <PasteRows title={title} disabled={imp.isPending} onText={onText} />}
      {sheet?.error && <p style={{ margin: 0, color: BAD }}>{sheet.error}</p>}
      {sheet && !sheet.error && (
        <>
          <div style={{ fontSize: "var(--fs-13)" }} data-testid={`opening-${kind}-summary`}>
            {rows.length} row{rows.length === 1 ? "" : "s"}
            {kind === "journal"
              ? <> · Debit {rm(dr)} · Credit {rm(cr)}{unbalanced && <b style={{ color: BAD }}> · not balanced, off by {rm(Math.abs(dr - cr))}</b>}</>
              : <> · RM {rm(total)}</>}
            {bad.length > 0 && <b style={{ color: BAD }}> · {bad.length} row{bad.length === 1 ? " needs" : "s need"} fixing in the file</b>}
          </div>
          <div style={{ overflowX: "auto", maxHeight: 360, overflowY: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--fs-13)" }}>
              <thead style={{ position: "sticky", top: 0, background: "var(--bg-surface, var(--bg, #fff))" }}>
                <tr style={{ textAlign: "left", color: MUTED }}>
                  <th style={cell}>Row</th>
                  {cols.map(([k, l]) => <th key={k} style={isMoney(k) ? { ...num, fontWeight: 400 } : cell}>{l}</th>)}
                  <th style={cell}>Problem</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.line} data-bad={r.error ? true : undefined}
                    style={{ borderTop: "1px solid var(--line)", background: r.error ? "rgba(184, 51, 31, 0.08)" : undefined }}>
                    <td style={{ ...cell, color: MUTED }}>{r.line}</td>
                    {cols.map(([k]) => <td key={k} style={isMoney(k) ? num : cell}>{isMoney(k) ? rm(Number(r.value[k] ?? 0)) : String(r.value[k] ?? "")}</td>)}
                    <td style={{ ...cell, color: BAD }}>{r.error ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > PREVIEW_ROWS && <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>Showing {PREVIEW_ROWS} of {rows.length} rows.</span>}
          <div><Button variant="primary" size="sm" onClick={() => void onImport()} disabled={!canImport}>Import</Button></div>
        </>
      )}
      {note && <p style={{ margin: 0, color: note.ok ? GOOD : BAD }}>{note.text}</p>}
      {rowErrors.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, color: BAD, fontSize: "var(--fs-13)" }}>
          {rowErrors.map((e) => <li key={e.docNo}>{e.docNo}: {e.error}</li>)}
        </ul>
      )}
    </div>
  );
}

/** AutoCount's books after the ledger start (chew, 17 Nov 2026): the ledger's lines in one sheet, a row each, booked as
    one journal per document, a hundred at a time. Sending the same sheet again books nothing twice. */
function AutocountPanel({ canSave }: { canSave: boolean }) {
  const refresh = useRefreshAfterOpening();
  const fileRef = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<AutocountSheet | null>(null);
  const [fileName, setFileName] = useState("");
  const [isPasting, setPasting] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState<AutocountImport | null>(null);
  const busy = progress != null && result == null;
  const onFile = async (f: File | undefined) => {
    setResult(null); setProgress(null);
    if (!f) return;
    setFileName(f.name); setPasting(false);
    setSheet(parseAutocountGrid(await readWorkbookGrid(f)));
  };
  const onText = (text: string) => {
    setResult(null); setProgress(null); setFileName("");
    setSheet(text.trim() ? parseAutocountGrid(gridOfText(text)) : null);
  };
  const go = async () => {
    if (!sheet) return;
    setResult(null); setProgress(`0 of ${sheet.docs.length}`);
    const r = await importAutocount(sheet.docs, (done, total) => setProgress(`${done} of ${total}`));
    setResult(r);
    refresh();
  };
  const ready = canSave && !!sheet && !sheet.error && sheet.docs.length > 0 && sheet.problems.length === 0 && !busy;
  return (
    <div style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--space-3)", display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
      <b>4. AutoCount&apos;s books after the start</b>
      <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>
        The general ledger kept in AutoCount from the day the books start, a row per line. Each Doc no is one journal on its own date; a customer&apos;s or
        supplier&apos;s AutoCount account posts to its control with the party kept. Columns: {AUTOCOUNT_COLUMNS.join(", ")}; optional {AUTOCOUNT_OPTIONAL.join(", ")}.
      </span>
      <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "center", flexWrap: "wrap" }}>
        <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} disabled={!canSave || busy}>Upload Excel</Button>
        <Button variant="secondary" size="sm" onClick={() => { onText(""); setPasting(!isPasting); }} disabled={!canSave || busy}>Paste rows</Button>
        <input ref={fileRef} type="file" accept=".xlsx,.xls" style={{ display: "none" }} aria-label="AutoCount ledger file" onChange={(e) => void onFile(e.target.files?.[0])} />
        {fileName && sheet && <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>{fileName}</span>}
      </div>
      {isPasting && <PasteRows title="AutoCount ledger" disabled={busy} onText={onText} />}
      {sheet?.error && <p style={{ margin: 0, color: BAD }}>{sheet.error}</p>}
      {sheet && !sheet.error && (
        <>
          <div style={{ fontSize: "var(--fs-13)" }} data-testid="autocount-summary">
            {sheet.docs.length} documents · {sheet.lines} lines · Dr {rm(sheet.debitSen)} · Cr {rm(sheet.creditSen)}
          </div>
          {sheet.problems.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18, color: BAD, fontSize: "var(--fs-12)" }}>
              {sheet.problems.slice(0, 20).map((p) => <li key={p}>{p}</li>)}
              {sheet.problems.length > 20 && <li>and {sheet.problems.length - 20} more</li>}
            </ul>
          )}
          <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "center" }}>
            <Button variant="primary" size="sm" onClick={() => void go()} disabled={!ready}>{busy ? "Booking…" : "Book the journals"}</Button>
            {progress && <span style={{ fontSize: "var(--fs-12)", color: MUTED }}>{progress} documents</span>}
          </div>
        </>
      )}
      {result && (
        <div style={{ fontSize: "var(--fs-13)", color: result.errors.length ? BAD : GOOD }} data-testid="autocount-result">
          {result.posted} booked, {result.already} already there{result.errors.length ? `, ${result.errors.length} refused` : ""}.
          {result.errors.length > 0 && (
            <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: "var(--fs-12)" }}>
              {result.errors.slice(0, 50).map((e) => <li key={e.docNo + e.error}>{e.docNo}: {e.error}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
