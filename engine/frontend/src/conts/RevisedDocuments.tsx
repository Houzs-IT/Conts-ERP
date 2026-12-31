// Conts only (not part of Houzs's code): the Revised documents tab of Payment requests (finance, 31 Dec 2026): a supplier
// revised the quotation or invoice of a request already booked. The system reads the old and the new paper line by line;
// finance corrects the lines, chooses the account of each that changed, and accepts it. The AP invoice takes the new
// total, only the changes are booked, and the deposit or balance still to pay follows. Engine:
// conts/request-revision-finance.ts.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { Button } from "../components/Button";
import { DataTable, type Column } from "../components/DataTable";
import { Modal } from "../vendor/scm/components/Modal";
import { MoneyInput } from "../vendor/scm/components/MoneyInput";
import { AccountSelect } from "../vendor/scm/components/AccountSelect";
import { useAccounts } from "../vendor/scm/lib/accounting-queries";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtDate, fmtSenPlain } from "../vendor/shared/format";
import { userErrorText } from "../lib/error-sentences";
import { FileButtons, Money } from "./ClaimsParts";
import { ProjectPicker } from "./Pickers";
import { useFinanceAction, type ClaimFile, type RequestRevision } from "./claimsQueries";
import { addsUp, changedRows, stateOf, whyNot, type RevisedRow } from "./revisedDocument";
import styles from "../pages/scm/SalesOrderDetail.module.css";

const PATH = "/accounting/request-revisions";
type Result = {
  invoiceNumber: string; billTotalSen: number; changeNo: string | null; jeNo: string | null; creditNoteNo: string | null; creditSen: number;
  deposit: { requestNo: string; nowSen: number } | null; balance: { requestNo: string; nowSen: number } | null;
};
type RevisionListRow = RequestRevision & {
  requestNo: string; supplierName: string; project: string; invoiceNumber: string; paidSen: number;
  deposit: { amountSen: number; newSen: number } | null; result: Result | null;
};
type PoChange = { name: string; beforeSen: number; nowSen: number };
type PoCard = { id: string; poNumber: string; totalSen: number };
type Detail = RequestRevision & {
  requestNo: string; supplierName: string; project: string; oldKind: "QUOTATION" | "INVOICE";
  bill: { id: string; invoiceNumber: string; status: string; provisional: boolean; totalSen: number; paidSen: number };
  oldFiles: ClaimFile[]; newFiles: ClaimFile[]; read: { vendorName: string | null; number: string | null; date: string | null; totalSen: number | null } | null;
  lines: RevisedRow[]; pos: { linked: PoCard[]; gate: { state: "AGREES" | "LOCKED" | "OFF"; totalSen: number; gapSen: number } }; noPoNeeded: boolean;
  poChanges: Array<{ poId: string; poNumber: string; isNew: boolean; wasTotalSen: number | null; totalSen: number; changes: PoChange[] }> | null; projectIds: (number | null)[];
};
type Answer = {
  revision: Detail; result: Result | null; bills: { id: string; invoiceNumber: string; totalSen: number }[];
  affects: { paidSen: number; drafts: string[]; deposit: { requestNo: string; amountSen: number; share: number } | null; balance: { requestNo: string; amountSen: number; status: string; beforeSen: number } | null };
};

export const useRevisions = (enabled = true) => useQuery({ queryKey: ["request-revisions"], enabled, queryFn: () => authedFetch<{ revisions: RevisionListRow[] }>(PATH) });
const word = (k: "QUOTATION" | "INVOICE") => (k === "INVOICE" ? "invoice" : "quotation");
const rm = (sen: number) => `RM ${fmtSenPlain(Math.abs(sen))}`;
export function Signed({ sen }: { sen: number }) { return <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{sen > 0 ? "+" : sen < 0 ? "−" : ""}{rm(sen)}</span>; }
const STATUS: Record<RequestRevision["status"], [string, string]> = {
  FINANCE: ["To check", "bg-warning-bg text-warning-text"], REVIEW: ["With the reviewer", "bg-surface-2 text-ink-secondary"], ACCEPTED: ["Accepted", "bg-synced-bg text-synced"],
  RETURNED: ["Sent back", "bg-err-bg text-err"], WITHDRAWN: ["Taken back", "bg-surface-2 text-ink-secondary"],
};
const Pill = ({ tone, children }: { tone: string; children: ReactNode }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`} style={{ whiteSpace: "nowrap" }}>{children}</span>;

export function RevisedDocuments({ edit }: { edit: boolean }) {
  const q = useRevisions();
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const columns = useMemo<Column<RevisionListRow>[]>(() => [
    {
      key: "no", label: "Request", getValue: (r) => r.requestNo,
      render: (r) => <span><span style={{ fontWeight: 600 }}>{r.requestNo}</span><span className="block text-xs text-ink-muted">Revised {word(r.kind)}, {fmtDate(r.sentAt)}</span></span>,
    },
    {
      key: "supplier", label: "Supplier", getValue: (r) => r.supplierName, searchValue: (r) => `${r.supplierName} ${r.project} ${r.invoiceNumber}`,
      render: (r) => <span>{r.supplierName}<span className="block text-xs text-ink-muted" style={{ whiteSpace: "normal" }}>{[r.invoiceNumber, r.project].filter(Boolean).join(" · ")}</span></span>,
    },
    {
      key: "total", label: "New total", align: "right", getValue: (r) => r.newTotalSen, exportValue: (r) => r.newTotalSen / 100, exportFormat: "money",
      render: (r) => <span><Money sen={r.newTotalSen} strong /><span className="block text-xs text-ink-muted">Was <Money sen={r.oldTotalSen} /></span></span>,
    },
    {
      key: "left", label: "Still to pay", align: "right", getValue: (r) => Math.max(0, r.newTotalSen - r.paidSen), exportValue: (r) => Math.max(0, r.newTotalSen - r.paidSen) / 100, exportFormat: "money",
      render: (r) => (r.status === "RETURNED" ? <span className="text-ink-muted">—</span> : (
        <span><Money sen={Math.max(0, r.newTotalSen - r.paidSen)} />
          {r.paidSen > 0 && <span className="block text-xs text-ink-muted">Paid <Money sen={r.paidSen} /></span>}
          {r.deposit && <span className="block text-xs text-ink-muted">Deposit <Money sen={r.deposit.newSen} /></span>}</span>
      )),
    },
    {
      key: "status", label: "Status", getValue: (r) => STATUS[r.status][0],
      render: (r) => <span><Pill tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Pill>
        {r.status !== "FINANCE" && r.status !== "REVIEW" && <span className="block text-xs text-ink-muted" style={{ whiteSpace: "normal" }}>{[r.decidedBy, r.decidedAt && fmtDate(r.decidedAt), r.status === "RETURNED" ? r.reason : r.result?.creditNoteNo].filter(Boolean).join(" · ")}</span>}</span>,
    },
    {
      key: "act", label: "Check", getValue: () => "",
      render: (r) => <Button className="h-8" variant={edit && r.status === "FINANCE" ? "primary" : "secondary"} onClick={() => { setSaid(null); setOpen(r.id); }}>{edit && r.status === "FINANCE" ? "Check" : "Open"}</Button>,
    },
  ], [edit]);
  return (
    <>
      {said && <div role="status" className="text-synced">{said}</div>}
      <DataTable<RevisionListRow>
        tableId="conts-revised-documents" columns={columns} rows={q.data?.revisions ?? null} loading={q.isLoading} error={q.isError ? "The revised documents did not load." : null}
        emptyLabel="No supplier has revised a quotation or invoice." getRowKey={(r) => r.id} clientSearch={{ placeholder: "Search request, supplier, project…" }}
        onRowDoubleClick={(r: RevisionListRow) => { setSaid(null); setOpen(r.id); }}
      />
      {open && <RevisionDialog key={open} id={open} edit={edit} onClose={() => setOpen(null)} onDone={(text) => { setOpen(null); setSaid(text); }} />}
    </>
  );
}

/** A box for an amount that may be below zero (a discount line). */
function LineMoney({ label, sen, onChange, disabled }: { label: string; sen: number; onChange: (sen: number) => void; disabled: boolean }) {
  const show = (n: number) => (n / 100).toFixed(2);
  const [text, setText] = useState<string | null>(null);
  return <input aria-label={label} className={styles.fieldInput} inputMode="decimal" style={{ textAlign: "right" }} disabled={disabled} value={text ?? `${sen < 0 ? "-" : ""}${fmtSenPlain(Math.abs(sen))}`}
    onFocus={() => setText(show(sen))} onBlur={() => setText(null)}
    onChange={(e) => {
      const v = e.target.value.replace(/,/g, "");
      if (!/^-?\d*\.?\d{0,2}$/.test(v)) return;
      setText(v);
      const n = Math.round(Number(v || 0) * 100);
      if (Number.isSafeInteger(n)) onChange(n);
    }} />;
}
const Box = ({ tone, children, alert }: { tone: "info" | "warn" | "bad"; children: ReactNode; alert?: boolean }) => (
  <div role={alert ? "alert" : undefined} className={`rounded-lg px-3 py-2 text-sm ${tone === "bad" ? "bg-err-bg text-err" : tone === "warn" ? "bg-warning-bg text-warning-text" : "bg-surface-2 text-ink-secondary"}`}>{children}</div>
);
const Row = ({ label, children }: { label: ReactNode; children: ReactNode }) => <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}><span>{label}</span><span>{children}</span></div>;
const ROW_TONE = { Same: "bg-surface-2 text-ink-secondary", Added: "bg-synced-bg text-synced", Removed: "bg-err-bg text-err", Changed: "bg-warning-bg text-warning-text" };
const fileUrl = (id: string) => (fileId: string, mime: string) => api.fetchBlobUrl(`/api/scm${PATH}/${id}/files/${fileId}`, mime);

/** The papers side by side, in the dialog: a PDF in a frame, a photo as it is. */
function Papers({ id, title, files }: { id: string; title: string; files: ClaimFile[] }) {
  const [at, setAt] = useState(0);
  const file = files.at(at);
  const [url, setUrl] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    if (!file) return;
    let live = true, made: string | null = null;
    setUrl(null); setBad(false);
    fileUrl(id)(file.id, file.mime).then((u) => { made = u; if (live) setUrl(u); else URL.revokeObjectURL(u); }, () => { if (live) setBad(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [id, file]);
  return (
    <div style={{ flex: "1 1 280px", minWidth: 0 }}>
      <div className="text-xs font-semibold text-ink-muted" style={{ marginBottom: 6 }}>{title}</div>
      {files.length > 1 && <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 6 }}>{files.map((f, i) => <Button key={f.id} className="h-8" variant={i === at ? "primary" : "secondary"} aria-label={`${title}, file ${i + 1}`} onClick={() => setAt(i)}>{i + 1}</Button>)}</div>}
      {!file ? <span className="text-ink-muted">No file.</span> : bad ? <span className="text-err">The paper did not open.</span> : !url ? <span role="status">Opening…</span>
        : file.mime === "application/pdf" ? <iframe src={`${url}#view=FitH`} title={file.fileName} style={{ width: "100%", height: "55vh", border: "1px solid var(--line)" }} />
          : <img src={url} alt={file.fileName} style={{ maxWidth: "100%", border: "1px solid var(--line)" }} />}
    </div>
  );
}

function RevisionDialog({ id, edit, onClose, onDone }: { id: string; edit: boolean; onClose: () => void; onDone: (said: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["request-revisions", id], queryFn: () => authedFetch<Answer>(`${PATH}/${id}`), refetchOnWindowFocus: false });
  const act = useFinanceAction();
  const accounts = useAccounts().data?.accounts ?? [];
  const [rows, setRows] = useState<(RevisedRow & { key: number })[] | null>(null);
  const nextKey = useRef(0);
  const [total, setTotal] = useState(0);
  const [project, setProject] = useState<number | null>(null);
  const [number, setNumber] = useState("");
  const [billId, setBillId] = useState<string | null>(null);
  const [only, setOnly] = useState(false);
  const [papers, setPapers] = useState(false);
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"accept" | "back" | null>(null);
  const d = q.data?.revision, a = q.data?.affects;
  const open = !!d && edit && d.status === "FINANCE";

  const fill = (r: Detail) => {
    setRows(r.lines.map((l) => ({ ...l, key: nextKey.current++ })));
    if (r.read?.number) setNumber((n) => n || r.read!.number!);
  };
  /* Once: the papers are read when nobody has yet; the bill's own lines stand in if they cannot be. */
  const started = useRef(false);
  useEffect(() => {
    if (!d || started.current) return;
    started.current = true;
    setTotal(d.newTotalSen); setProject(d.projectIds.length === 1 ? d.projectIds[0]! : null); setBillId(d.bill.id);
    fill(d);
    if (!open || d.read) return;
    setReading(true);
    authedFetch<{ revision: Detail }>(`${PATH}/${id}/read`, { method: "POST", body: "{}" })
      .then((x) => fill(x.revision), (e: unknown) => setReadNote(userErrorText(e, "The papers could not be read. Type the lines in.")))
      .finally(() => setReading(false));
  }, [d, open, id]);

  if (!d || !a || !rows) {
    return <Modal title="Revised document" ariaLabel="Revised document" width="min(760px, 100%)" onClose={onClose}>{q.isError ? <Box tone="bad" alert>{userErrorText(q.error, "It did not load.")}</Box> : <span role="status">Opening…</span>}</Modal>;
  }
  const kind = word(d.kind), bills = q.data!.bills, bill = bills.find((b) => b.id === billId) ?? { id: d.bill.id, invoiceNumber: d.bill.invoiceNumber, totalSen: d.oldTotalSen };
  const oldTotal = bill.totalSen, sums = addsUp(rows), up = total > oldTotal;
  const paid = a.paidSen, over = Math.max(0, d.bill.paidSen - total);
  const held = a.drafts.length > 0 && (!up || !!a.deposit) ? `${a.drafts.join(", ")} is drafted for the old amount. Cancel it first, so the wrong amount is not paid.` : null;
  const why = held ?? whyNot(rows, oldTotal, total);
  const change = (key: number, to: Partial<RevisedRow>) => setRows((all) => all!.map((r) => (r.key === key ? { ...r, ...to } : r)));
  const nameOf = (code: string | null) => { const x = accounts.find((y) => y.account_code === code); return x ? `${x.account_code} ${x.account_name}` : code ?? ""; };
  const booked = changedRows(rows).reduce((m, r) => m.set(r.accountCode ?? "", (m.get(r.accountCode ?? "") ?? 0) + r.newSen - r.oldSen), new Map<string, number>());
  const depositNow = a.deposit ? Math.max(1, Math.min(total, Math.round(total * a.deposit.share))) : 0;
  const finish = async (what: "accept" | "back") => {
    setBusy(what); setError(null);
    try {
      if (what === "back") {
        await act.mutateAsync({ path: `${PATH}/${id}/reject`, body: { reason } });
        onDone(`${d.requestNo}: sent back to the requester. Nothing was booked.`);
      } else {
        const x = await act.mutateAsync({ path: `${PATH}/${id}/accept`, body: {
          lines: rows.map(({ description, oldSen, newSen, accountCode }) => ({ description, oldSen, newSen, accountCode })), newTotalSen: total, projectId: project, apInvoiceId: bill.id,
          ...(d.kind === "INVOICE" && number.trim() ? { invoiceNumber: number.trim() } : {}),
        } }) as { result: Result };
        const r = x.result;
        onDone(`${d.requestNo}: accepted. ${r.invoiceNumber} is now ${rm(r.billTotalSen)}.${r.creditNoteNo ? ` Supplier credit note ${r.creditNoteNo} made for ${rm(r.creditSen)}.` : r.deposit ? ` The deposit to pay is now ${rm(r.deposit.nowSen)}.` : ` Still to pay ${rm(Math.max(0, r.billTotalSen - paid))}.`}`);
      }
      void qc.invalidateQueries({ queryKey: ["request-revisions"] });
    } catch (e) { setError(userErrorText(e, "Not saved.")); } finally { setBusy(null); }
  };
  const match = (got: number, want: number) => (got === want ? <span className="text-synced">{rm(got)}, matches</span> : <span className="text-err">{rm(got)}, {rm(got - want)} {got < want ? "missing" : "too much"}</span>);
  const same = d.kind === d.oldKind;
  const gate = d.pos.gate, poNames = d.pos.linked.map((p) => p.poNumber).join(", ");
  const other = d.read?.vendorName && !d.read.vendorName.toLowerCase().includes(d.supplierName.toLowerCase().split(" ")[0]!) ? d.read.vendorName : null;
  const grid: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10, alignItems: "end" };
  return (
    <Modal title={`Revised ${kind} · ${d.requestNo} · ${d.supplierName}`} ariaLabel={`Revised ${kind}, ${d.requestNo}`} width="min(980px, 100%)" onClose={() => { if (!busy) onClose(); }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        {([[`Old ${word(d.oldKind)}`, oldTotal, d.oldFiles, null], [same ? `Revised ${kind}` : "Invoice, new total", total, d.newFiles, other]] as const).map(([title, sen, files, from]) => (
          <div key={title} className="rounded-lg border border-line bg-surface" style={{ flex: "1 1 240px", padding: 12, display: "flex", flexDirection: "column", gap: 4 }}>
            <span className="text-xs text-ink-muted">{title}</span><Money sen={sen} strong />
            <FileButtons files={files} open={fileUrl(d.id)} />
            {from && <span className="text-xs text-err">The paper says: {from}</span>}
          </div>
        ))}
      </div>
      <div><Button className="h-8" variant="secondary" aria-expanded={papers} onClick={() => setPapers(!papers)}>{papers ? "Hide the papers" : "Show both papers"}</Button></div>
      {papers && <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}><Papers id={d.id} title={`Old ${word(d.oldKind)}`} files={d.oldFiles} /><Papers id={d.id} title={`Revised ${kind}`} files={d.newFiles} /></div>}
      <div><strong>{d.sentBy ?? "Requester"} says:</strong> {d.note}</div>
      {d.status === "ACCEPTED" && q.data!.result && (
        <Box tone="info">Accepted by {d.decidedBy} on {fmtDate(d.decidedAt)}. {q.data!.result.invoiceNumber} became {rm(q.data!.result.billTotalSen)}.
          {q.data!.result.jeNo && ` Booked in ${q.data!.result.jeNo}.`}{q.data!.result.creditNoteNo && ` Supplier credit note ${q.data!.result.creditNoteNo}.`}</Box>
      )}
      {d.status === "RETURNED" && <Box tone="bad">Sent back by {d.decidedBy}: {d.reason}</Box>}
      {d.status === "REVIEW" && <Box tone="info">The reviewer is checking the purchase order. You can accept it after that.</Box>}

      {open && <>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}><strong>What changed, line by line</strong>
          <label className="text-sm"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Only show changes</label></div>
        <div className="text-sm text-ink-muted" role="status">{reading ? "Reading both papers…" : readNote ?? "The system read these from both papers. Correct anything that is wrong, then choose the account."}</div>
        {!reading && rows.map((r, i) => {
          const state = stateOf(r), moved = r.newSen !== r.oldSen, n = i + 1;
          if (only && !moved && r.description) return null;
          return (
            <div key={r.key} role="group" aria-label={`Line ${n}`} className="rounded-lg border border-line bg-surface" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <Pill tone={ROW_TONE[state]}>{state}</Pill>
                <input aria-label={`Line ${n} description`} className={styles.fieldInput} style={{ flex: 1, minWidth: 0 }} maxLength={200} placeholder="Description" value={r.description} onChange={(e) => change(r.key, { description: e.target.value })} />
                <Button className="h-8" variant="ghost" aria-label={`Remove line ${n}`} disabled={!!busy} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>✕</Button>
              </div>
              <div style={grid}>
                <label className={styles.field}><span className={styles.fieldLabel}>Old (RM)</span><LineMoney label={`Line ${n} old amount`} sen={r.oldSen} disabled={!!busy} onChange={(oldSen) => change(r.key, { oldSen })} /></label>
                <label className={styles.field}><span className={styles.fieldLabel}>New (RM)</span><LineMoney label={`Line ${n} new amount`} sen={r.newSen} disabled={!!busy} onChange={(newSen) => change(r.key, { newSen })} /></label>
                <div className={styles.field}><span className={styles.fieldLabel}>Change</span><span>{moved ? <Signed sen={r.newSen - r.oldSen} /> : "—"}</span></div>
                <div className={styles.field} style={{ gridColumn: "span 2" }}><span className={styles.fieldLabel}>Account</span>
                  {moved ? <span className={r.accountCode ? "block" : "block rounded ring-2 ring-warning-text"}><AccountSelect accounts={accounts} value={r.accountCode ?? ""} className={styles.fieldInput} placeholder="Choose the account" ariaLabel={`Line ${n} account`} disabled={!!busy} onChange={(v) => change(r.key, { accountCode: v || null })} /></span>
                    : <span className="text-ink-muted">No change</span>}</div>
              </div>
            </div>
          );
        })}
        {!reading && <div><Button className="h-8" variant="secondary" onClick={() => setRows([...rows, { key: nextKey.current++, description: "", oldSen: 0, newSen: 0, accountCode: null }])}>Add a line</Button></div>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <label className={styles.field}><span className={styles.fieldLabel}>Total on the revised {kind} (RM)</span><MoneyInput bare aria-label="New total" inputClassName={styles.fieldInput} valueSen={total} onCommit={(s) => setTotal(s ?? 0)} /></label>
          <div className={styles.field}><span className={styles.fieldLabel}>Project</span><ProjectPicker value={project} onChange={setProject} inputClass={styles.fieldInput} /></div>
          {d.kind === "INVOICE" && <label className={styles.field}><span className={styles.fieldLabel}>Supplier&apos;s invoice number</span><input className={styles.fieldInput} maxLength={80} value={number} onChange={(e) => setNumber(e.target.value)} /></label>}
          {bills.length > 1 && <label className={styles.field}><span className={styles.fieldLabel}>Which AP invoice</span><select className={styles.fieldInput} value={bill.id} onChange={(e) => setBillId(e.target.value)}>{bills.map((b) => <option key={b.id} value={b.id}>{b.invoiceNumber}, {rm(b.totalSen)}</option>)}</select></label>}
        </div>
        <div className="rounded-lg border border-line bg-surface" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 4 }}>
          <Row label="Old lines add up to">{match(sums.oldSen, oldTotal)}</Row><Row label="New lines add up to">{match(sums.newSen, total)}</Row>
          <hr className="border-line" />
          <Row label="Old total"><Money sen={oldTotal} /></Row><Row label="New total"><Money sen={total} /></Row><Row label="Difference"><Signed sen={total - oldTotal} /></Row><Row label="Already paid"><Money sen={paid} /></Row>
          <Row label={<strong>{paid > total ? "Supplier owes us" : "New balance"}</strong>}><Money sen={Math.abs(total - paid)} strong /></Row>
        </div>
      </>}
      {(open || d.status === "REVIEW") && (
        <Box tone={d.noPoNeeded || gate.state !== "OFF" ? "info" : "warn"}>{d.noPoNeeded ? "The reviewer said no PO change is needed."
          : gate.state === "AGREES" ? `${poNames}: ${rm(gate.totalSen)}, agrees with the revised ${kind}.`
            : gate.state === "LOCKED" ? `${poNames}: ${rm(gate.totalSen)}. Goods are already received, so the PO was not lowered.`
              : poNames ? `${poNames}: ${rm(gate.totalSen)}. This does not agree with the revised ${kind}. Ask the reviewer.` : "No purchase order is linked to this request."}</Box>
      )}
      {(d.poChanges ?? []).map((p) => (
        <details key={p.poId} className="text-sm"><summary>What {d.reviewedBy ?? "the reviewer"} changed on {p.poNumber}</summary>
          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
            {p.changes.map((x, i) => <Row key={`${x.name}${i}`} label={x.name}>{rm(x.beforeSen)} → {rm(x.nowSen)}</Row>)}
            <Row label={<strong>PO total</strong>}>{p.wasTotalSen != null && `${rm(p.wasTotalSen)} → `}{rm(p.totalSen)}</Row>
          </div></details>
      ))}
      {open && !reading && <>
        {why ? <Box tone={held ? "bad" : "warn"}>{why}</Box> : <>
          {a.drafts.length > 0 && <Box tone="warn">{a.drafts.join(", ")} is still a draft for the old amount. After accepting, change it to the new balance, or post it and pay the rest later.</Box>}
          {a.deposit && <Box tone="info">The deposit on {a.deposit.requestNo} is not paid yet. It changes from {rm(a.deposit.amountSen)} to {rm(depositNow)}, {Math.round(a.deposit.share * 1000) / 10}% of the new total.</Box>}
          {d.kind === "INVOICE" && d.bill.provisional && <Box tone="info">This is the supplier&apos;s invoice. After accepting, {bill.invoiceNumber} is no longer marked as a quotation, and nobody has to send the formal invoice again.</Box>}
          {a.balance && (a.balance.status !== "PAID" || up) && <Box tone="info">{a.balance.requestNo} asks for {rm(a.balance.amountSen)}. It changes to {rm(Math.max(0, Math.max(total, d.bill.paidSen) - a.balance.beforeSen))} by itself.</Box>}
          {d.bill.paidSen >= oldTotal && up && <Box tone="info">This invoice is fully paid. Accepting opens it again for {rm(total - oldTotal)} only.</Box>}
          {over > 0 && <Box tone="info">{rm(over)} more than the new total was already paid. That part becomes a supplier credit note.</Box>}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="text-xs font-semibold text-ink-muted">What gets booked, dated today</span>
            <div style={{ overflowX: "auto" }}><table className="w-full text-sm"><thead><tr className="text-left text-ink-muted"><th>Debit</th><th>Credit</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
              <tbody>{[...booked].filter(([, sen]) => sen !== 0).map(([code, sen]) => (
                <tr key={code} className="border-t border-line"><td>{sen > 0 ? nameOf(code) : "Supplier"}</td><td>{sen > 0 ? "Supplier" : nameOf(code)}</td><td style={{ textAlign: "right" }}><Money sen={Math.abs(sen)} /></td></tr>
              ))}</tbody></table></div>
            <span className="text-xs text-ink-muted">{d.bill.status === "DRAFT" ? `${bill.invoiceNumber} is not posted yet, so nothing is booked until you post it.` : `Only the changes are booked. The first entry of ${bill.invoiceNumber} is not touched.`}</span>
          </div>
        </>}
        {reason != null && <label className={styles.field}><span className={styles.fieldLabel}>Why are you sending it back?</span><textarea className={styles.fieldInput} rows={2} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
      </>}
      {error && <Box tone="bad" alert>{error}</Box>}
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
        <Link className="text-sm underline" style={{ marginRight: "auto", alignSelf: "center" }} to={`/scm/ap-invoices?open=${encodeURIComponent(d.bill.id)}`}>Open {d.bill.invoiceNumber}</Link>
        <Button variant="secondary" disabled={!!busy} onClick={onClose}>Close</Button>
        {open && <>
          <Button variant="secondary" disabled={!!busy} onClick={() => {
            if (reason == null) { setReason(other ? "Another supplier: please make a new request." : ""); return; }
            if (!reason.trim()) { setError("Say why, so the requester knows."); return; }
            void finish("back");
          }}>{busy === "back" ? "Sending back…" : "Send back"}</Button>
          <Button disabled={!!busy || reading || !!why} title={why ?? undefined} onClick={() => void finish("accept")}>{busy === "accept" ? "Saving…" : over > 0 ? "Accept and make the credit note" : `Accept the revised ${kind}`}</Button>
        </>}
      </div>
    </Modal>
  );
}
