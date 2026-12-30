// Conts only (not part of Houzs's code): "Upload payroll" on Journal entries (chew, 22 Dec 2026: "到时我希望是用upload的方式做jv").
// Choose HR's summary of one company or of both, and the manual journal opens filled for the newest month in it
// (payrollJournal.ts). Nothing is written before Save draft, and posting stays a step of its own.
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { NewJournalForm, btnStyle, cardStyle, fieldStyle } from "../pages/scm/JournalEntryCards";
import type { JournalEntryGrouped } from "../pages/scm/accounting-phase1-queries";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fetchLedger, fmtLedger } from "../vendor/scm/lib/ledger-queries";
import { fmtDate } from "../vendor/shared/format";
import { monthName } from "./months";
import { companyName, readPayrollFiles, type PayrollCompany, type PayrollRead } from "./payrollFile";
import { DREAM_CRAFTER_PAY, lastDay, NET_PAY, payrollDraft, payrollMonths } from "./payrollJournal";
import { useSubDepartments } from "./subDepartmentQueries";

export function UploadPayrollButton({ onRead }: { onRead: (read: PayrollRead) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [isReading, setIsReading] = useState(false);
  const choose = async (files: File[]) => {
    if (files.length === 0) return;
    setIsReading(true);
    onRead(await readPayrollFiles(files));
    setIsReading(false);
  };
  return (
    <>
      <button type="button" style={btnStyle()} disabled={isReading} onClick={() => input.current?.click()}>{isReading ? "Reading…" : "Upload payroll"}</button>
      <input ref={input} type="file" multiple accept=".xlsx,.xls" style={{ display: "none" }} aria-label="Payroll files"
        onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void choose(files); }} />
    </>
  );
}

/** The entries that already have a month's pay, drafts with them: The Conts' as net pay owed, Dream Crafter's as its cost. What
    is owed to Dream Crafter would not do: money it sends back is on that account too. */
const usePayRecorded = (month: string) => useQuery({
  queryKey: ["journal-entries", "pay", month],
  enabled: month !== "",
  queryFn: async () => {
    const range = { from: `${month}-01`, to: lastDay(month) };
    const [ledger, drafts] = await Promise.all([
      fetchLedger({ ...range, accounts: [NET_PAY, ...DREAM_CRAFTER_PAY] }),
      authedFetch<{ journalEntries: JournalEntryGrouped[] }>(`/accounting/journal-entries?${new URLSearchParams({ withLines: "1", posted: "false", ...range }).toString()}`),
    ]);
    const entries = new Map<string, { company: PayrollCompany; jeNo: string; date: string; sen: number; word: string }>();
    const add = (code: string, jeNo: string, date: string, debitSen: number, creditSen: number, word: string) => {
      const company = code === NET_PAY ? "theconts" : DREAM_CRAFTER_PAY.includes(code) ? "dreamcrafter" : null;
      const sen = company === "theconts" ? creditSen : debitSen;
      const key = `${company} ${jeNo}`;
      if (company && sen > 0) entries.set(key, { company, jeNo, date, word, sen: (entries.get(key)?.sen ?? 0) + sen });
    };
    for (const b of ledger.blocks) for (const l of b.lines) add(b.code, l.jeNo, l.date, l.debitSen, l.creditSen, "posted");
    for (const e of drafts.journalEntries) for (const l of e.lines) add(l.account_code, e.je_no, e.entry_date, l.debit_sen, l.credit_sen, "draft");
    return [...entries.values()];
  },
});

export function PayrollJournal({ read, onClose, onSaved }: { read: PayrollRead; onClose: () => void; onSaved: (entryId: string) => void }) {
  const months = useMemo(() => payrollMonths(read.payrolls), [read]);
  const [month, setMonth] = useState(months[0] ?? "");
  const teams = useSubDepartments();
  const list = teams.data?.subDepartments;
  const draft = useMemo(() => (month && list ? payrollDraft(read.payrolls, month, list) : null), [read, month, list]);
  const recorded = usePayRecorded(month);
  const again = (recorded.data ?? []).filter((e) => read.payrolls.some((p) => p.company === e.company && p.months.some((m) => m.month === month)));
  const notices = [
    ...read.problems,
    ...again.map((e) => `${e.company === "theconts" ? "Net pay" : `${companyName(e.company)}'s pay`} of ${monthName(month)} is recorded already: ${e.jeNo} on ${fmtDate(e.date)}, RM ${fmtLedger(e.sen)}, ${e.word}. Save this journal only if it is for other pay.`),
    ...(recorded.isError ? [`Whether the pay of ${monthName(month)} is recorded already could not be checked.`] : []),
    ...(teams.isError ? ["The departments did not load. Close this and upload the file again."] : []),
    ...(draft?.notices ?? []),
  ];
  return (
    <div className="space-y-3">
      <div style={cardStyle} className="space-y-3">
        <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "center", flexWrap: "wrap" }}>
          <b>Salary journal</b>
          {months.length > 0 && (
            <select value={month} onChange={(e) => setMonth(e.target.value)} style={fieldStyle} aria-label="Payroll month">
              {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
            </select>
          )}
          <button type="button" style={btnStyle()} onClick={onClose}>Close</button>
        </div>
        {draft && <div style={{ fontSize: "var(--fs-13)", lineHeight: 1.5 }}>{draft.figures.map((f) => <div key={f}>{f}</div>)}</div>}
        {notices.length > 0 && (
          <ul role="alert" style={{ paddingLeft: 18, fontSize: "var(--fs-13)", lineHeight: 1.5, color: "var(--c-festive-b)" }}>
            {notices.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
      </div>
      {draft && <NewJournalForm key={month} initial={draft.seed} onDone={onSaved} />}
    </div>
  );
}
