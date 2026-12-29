// Conts only (not part of Houzs's code): Split, on a petty cash claim waiting for a check (finance, 29 Dec 2026): several
// receipts handed in as one claim. Its files are cut into pages and read; each receipt gets a line with its own account,
// department, unit or project, description and amount, beside the page it came from. Check and book checks the claim with
// those lines. The lines must equal the claim, unless finance ticks that the claim's amount is wrong. Save draft keeps the
// lines as they are, booking nothing: opened again, Split goes on from them and reads no page a second time.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../components/Button";
import { Modal } from "../vendor/scm/components/Modal";
import { MoneyInput } from "../vendor/scm/components/MoneyInput";
import { SearchCombo } from "../vendor/scm/components/SearchCombo";
import { PV_FILE_ACCEPT, fileToBase64, useExtractBills, type ExtractedBill } from "../vendor/scm/lib/payment-voucher-queries";
import { splitPdfPages } from "../vendor/scm/lib/pdf-split-request";
import { fmtDate, fmtSenPlain } from "../vendor/shared/format";
import { userErrorText } from "../lib/error-sentences";
import { Money } from "./ClaimsParts";
import { financeReceiptFileUrl, type Receipt, type SplitDraftLine } from "./claimsQueries";
import { LineSubSelect, LineTarget, repurpose, useProjectSides } from "./VoucherLineFor";
import { addedLine, linesAsSent, linesFromDraft, linesFromReads, linesToKeep, linesToSend, needs, totalOf, unfinished, type SplitLine } from "./splitClaim";
import { useSubDepartments } from "./subDepartmentQueries";
import styles from "../pages/scm/SalesOrderDetail.module.css";

/** Pages read at once, and the most lines a claim takes (the engine's MAX_LINES). */
const READS_AT_ONCE = 3;
const MAX_LINES = 100;
type Page = { file: File; url: string };

/** A receipt's file; the blob: URL is already downloaded with the session. */
async function receiptFile(receiptId: string, f: Receipt["files"][number]): Promise<File> {
  const url = await financeReceiptFileUrl(receiptId, f.id, f.mime);
  try { return new File([await (await fetch(url)).blob()], f.fileName, { type: f.mime }); } finally { URL.revokeObjectURL(url); }
}

export function SplitClaimDialog({ receipt, accounts, onCheck, onSaveDraft, onClose }: {
  receipt: Receipt; accounts: { code: string; name: string }[]; onClose: () => void;
  /** Checks the claim with these lines; the reason when it was not checked, null when it was. */
  onCheck: (lines: ReturnType<typeof linesToSend>) => Promise<string | null>;
  /** Keeps the lines as they are; the reason when they were not saved, null when they were. */
  onSaveDraft: (draft: { lines: SplitDraftLine[]; changeTotal: boolean }) => Promise<string | null>;
}) {
  const [pages, setPages] = useState<Page[]>([]);
  const [shown, setShown] = useState(0);
  /* A draft goes on where it was left, unless the claim's own lines changed since. */
  const [draft] = useState(() => (receipt.splitDraft ? linesFromDraft(receipt.lines, receipt.splitDraft) : null));
  const [lines, setLines] = useState<SplitLine[]>(() => draft ?? linesAsSent(receipt.lines));
  const [notes, setNotes] = useState<string[]>(() => (receipt.splitDraft && !draft ? ["The claim has changed since the draft was saved, so the draft is not used."] : []));
  const [reading, setReading] = useState<string | null>("Opening the receipts…");
  const [changeTotal, setChangeTotal] = useState(() => draft != null && receipt.splitDraft!.changeTotal);
  const [saving, setSaving] = useState<"check" | "draft" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const subs = useSubDepartments().data?.subDepartments ?? [];
  const sideOf = useProjectSides();
  const extract = useExtractBills();
  const readOne = extract.mutateAsync;
  const options = useMemo(() => accounts.map((a) => ({ value: a.code, label: `${a.code} ${a.name}` })), [accounts]);

  /* Read once, when it opens. Closed meanwhile, no further page is read. */
  const latest = useRef({ receipt, accounts, readOne, drafted: draft != null });
  useEffect(() => {
    let stopped = false;
    const closed = () => stopped;
    const urls: string[] = [];
    const { receipt: r, accounts: known, readOne: read, drafted } = latest.current;
    void (async () => {
      const said: string[] = [];
      const files: File[] = [];
      /* The formal invoice sent later is the same purchase again. */
      for (const f of r.files.filter((x) => !x.officialDoc)) {
        if (!PV_FILE_ACCEPT.split(",").includes(f.mime)) { said.push(`${f.fileName} is not a photo or PDF this can read.`); continue; }
        try {
          const file = await receiptFile(r.id, f);
          if (closed()) return;
          if (f.mime !== "application/pdf") { files.push(file); continue; }
          try {
            const cut = await splitPdfPages(file);
            files.push(...(cut.length ? cut : [file]));
          } catch (e) { files.push(file); said.push(`${f.fileName} is read as one paper: ${userErrorText(e, "it could not be cut into pages.")}`); }
        } catch (e) { said.push(`${f.fileName}: ${userErrorText(e, "it could not be opened.")}`); }
      }
      if (closed()) return;
      setPages(files.map((file) => { const url = URL.createObjectURL(file); urls.push(url); return { file, url }; }));
      if (drafted) { setNotes(said); setReading(null); return; }
      const reads: ExtractedBill[] = new Array(files.length);
      let next = 0, done = 0;
      const say = () => { if (!closed()) setReading(`Reading the receipts… ${done} of ${files.length} pages`); };
      say();
      await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, files.length) }, async () => {
        for (let i = next++; i < files.length && !closed(); i = next++) {
          try {
            const got = (await read([{ files: [{ name: files[i]!.name, mime: files[i]!.type, dataBase64: await fileToBase64(files[i]!) }] }])).bills.at(0);
            reads[i] = got ? { ...got, index: i } : { index: i, ok: false, reason: "" };
          } catch { reads[i] = { index: i, ok: false, reason: "" }; }
          done += 1;
          say();
        }
      }));
      if (closed()) return;
      const out = linesFromReads(r.lines, reads, new Set(known.map((a) => a.code)));
      setLines(out.lines);
      setNotes((before) => [...before, ...said, ...out.notes]);
      setReading(null);
    })();
    return () => { stopped = true; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, []);

  const change = (rid: number, fn: (l: SplitLine) => SplitLine) => setLines((all) => all.map((l) => (l.rid === rid ? fn(l) : l)));
  const total = totalOf(lines);
  const off = receipt.amountSen - total;
  const open = unfinished(lines);
  const ready = !reading && open === 0 && (off === 0 || changeTotal);
  /* An owner's part stays only while a line is for that unit. */
  const lost = (receipt.recoveries ?? []).some((x) => !lines.some((l) => l.unitId === x.unitId));
  const save = async (how: "check" | "draft") => {
    setSaving(how); setError(null);
    try {
      const why = how === "check" ? await onCheck(linesToSend(lines, sideOf)) : await onSaveDraft({ lines: linesToKeep(lines, sideOf), changeTotal: changeTotal && off !== 0 });
      if (why) setError(why); else onClose();
    } finally { setSaving(null); }
  };
  const page = pages.at(shown);
  const need = (on: boolean) => (on ? "block rounded ring-2 ring-warning-text" : "block");
  return (
    <Modal title={`Split ${receipt.receiptNo}, RM ${fmtSenPlain(receipt.amountSen)}`} ariaLabel={`Split ${receipt.receiptNo}`} width="min(1280px, 100%)" onClose={() => { if (!saving) onClose(); }}>
      {reading ? <div role="status">{reading}</div> : <div className="text-sm text-ink-muted">Compare each line with its page before you book it.{draft && ` Draft saved ${receipt.splitDraft!.savedBy ? `by ${receipt.splitDraft!.savedBy} ` : ""}on ${fmtDate(receipt.splitDraft!.savedAt)}.`}</div>}
      {notes.length > 0 && <ul className="text-sm text-warning-text" style={{ margin: 0, paddingLeft: 18 }}>{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
        {page && (
          <div style={{ flex: "1 1 300px", minWidth: 0 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
              {pages.map((p, i) => <Button key={p.url} className="h-8" variant={i === shown ? "primary" : "secondary"} aria-pressed={i === shown} aria-label={`Page ${i + 1}`} onClick={() => setShown(i)}>{i + 1}</Button>)}
            </div>
            {page.file.type === "application/pdf"
              ? <iframe src={`${page.url}#view=FitH`} title={`Page ${shown + 1}`} style={{ width: "100%", height: "60vh", border: "1px solid var(--line)", background: "var(--c-paper)" }} />
              : <img src={page.url} alt={`Page ${shown + 1}`} style={{ maxWidth: "100%", maxHeight: "60vh", border: "1px solid var(--line)" }} />}
          </div>
        )}
        <div style={{ flex: "2 1 520px", minWidth: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          {!reading && lines.map((l, i) => {
            const n = i + 1, miss = needs(l);
            return (
              <div key={l.rid} role="group" aria-label={`Line ${n}`} onFocus={() => { if (l.page != null && pages[l.page - 1]) setShown(l.page - 1); }}
                style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 12, background: "var(--c-paper)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <strong>Line {n}{l.page != null ? `, page ${l.page}` : ""}</strong>
                  {lines.length > 1 && <Button className="h-8" variant="ghost" aria-label={`Remove line ${n}`} disabled={!!saving} onClick={() => setLines((all) => all.filter((x) => x.rid !== l.rid))}>Remove</Button>}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
                  <label className={styles.field}><span className={styles.fieldLabel}>Description</span>
                    <span className={need(miss.description)}><input aria-label={`Line ${n} description`} className={styles.fieldInput} maxLength={300} value={l.description} onChange={(e) => change(l.rid, (x) => ({ ...x, description: e.target.value }))} /></span></label>
                  <div className={styles.field}><span className={styles.fieldLabel}>Account</span>
                    <span className={need(miss.account)}><SearchCombo aria-label={`Line ${n} account`} className={styles.fieldInput} options={options} value={l.accountCode} onChange={(v) => change(l.rid, (x) => ({ ...x, accountCode: v }))} /></span></div>
                  <div className={styles.field}><span className={styles.fieldLabel}>Department</span>
                    <span className={need(miss.department)}><LineSubSelect n={n} line={l} subs={subs} className={styles.fieldInput} onChange={(id) => change(l.rid, (x) => repurpose(x, { subDepartmentId: id }, sideOf, subs))} /></span></div>
                  <div className={styles.field}><span className={styles.fieldLabel}>Project or unit</span>
                    <LineTarget n={n} line={l} subs={subs} inputClass={styles.fieldInput} onUnit={(id) => change(l.rid, (x) => repurpose(x, { unitId: id }, sideOf, subs))} onProject={(id) => change(l.rid, (x) => repurpose(x, { projectId: id }, sideOf, subs))} /></div>
                  <label className={styles.field}><span className={styles.fieldLabel}>Amount (RM)</span>
                    <span className={need(miss.amount)}><MoneyInput bare aria-label={`Line ${n} amount`} inputClassName={styles.fieldInput} valueSen={l.amountSen} onCommit={(sen) => change(l.rid, (x) => ({ ...x, amountSen: sen ?? 0 }))} /></span></label>
                </div>
              </div>
            );
          })}
          {!reading && <div><Button className="h-8" variant="secondary" disabled={!!saving || lines.length >= MAX_LINES} onClick={() => setLines((all) => [...all, addedLine(all)])}>Add a line</Button></div>}
        </div>
      </div>
      {!reading && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 20px", alignItems: "center", justifyContent: "space-between" }}>
          <span>Claim: <Money sen={receipt.amountSen} strong /></span>
          <span>Lines: <Money sen={total} strong /></span>
          <span role="status" className={ready ? undefined : "text-warning-text"}>
            {off !== 0 && !changeTotal ? `RM ${fmtSenPlain(Math.abs(off))} ${off > 0 ? "still to add" : "too much"}` : open ? `${open} ${open === 1 ? "line" : "lines"} still to fill in` : "Ready to check"}
          </span>
          {off !== 0 && total > 0 && (
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={changeTotal} onChange={(e) => setChangeTotal(e.target.checked)} />
              The claim is wrong: change it to RM {fmtSenPlain(total)}
            </label>
          )}
        </div>
      )}
      {!reading && lost && <div className="text-warning-text">An owner pays back part of this claim. No line is for that unit now, so the owner will not be charged.</div>}
      {error && <div role="alert" className="text-err">{error}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <Button variant="secondary" disabled={!!saving} onClick={onClose}>Cancel</Button>
        <Button variant="secondary" disabled={!!reading || !!saving || lines.length === 0} onClick={() => void save("draft")}>{saving === "draft" ? "Saving…" : "Save draft"}</Button>
        <Button disabled={!ready || !!saving} onClick={() => void save("check")}>{saving === "check" ? "Booking…" : "Check and book"}</Button>
      </div>
    </Modal>
  );
}
