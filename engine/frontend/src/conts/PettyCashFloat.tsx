// Conts only (not part of Houzs's code): /scm/petty-cash/:id — one department's float: the balance, and every receipt
// handed in on it for a month, with photos (finance, chew 28 Oct 2026: 收据照片、按月份筛选和导出 Excel). Finance checks
// each receipt (choosing the account), rejects with a reason, records money repaid or returned, writes off, tops the
// float up, and exports the month to Excel. SOP 6; design §4.5, §4.7. A receipt that is no formal invoice is marked
// so (No formal invoice): the person sends the formal invoice from My claims (chew, 18 Dec 2026; FormalInvoiceControl).
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { writeScmHandoff } from "../lib/scmHandoffStorage";
import { PageHeader } from "../components/Layout";
import { Button } from "../components/Button";
import { StatCard } from "../components/StatCard";
import { DataTable, type Column } from "../components/DataTable";
import { usePrompt } from "../vendor/scm/components/PromptDialog";
import { useChoice } from "../vendor/scm/components/ChoiceDialog";
import { useConfirm } from "../vendor/scm/components/ConfirmDialog";
import { useAuth } from "../auth/AuthContext";
import { fmtSenPlain, fmtDate } from "../vendor/shared/format";
import { RECEIPT_STATUS, financeReceiptFileUrl, pettyPath, useFinanceAction, useFloatReceipts, type ClaimLine, type Receipt } from "./claimsQueries";
import { FileButtons, Money, useChooseBank, usePettyOptions } from "./ClaimsParts";
import { useLineDepartmentLabel } from "./SubDepartmentSelect";
import { exportPettyCash } from "./pettyCashExport";
import { FormalInvoiceControl, formalInvoiceLine } from "./FormalInvoiceControl";
import { projectLabel } from "./Pickers";
import { SplitClaimDialog } from "./SplitClaimDialog";
import { useProjectOptions } from "./projectLimitQueries";
import styles from "../pages/scm/SalesOrderDetail.module.css";
import { userErrorText } from "../lib/error-sentences";
import { useFollowing, useToday } from "../lib/useToday";

const ringgitToSen = (v: string): number | null => {
  const n = Number(v.replace(/[,\s]/g, "").replace(/^RM/i, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};
/** As ringgitToSen, but 0 (or blank) is allowed: the cash a keeper held at the start may be nothing. */
const ringgitToSen0 = (v: string): number | null => (v.trim() === "" || Number(v.replace(/[,\s]/g, "").replace(/^RM/i, "")) === 0 ? 0 : ringgitToSen(v));
/** What the lines say, each thing once: a claim for several POs often repeats itself. */
const eachOnce = (said: (string | null | undefined)[]): string => [...new Set(said.filter(Boolean))].join("; ");

export function PettyCashFloat() {
  const { id = "" } = useParams();
  const [month, setMonth] = useFollowing(useToday().slice(0, 7));
  const q = useFloatReceipts(id, month);
  const opts = usePettyOptions();
  const deptLabel = useLineDepartmentLabel();
  const act = useFinanceAction();
  const { can } = useAuth();
  const full = can("scm.payment_voucher.approve");
  const edit = can("scm.payment_voucher.write");
  const prompt = usePrompt();
  const choose = useChoice();
  const confirm = useConfirm();
  const chooseBank = useChooseBank();
  const navigate = useNavigate();
  const [note, setNote] = useState<string | null>(null);
  /* The claim open in Split: several receipts handed in as one (finance, 29 Dec 2026). */
  const [splitting, setSplitting] = useState<Receipt | null>(null);
  /* A claim with a split saved half done is checked through its split, never with the lines it was handed in with. */
  const run = async (path: string, body: unknown, method: "POST" | "PATCH" = "POST") => {
    setNote(null);
    try {
      const res = await act.mutateAsync({ path, body, method });
      const failed = (res.results as Array<{ ok: boolean; message?: string }> | undefined)?.filter((x) => !x.ok) ?? [];
      if (failed.length) setNote(failed.map((x) => x.message ?? "Not checked.").join(" "));
      return res;
    } catch (e) { setNote(userErrorText(e, "Not saved.")); return null; }
  };

  const f = q.data?.float;
  const receipts = q.data?.receipts ?? [];
  /* A line's project by its name and code, on screen and in the export (finance, 9 Dec 2026: "project 315" said
     nothing about which project it was). */
  const projects = useProjectOptions();
  const projectName = (id: number) => {
    const p = projects.data?.projects.find((x) => x.id === id);
    return p ? projectLabel(p) : `project ${id}`;
  };
  /** A line's amount and the project it is for: a PO for two projects has a line for each, with the same words. */
  const lineAmount = (l: ClaimLine) => `RM ${fmtSenPlain(l.amountSen)}${l.projectId != null ? ` for ${projectName(l.projectId)}` : ""}`;
  const waiting = receipts.filter((r) => r.status === "HANDED_IN");
  const accountName = (code: string | null) => (code ? opts.data?.expenseAccounts.find((a) => a.code === code)?.name ?? code : "—");

  /** An account for each of these lines, asked one by one; the first one chosen can go on the rest, as a claim for
      several POs has a line for each (chew, 16 Dec 2026). Null when finance closes the list. */
  const askAccounts = async (lines: ClaimLine[], ask: (l: ClaimLine) => { title: string; body: string }): Promise<string[] | null> => {
    const options = (opts.data?.expenseAccounts ?? []).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }));
    const codes: string[] = [];
    for (const l of lines) {
      const code = await choose({ ...ask(l), options });
      if (!code) return null;
      codes.push(code);
      const rest = lines.length - 1;
      if (codes.length > 1 || rest === 0) continue;
      const how = await choose({
        title: `${code} ${accountName(code)} for the other ${rest === 1 ? "line" : `${rest} lines`} too?`,
        options: [{ value: "all", label: rest === 1 ? "Yes, for both" : `Yes, for all ${lines.length}` }, { value: "each", label: "No, choose for each line" }],
      });
      if (!how) return null;
      if (how === "all") return lines.map(() => code);
    }
    return codes;
  };
  /** Finance chooses the account for every line that has none, then the receipt is checked and booked. */
  const linesWithAccounts = async (r: Receipt) => {
    const open = r.lines.filter((l) => !l.accountCode);
    const codes = await askAccounts(open, (l) => ({
      title: `What was ${l.description ?? r.vendorName ?? r.receiptNo} for?`, body: `${lineAmount(l)} — handed in by ${r.submitterName}`,
    }));
    return codes && r.lines.map((l) => ({ ...l, accountCode: l.accountCode ?? codes[open.indexOf(l)] }));
  };
  const check = async (r: Receipt) => {
    const lines = await linesWithAccounts(r);
    if (lines) await run(`${pettyPath}/receipts/check`, { items: [{ id: r.id, lines }] });
  };
  /** Split: the claim checked with a line per receipt; the reason when it was not. */
  const checkSplit = async (r: Receipt, lines: unknown[]): Promise<string | null> => {
    try {
      const res = await act.mutateAsync({ path: `${pettyPath}/receipts/check`, body: { items: [{ id: r.id, lines }] } });
      const failed = (res.results as Array<{ ok: boolean; message?: string }> | undefined)?.find((x) => !x.ok);
      return failed ? failed.message ?? "Not checked." : null;
    } catch (e) { return userErrorText(e, "Not checked."); }
  };
  /** Split saved half done: nothing is booked; the reason when it was not saved. */
  const saveDraft = async (r: Receipt, draft: unknown): Promise<string | null> => {
    try { await act.mutateAsync({ path: `${pettyPath}/receipts/${r.id}/split-draft`, body: draft, method: "PUT" }); return null; }
    catch (e) { return userErrorText(e, "The draft was not saved."); }
  };
  /** Checked by mistake (finance, 29 Dec 2026): the claim waits for a check again. */
  const undoCheck = async (r: Receipt) => {
    if (await confirm({ title: `Undo the check of ${r.receiptNo}?`, body: `RM ${fmtSenPlain(r.amountSen)} is taken back out of the ledger on the same date, and the claim waits for a check again. Its lines and accounts stay.`, confirmLabel: "Undo check" })) await run(`${pettyPath}/receipts/${r.id}/undo-check`, {});
  };
  const correct = async (r: Receipt) => {
    if (r.lines.length !== 1) { setNote("This receipt has several lines; check it as handed in, or reject it."); return; }
    const v = await prompt({ title: `The right amount on ${r.receiptNo}?`, defaultValue: fmtSenPlain(r.amountSen).replace(/,/g, ""), confirmLabel: "Use this amount",
      validate: (x) => (ringgitToSen(x) == null ? "Enter an amount in RM." : null) });
    if (v == null) return;
    const lines = await linesWithAccounts(r);
    if (lines) await run(`${pettyPath}/receipts/check`, { items: [{ id: r.id, lines: [{ ...lines[0], amountSen: ringgitToSen(v) }] }] });
  };
  const checkAll = async () => {
    const drafts = waiting.filter((r) => r.splitDraft).length;
    const ready = waiting.filter((r) => !r.splitDraft && r.lines.every((l) => l.accountCode));
    const ask = waiting.length - ready.length - drafts;
    if (!(await confirm({ title: `Check ${ready.length} receipt${ready.length === 1 ? "" : "s"}?`, body: [ask ? `${ask} more need an account chosen first; check those one by one.` : "Each is booked on the account it names.", drafts ? `${drafts} with a split draft ${drafts === 1 ? "is" : "are"} left out.` : ""].filter(Boolean).join(" "), confirmLabel: "Check" }))) return;
    if (ready.length) await run(`${pettyPath}/receipts/check`, { items: ready.map((r) => ({ id: r.id })) });
  };
  /** Finance changes a line's account after it was first saved (finance, 9 Dec 2026): before the check, or after it,
      when the receipt's journal is reversed and booked again on the new account, on the day it was booked. */
  const changeAccount = async (r: Receipt) => {
    const saved = r.lines.filter((l) => l.id);
    const codes = await askAccounts(saved, (l) => ({
      title: `Account for ${l.description ?? r.vendorName ?? r.receiptNo}`,
      body: `${lineAmount(l)} — now ${l.accountCode ? `${l.accountCode} ${accountName(l.accountCode)}` : "no account"}`,
    }));
    if (!codes) return;
    const lines = saved.map((l, i) => ({ id: l.id, accountCode: codes[i] }));
    if (!lines.length || lines.every((x) => r.lines.find((l) => l.id === x.id)?.accountCode === x.accountCode)) return;
    if (r.status === "CHECKED" && !(await confirm({ title: `Book ${r.receiptNo} again?`, body: "Its journal is reversed and booked again on the new account, on the same date.", confirmLabel: "Change account" }))) return;
    await run(`${pettyPath}/receipts/${r.id}/accounts`, { lines });
  };
  const reject = async (r: Receipt) => {
    const reason = await prompt({ title: `Reject ${r.receiptNo}?`, body: `${r.submitterName} owes the float RM ${fmtSenPlain(r.amountSen)} until a proper receipt or the money comes back.`,
      placeholder: "Why", multiline: true, confirmLabel: "Reject", validate: (v) => (v.trim() ? null : "Say why, so the person knows.") });
    if (reason != null) await run(`${pettyPath}/receipts/${r.id}/reject`, { reason });
  };
  const repaid = async (r: Receipt) => {
    if (await confirm({ title: `${r.submitterName} gave RM ${fmtSenPlain(r.amountSen)} back?`, body: "The money goes back into the float.", confirmLabel: "Record" })) await run(`${pettyPath}/receipts/${r.id}/repaid`, {});
  };
  const writeOff = async (r: Receipt) => {
    const account = await choose({ title: `Write off ${r.receiptNo}, RM ${fmtSenPlain(r.amountSen)}, to`, options: (opts.data?.writeOffAccounts ?? []).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` })) });
    if (account) await run(`${pettyPath}/receipts/${r.id}/write-off`, { accountCode: account });
  };
  const topUp = async () => {
    if (!f) return;
    const bank = await chooseBank(opts.data?.banks ?? [], `Top up from which bank?`);
    if (!bank) return;
    const made = await run(`${pettyPath}/floats/${id}/top-up`, { bankAccountCode: bank });
    if (made?.pvId) navigate(`/scm/payment-vouchers/${String(made.pvId)}`);
  };
  const returned = async () => {
    const v = await prompt({ title: "Cash given back to finance", body: "Record it in the books as money received as well.", placeholder: "RM", confirmLabel: "Record", validate: (x) => (ringgitToSen(x) == null ? "Enter an amount in RM." : null) });
    if (v != null) await run(`${pettyPath}/floats/${id}/returned`, { amountSen: ringgitToSen(v), date: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10) });
  };
  const changeFloat = async () => {
    if (!f) return;
    const how = await choose({ title: "Change the float", options: [{ value: "amount", label: "The amount" }, { value: "keeper", label: "Who keeps it" }, { value: "account", label: "The account" }, { value: "opening", label: "Cash at the start" }, { value: "po", label: f.canIssuePo ? "Purchase orders: on" : "Purchase orders: off" }, { value: "close", label: "Close this float" }] });
    if (how === "amount") {
      const v = await prompt({ title: "The new float", defaultValue: fmtSenPlain(f.floatSen).replace(/,/g, ""), validate: (x) => (ringgitToSen(x) == null ? "Enter an amount in RM." : null) });
      if (v != null) await run(`${pettyPath}/floats/${id}`, { floatSen: ringgitToSen(v) }, "PATCH");
    } else if (how === "keeper") {
      const keeper = await choose({ title: "Who keeps the cash now?", body: "Count the cash with both of them at the handover.", options: (opts.data?.staff ?? []).map((s) => ({ value: s.id, label: s.name })) });
      if (keeper) await run(`${pettyPath}/floats/${id}`, { keeperUserId: keeper }, "PATCH");
    } else if (how === "account") {
      const account = await choose({
        title: "Which account is this float booked to?", body: "Only until something is booked to it: after that, move the balance with a journal entry and start a new float.",
        options: (opts.data?.floatAccounts ?? []).filter((a) => !a.floatId || a.floatId === id).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` })),
      });
      if (account) await run(`${pettyPath}/floats/${id}`, { accountCode: account }, "PATCH");
    } else if (how === "opening") {
      const v = await prompt({ title: "Cash the keeper held at the start", body: "Only before any receipt, top-up or cash returned on this float.", defaultValue: fmtSenPlain(f.openingSen ?? 0).replace(/,/g, ""),
        validate: (x) => (ringgitToSen0(x) == null ? "Enter an amount in RM, or 0." : null) });
      if (v != null) await run(`${pettyPath}/floats/${id}`, { openingSen: ringgitToSen0(v) }, "PATCH");
    } else if (how === "po") {
      /* Finance only (finance, 11 Dec 2026): when on, each receipt offers "Issue PO". */
      const on = await choose({ title: "Issue purchase orders from this float's receipts?", body: "When on, finance sees Issue PO on each receipt: a new purchase order filled from the receipt, which then names it.",
        options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] });
      if (on) await run(`${pettyPath}/floats/${id}`, { canIssuePo: on === "on" }, "PATCH");
    } else if (how === "close") {
      if (await confirm({ title: "Close this float?", body: "Receipts can no longer be handed in on it. Record the cash given back first.", confirmLabel: "Close", danger: true })) await run(`${pettyPath}/floats/${id}`, { active: false }, "PATCH");
    }
  };

  /* Issue PO (finance, 11 Dec 2026): the receipt rides to the New purchase order page, which fills itself from it and,
     once saved, has the receipt name the PO. */
  const issuePo = (r: Receipt) => {
    const ok = writeScmHandoff("poFromReceipt", {
      receiptId: r.id, receiptNo: r.receiptNo, keeperName: f?.keeperName ?? "", vendorName: r.vendorName, supplierId: r.supplierId ?? null, floatId: r.floatId, spendDate: r.spendDate,
      lines: r.lines.map((l) => ({ description: l.description ?? "", amountSen: l.amountSen, projectId: l.projectId ?? null })),
    });
    if (!ok) { setNote("This browser could not pass the receipt on. Free some browser storage and try again."); return; }
    navigate(`/scm/purchase-orders/new?fromReceipt=${r.id}`);
  };

  const columns = useMemo<Column<Receipt>[]>(() => [
    { key: "date", label: "Date", render: (r) => fmtDate(r.spendDate), getValue: (r) => r.spendDate },
    { key: "no", label: "Receipt", render: (r) => r.receiptNo, getValue: (r) => r.receiptNo },
    { key: "by", label: "Handed in by", render: (r) => r.submitterName, getValue: (r) => r.submitterName },
    {
      key: "what", label: "For", getValue: (r) => r.vendorName ?? "",
      render: (r) => (
        <span>
          {[r.vendorName, eachOnce(r.lines.map((l) => l.description))].filter(Boolean).join(" — ") || "—"}
          <span className="block text-xs text-ink-muted">
            {r.lines.map((l) => [deptLabel(l), l.maintenanceIssueId ? "maintenance job" : null, l.projectId != null ? projectName(l.projectId) : null].filter(Boolean).join(" · ")).join("; ")}
          </span>
          {r.note?.trim() && (
            <span className="block text-xs text-ink-muted whitespace-pre-line" data-testid="receipt-note">Note: {r.note.trim()}</span>
          )}
        </span>
      ),
    },
    { key: "account", label: "Account", render: (r) => (
      <span>
        {eachOnce(r.lines.map((l) => accountName(l.accountCode)))}
        {edit && r.status === "HANDED_IN" && r.lines.some((l) => l.accountCode) && (
          <button type="button" className="block text-xs underline text-ink-muted" disabled={act.isPending} onClick={() => void changeAccount(r)}>Change</button>
        )}
      </span>
    ), getValue: (r) => r.lines[0]?.accountCode ?? "" },
    { key: "amount", label: "Amount", align: "right", render: (r) => <Money sen={r.amountSen} strong />, getValue: (r) => r.amountSen },
    { key: "files", label: "Receipt", render: (r) => <FileButtons files={r.files} open={(fid, mime) => financeReceiptFileUrl(r.id, fid, mime)} />, getValue: (r) => r.files.length },
    {
      key: "status", label: "Status", getValue: (r) => r.status,
      render: (r) => (
        <span>
          {RECEIPT_STATUS[r.status]}
          {r.status === "HANDED_IN" && r.splitDraft && <span className="block text-xs text-warning-text">Draft saved {fmtDate(r.splitDraft.savedAt)}</span>}
          {r.rejectReason && <span className="block text-xs text-ink-muted">{r.rejectReason}</span>}
          {r.overLimit && <span className="block text-xs text-err">Project over its limit</span>}
          {r.poNumber && <span className="block text-xs text-ink-muted">PO {r.poNumber}</span>}
          {r.productionNumber && <span className="block text-xs text-ink-muted">{r.productionNumber}</span>}
          {formalInvoiceLine(r.formalInvoice) && <span className="block text-xs text-err">{formalInvoiceLine(r.formalInvoice)}</span>}
          {r.formalInvoice && r.formalInvoice.state !== "CHECKED" && r.formalInvoice.note && <span className="block text-xs text-ink-muted">Asked for: {r.formalInvoice.note}</span>}
        </span>
      ),
    },
    {
      key: "act", label: "", getValue: () => "",
      render: (r) => (
        <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
          {edit && r.status === "HANDED_IN" && !r.splitDraft && <Button className="h-8" disabled={act.isPending} onClick={() => void check(r)}>Check</Button>}
          {edit && r.status === "HANDED_IN" && <Button className="h-8" variant="secondary" disabled={act.isPending || !opts.data} title="Several receipts in one claim: a line for each" onClick={() => setSplitting(r)}>{r.splitDraft ? "Continue split" : "Split"}</Button>}
          {edit && r.status === "HANDED_IN" && !r.splitDraft && r.lines.length === 1 && <Button className="h-8" variant="secondary" disabled={act.isPending} onClick={() => void correct(r)}>Correct amount</Button>}
          {edit && r.status === "HANDED_IN" && <Button className="h-8" variant="secondary" disabled={act.isPending} onClick={() => void reject(r)}>Reject</Button>}
          {edit && r.status === "CHECKED" && <Button className="h-8" variant="secondary" disabled={act.isPending} onClick={() => void changeAccount(r)}>Change account</Button>}
          {edit && r.status === "CHECKED" && !r.topUpPvId && <Button className="h-8" variant="secondary" disabled={act.isPending} onClick={() => void undoCheck(r)}>Undo check</Button>}
          {edit && r.status === "REJECTED" && <Button className="h-8" variant="secondary" disabled={act.isPending} onClick={() => void repaid(r)}>Repaid</Button>}
          {full && r.status === "REJECTED" && <Button className="h-8" variant="ghost" disabled={act.isPending} onClick={() => void writeOff(r)}>Write off</Button>}
          {edit && f?.canIssuePo && r.status !== "REJECTED" && !r.poNumber && <Button className="h-8" variant="secondary" onClick={() => issuePo(r)}>Issue PO</Button>}
          <FormalInvoiceControl compact kind="receipt" id={r.id} no={r.receiptNo} closed={r.status === "REJECTED" || r.status === "REPLACED"} formalInvoice={r.formalInvoice} />
        </span>
      ),
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the actions read the latest options and permissions through closures
  ], [edit, full, act.isPending, opts.data, projects.data, f?.canIssuePo, f?.keeperName]);

  const spent = receipts.filter((r) => r.status !== "REPLACED").reduce((n, r) => n + r.amountSen, 0);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PageHeader eyebrow="Finance · Petty cash" title={f ? `${f.departmentName || "Petty cash"} — kept by ${f.keeperName ?? ""}` : "Petty cash"}
        description={f ? (f.accountCode ? `Booked to ${f.accountCode} ${f.accountName ?? ""}`.trim() : "No account chosen yet: receipts cannot be checked and the float cannot be topped up.") : undefined}
        back="/scm/petty-cash"
        actions={
          <span style={{ display: "inline-flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant="secondary" disabled={!receipts.length} onClick={() => void exportPettyCash(f?.departmentName ?? "float", month, receipts, { project: projectName })}>Export to Excel</Button>
            {edit && <Button variant="secondary" onClick={() => void returned()}>Cash returned</Button>}
            {full && <Button variant="secondary" onClick={() => void changeFloat()}>Change float</Button>}
            {full && <Button disabled={!f || act.isPending || !f.accountCode} title={f && !f.accountCode ? "Choose this float's account first (Change float → The account)." : undefined} onClick={() => void topUp()}>Top up</Button>}
          </span>
        } />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 16 }}>
        <StatCard label="Float" value={f ? <Money sen={f.floatSen} /> : null} pending={!f} failed={q.isError} onRetry={() => void q.refetch()}
          subtitle={f?.openingSen ?  `Started with RM ${fmtSenPlain(f.openingSen)}${f.openingOn ? ` on ${fmtDate(f.openingOn)}` : ""}` : undefined} />
        <StatCard label="Balance (cash the keeper should hold)" value={f ? <Money sen={f.balanceSen} strong /> : null} pending={!f} failed={q.isError}
          tone={f && f.balanceSen < 0 ? "error" : f?.low ? "warning" : "default"}
          subtitle={f ? (f.balanceSen < 0 ? "Below zero: the keeper's own money is in it" : f.low ? "Running low" : `Top-up now: RM ${fmtSenPlain(Math.max(0, f.floatSen - f.balanceSen))}`) : undefined} />
        <StatCard label={`Handed in, ${month}`} value={q.data ? <Money sen={spent} /> : null} pending={!q.data} failed={q.isError} subtitle={`${receipts.length} receipts`} />
        <StatCard label="Waiting for a check" value={q.data ? String(waiting.length) : null} pending={!q.data} failed={q.isError}
          subtitle={f?.lastTopUpOn ? `Last top-up ${f.lastTopUpOn}` : "No top-up yet"} />
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
        <label className={styles.field} style={{ maxWidth: 200 }}>
          <span className={styles.fieldLabel}>Month</span>
          <input type="month" className={styles.fieldInput} value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
        {edit && waiting.length > 0 && <Button className="h-9" variant="secondary" disabled={act.isPending} onClick={() => void checkAll()}>Check all waiting</Button>}
      </div>
      {note && <div role="alert" className="text-err">{note}</div>}
      <DataTable<Receipt> tableId="conts-petty-float" columns={columns} rows={q.data ? receipts : null} loading={q.isLoading}
        error={q.isError ? "The receipts did not load." : null} emptyLabel="No receipts this month." getRowKey={(r) => r.id} />
      {splitting && <SplitClaimDialog key={splitting.id} receipt={splitting} accounts={opts.data?.expenseAccounts ?? []} onCheck={(lines) => checkSplit(splitting, lines)} onSaveDraft={(draft) => saveDraft(splitting, draft)} onClose={() => setSplitting(null)} />}
    </div>
  );
}
