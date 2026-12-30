import { useState, type ReactElement, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { MoneyInput, PercentInput, inputCls } from "../renovation/shared";
import { cn } from "../../lib/utils";
import { qk, refusalOf, saveSignedPaymentTerms } from "../../lib/renovation/api";
import {
  agreedPaymentRow, formatRm, setAgreedAmount, setAgreedPercent, unplacedSen, type AgreedPaymentRow,
} from "../../vendor/shared/renovation-money";
import { serviceNotify } from "../../vendor/scm/lib/dialog-service";
import { instalmentRows, type BillingView, type SoInstalmentRow } from "./renovationSoInstalments";

const FIELD_CLS = `${inputCls} w-full max-md:h-11 max-md:text-[16px]`;
const BUTTON_CLS = "min-h-11 md:h-7 md:min-h-0";
const rm = (sen: number): string => `RM ${formatRm(sen)}`;

function openStatus(row: SoInstalmentRow | undefined): string {
  if (!row) return "Not paid";
  if ((row.waitingSen ?? 0) > 0) return "Payment waiting";
  if (row.amountSen > 0 && row.paidSen >= row.amountSen) return "Paid";
  return row.paidSen > 0 ? "Partly paid" : "Not paid";
}

function Cell({ title, children, className, titleClassName }: { title: string; children: ReactNode; className?: string; titleClassName?: string }): ReactElement {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <span className={cn("text-[11.5px] font-medium text-ink-muted", titleClassName)}>{title}</span>
      {children}
    </div>
  );
}

const Plain = ({ children, className }: { children: ReactNode; className?: string }): ReactElement => (
  <span className={cn("flex min-h-9 items-center text-[13px]", className)}>{children}</span>
);

function PaymentRow({ row, label, description, status, isDisabled, isAmountBlank, onPercent, onAmount, onDescription }: {
  row: AgreedPaymentRow; label: string; description: string; status: string; isDisabled: boolean; isAmountBlank: boolean;
  onPercent: (pctBp: number) => void; onAmount: (amountSen: number | null) => void; onDescription: (text: string) => void;
}): ReactElement {
  const { isLocked } = row;
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-start gap-2 rounded-lg border border-border-subtle p-2 lg:grid-cols-[118px_88px_142px_minmax(0,1fr)_168px]", isLocked && "bg-surface-2")}>
      <Cell title="Payment" className="order-1 lg:order-none" titleClassName="max-lg:sr-only">
        <Plain className="font-semibold text-ink">{label}</Plain>
      </Cell>
      <Cell title="Percent" className="order-3 lg:order-none">
        {isLocked
          ? <Plain className="justify-end px-2.5 tabular-nums text-ink-secondary">{row.pctBp / 100}%</Plain>
          : <PercentInput commitWhileTyping className={FIELD_CLS} ariaLabel={`Percent, ${label}`} disabled={isDisabled} value={row.pctBp} onChange={onPercent} />}
      </Cell>
      <Cell title="Amount (RM)" className="order-4 lg:order-none">
        {isLocked
          ? <Plain className="justify-end px-2.5 tabular-nums text-ink-secondary">{formatRm(row.amountSen)}</Plain>
          : <MoneyInput commitWhileTyping className={FIELD_CLS} ariaLabel={`Amount in RM, ${label}`} disabled={isDisabled} nullable value={isAmountBlank ? null : row.amountSen} onChange={onAmount} />}
      </Cell>
      <Cell title="Description" className="order-5 col-span-2 lg:order-none lg:col-span-1">
        {isLocked
          ? <Plain className="break-words leading-snug lg:px-2.5 text-ink-secondary">{description}</Plain>
          : <textarea rows={2} className={cn(FIELD_CLS, "h-auto min-h-9 max-md:h-auto max-md:min-h-11 py-2 leading-snug [field-sizing:content]")} aria-label={`Description, ${label}`} disabled={isDisabled} value={description} onChange={(event) => onDescription(event.target.value)} />}
      </Cell>
      <Cell title="Status" className="order-2 max-lg:items-end lg:order-none" titleClassName="max-lg:sr-only">
        <Plain className="font-semibold text-ink-secondary">{status}</Plain>
      </Cell>
    </div>
  );
}

function TotalLine({ leftSen, totalSen }: { leftSen: number; totalSen: number }): ReactElement {
  return (
    <span role="status" aria-live="polite" className={cn("text-[13px] font-semibold tabular-nums", leftSen === 0 ? "text-synced" : "text-err")}>
      {leftSen === 0 ? `Total ${rm(totalSen)}, matches the order` : leftSen > 0 ? `${rm(leftSen)} still to place` : `${rm(-leftSen)} over the order total`}
    </span>
  );
}

export function SignedTermsEditor({ docNo, view, autocountReceivedSen = 0, onClose, onError, onPickTerm }: {
  docNo: string; view: BillingView; autocountReceivedSen?: number;
  onClose: () => void; onError: (message: string) => void; onPickTerm?: () => void;
}): ReactElement {
  const queryClient = useQueryClient();
  const [payments] = useState(() => [...view.instalments].sort((a, b) => a.seq - b.seq));
  const [rows, setRows] = useState(() => payments.map(agreedPaymentRow));
  const [descriptions, setDescriptions] = useState(() => new Map(payments.map((payment) => [payment.seq, payment.description ?? ""])));
  const [blankSeqs, setBlankSeqs] = useState<ReadonlySet<number>>(() => new Set());
  const [isSaving, setIsSaving] = useState(false);
  const totalSen = view.revisedContractSen + (view.creditedSen ?? 0);
  const leftSen = unplacedSen(rows, totalSen);
  const paidRows = instalmentRows(view, autocountReceivedSen);
  const openRows = rows.filter((row) => !row.isLocked);
  const canSave = !isSaving && leftSen === 0 && blankSeqs.size === 0 && openRows.every((row) => row.amountSen >= 0);

  const setBlank = (seq: number, isBlank: boolean): void => setBlankSeqs((current) => {
    const next = new Set(current);
    if (isBlank) next.add(seq);
    else next.delete(seq);
    return next;
  });

  const save = async (): Promise<void> => {
    setIsSaving(true);
    try {
      await saveSignedPaymentTerms(docNo, openRows.map(({ seq, amountSen }) => ({ seq, amountSen, description: (descriptions.get(seq) ?? "").trim() })));
      await Promise.all([["renovation-so-billing", docNo], qk.contract(docNo), ["mfg-sales-order-audit-log", docNo]]
        .map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      onClose();
      void serviceNotify({ title: "Payment terms saved", body: "The order PDF and History now show the new terms." });
    } catch (err) {
      onError(refusalOf(err).message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="mb-3 space-y-2 rounded-lg border border-border-subtle p-3">
      <p className="text-[13px] text-ink-secondary">Order total {rm(totalSen)}. Invoiced payments cannot change.</p>
      {rows.map((row, i) => (
        <PaymentRow key={row.seq} row={row} isDisabled={isSaving} isAmountBlank={blankSeqs.has(row.seq)}
          label={payments[i]?.label || `Instalment ${row.seq}`}
          description={descriptions.get(row.seq) ?? ""}
          status={row.isLocked ? "Invoiced, locked" : openStatus(paidRows.find((paid) => paid.seq === row.seq))}
          onPercent={(pctBp) => { setBlank(row.seq, false); setRows((current) => setAgreedPercent(current, row.seq, pctBp, totalSen)); }}
          onAmount={(amountSen) => { setBlank(row.seq, amountSen === null); setRows((current) => setAgreedAmount(current, row.seq, amountSen ?? 0, totalSen)); }}
          onDescription={(text) => setDescriptions((current) => new Map(current).set(row.seq, text))} />
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {onPickTerm && <Button variant="secondary" className={BUTTON_CLS} disabled={isSaving} onClick={onPickTerm}>Pick another payment term</Button>}
        <TotalLine leftSen={leftSen} totalSen={totalSen} />
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" className={BUTTON_CLS} disabled={isSaving} onClick={onClose}>Cancel</Button>
          <Button className={BUTTON_CLS} disabled={!canSave} onClick={() => { void save(); }}>Save</Button>
        </div>
      </div>
    </div>
  );
}
