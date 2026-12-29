/* Sales order detail, the renovation payment schedule (owner, 1 Nov 2026: "payment 不是应该会直接有 4 个了吗？这样才会
   对标到 project 那边"). The contract's instalments (GET /renovation/sales-orders/:docNo/billing) with what has been
   received against each, filled the way the project's payments strip fills them (services/renovation/beta.ts
   paymentsOf): money on a bill counts for that instalment, money recorded on the order fills the rest in order.
   Only money finance has confirmed is paid (chew, 21 Nov 2026; SOP 4.2): what is recorded but not confirmed yet fills
   the instalments the same way as "waiting for finance", so the salesperson still sees it.
   Conts only: an order with no instalment schedule shows nothing and Add Payment keeps the balance default.
   Owner, 27 Dec 2026 (walk W1-14): an instalment grown by a variation order says so under its amount, so nobody has to
   work out why a later payment is bigger than the contract first said. */
import { useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { authedFetch } from "../../vendor/scm/lib/authed-fetch";
import { InstalmentEditor } from "../renovation/DocParts";
import { Field, inputCls } from "../renovation/shared";
import { cn } from "../../lib/utils";
import { instalmentsFromTermLines, refusalOf, saveSoInstalments, useTerms, type Instalment } from "../../lib/renovation/api";
import type { AutoBillState } from "../../lib/renovation/autoBill";
import { instalmentVoNote } from "../../vendor/shared/renovation-money";
import { customerTerms, findMatchingTerm } from "../../lib/renovation/paymentTerms";
import { contractNotice, refreshAfterContract } from "../../conts/newContract";
import { serviceNotify } from "../../vendor/scm/lib/dialog-service";

interface BillingInstalment {
  id: string; seq: number; label: string; pctBp: number; amountSen: number; isNext?: boolean;
  description?: string; stageCode?: string | null; trigger?: Instalment["trigger"];
  /** Invoiced by AutoCount before go-live: its share of that invoicing, and what was paid on it there (chew, 23 Nov 2026). */
  billedBeforeGoLive?: boolean; beforeGoLiveSen?: number; paidBeforeGoLiveSen?: number;
  /** The part of this instalment that is approved variation-order money, and the VOs it comes from. */
  voShareSen?: number;
  voNos?: string[];
  bill: {
    kind: "INVOICE" | "CREDIT_NOTE" | "ZERO"; amountSen: number;
    /** Confirmed money taken on the invoice itself; waitingSen: taken on it, not confirmed yet. */
    paidSen: number; waitingSen?: number;
    salesInvoiceId?: string | null; invoiceNumber?: string | null; noteNumber?: string | null;
  } | null;
}
export interface BillingView {
  /** Confirmed money, on the order and its invoices. */
  receivedSen: number;
  /** Confirmed / not yet confirmed money recorded on the order itself. */
  orderPaidSen?: number; orderWaitingSen?: number;
  /** Paid in AutoCount before go-live (inside receivedSen); the order payments before go-live it already holds; and
      the order money left to fill the instalments (orderPaidSen less those). */
  paidBeforeGoLiveSen?: number; orderPaidBeforeGoLiveSen?: number; orderPoolSen?: number;
  /** Money recorded, order and invoices, finance has not confirmed yet. */
  waitingSen?: number;
  revisedContractSen: number; instalments: BillingInstalment[];
  /** Whether the system invoices what is paid, and what it would invoice now (BillHoldTick). */
  autoBill?: AutoBillState;
}

export interface SoInstalmentRow {
  seq: number; label: string; pctBp: number; amountSen: number; paidSen: number; slot?: boolean;
  /** Recorded for this instalment, waiting for finance to confirm it (never in paidSen). */
  waitingSen?: number;
  /** Invoiced by AutoCount before go-live (never billed here); paidBeforeGoLive: paid in full there. */
  beforeGoLive?: boolean; paidBeforeGoLive?: boolean;
  partBeforeGoLiveSen?: number;
  /** "Includes RM 1,200.00 from VO-...": how much of this instalment came from the approved variation orders. */
  voNote?: string;
  id?: string; billable?: boolean; document?: { number: string; invoiceId: string | null };
}

export function useSoInstalments(docNo: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["renovation-so-billing", docNo],
    queryFn: () => authedFetch<BillingView>(`/renovation/sales-orders/${encodeURIComponent(docNo ?? "")}/billing`),
    enabled: enabled && !!docNo,
    staleTime: 60_000,
    /* One failed read left the payment cards and Bill missing until the page was reopened. */
    retry: 2,
  });
}

/** Each instalment's amount and what is paid against it: what its invoice holds (or, on one AutoCount invoiced before
    go-live, what was paid on it there), then the confirmed money on the order in order. Money not confirmed yet fills
    them the same way, as waitingSen. `autocountReceivedSen`: what AutoCount collected on an order with no renovation
    contract (the order's own so_autocount_received, which the billing view does not carry): it fills them in order too,
    as the payments list already counts it in Paid (chew, 8 Dec 2026: TC-SO-2611-052's 1st payment, paid in AutoCount,
    still read "waiting for finance"). */
export function instalmentRows(view: BillingView | undefined, autocountReceivedSen = 0): SoInstalmentRow[] {
  if (!view || view.instalments.length === 0) return [];
  /* What AutoCount collected beyond the instalments its invoicing covers (all of it on a contract AutoCount never
     invoiced: chew, 30 Nov 2026, ASTRUM R-16-22) fills the instalments in order, as money on the order does. */
  /* Every instalment's own share of it is held there, the one AutoCount invoiced only part of too (its partPaidSen
     below): leaving that out counted it twice, once on its instalment and again from the pool on the next (finance,
     9 Dec 2026: TC-SO-2610-012's 3rd payment read "RM 1,575.00 paid" with nothing paid on it). */
  const heldBefore = view.instalments.reduce((s, i) => {
    const paid = Math.max(0, i.paidBeforeGoLiveSen ?? 0);
    if (!i.bill && i.billedBeforeGoLive === true) return s + paid;
    return s + Math.min(paid, Math.max(0, i.beforeGoLiveSen ?? 0));
  }, 0);
  let pool = Math.max(0, view.orderPoolSen ?? view.orderPaidSen ?? 0) + Math.max(0, (view.paidBeforeGoLiveSen ?? 0) - heldBefore)
    + Math.max(0, Math.trunc(autocountReceivedSen) || 0);
  let waitingPool = Math.max(0, view.orderWaitingSen ?? 0);
  return [...view.instalments].sort((a, b) => a.seq - b.seq).map((i) => {
    const beforeGoLive = !i.bill && i.billedBeforeGoLive === true;
    const partBeforeGoLiveSen = beforeGoLive ? 0 : Math.max(0, i.beforeGoLiveSen ?? 0);
    const partPaidSen = Math.min(Math.max(0, i.paidBeforeGoLiveSen ?? 0), partBeforeGoLiveSen);
    const amountSen = (i.bill ? i.bill.amountSen : beforeGoLive ? i.beforeGoLiveSen ?? 0 : i.amountSen) + partBeforeGoLiveSen;
    const paidBefore = beforeGoLive ? Math.min(Math.max(0, i.paidBeforeGoLiveSen ?? 0), amountSen) : 0;
    let paidSen = (i.bill?.kind === "INVOICE" ? i.bill.paidSen : paidBefore) + partPaidSen;
    if (paidSen < amountSen && pool > 0) {
      const take = Math.min(pool, amountSen - paidSen);
      pool -= take;
      paidSen += take;
    }
    let waitingSen = i.bill?.kind === "INVOICE" ? Math.min(i.bill.waitingSen ?? 0, Math.max(0, amountSen - paidSen)) : 0;
    if (paidSen + waitingSen < amountSen && waitingPool > 0) {
      const take = Math.min(waitingPool, amountSen - paidSen - waitingSen);
      waitingPool -= take;
      waitingSen += take;
    }
    const number = i.bill?.invoiceNumber ?? i.bill?.noteNumber ?? null;
    /* An instalment AutoCount billed before go-live shows that invoicing, not an amount of ours, so it explains no VO. */
    const voNote = beforeGoLive ? null : instalmentVoNote(i.voShareSen ?? 0, i.voNos ?? []);
    return {
      seq: i.seq, label: i.label || `Instalment ${i.seq}`, pctBp: i.pctBp, amountSen, paidSen, id: i.id, billable: Boolean(i.isNext && !i.bill),
      ...(waitingSen > 0 ? { waitingSen } : {}),
      ...(voNote ? { voNote } : {}),
      ...(partBeforeGoLiveSen > 0 ? { partBeforeGoLiveSen } : {}),
      ...(beforeGoLive ? { beforeGoLive: true, ...(amountSen > 0 && paidBefore >= amountSen ? { paidBeforeGoLive: true } : {}) } : {}),
      ...(number ? { document: { number, invoiceId: i.bill?.salesInvoiceId ?? null } } : {}),
    };
  });
}

const ORD = ["1st", "2nd", "3rd", "4th"];

/** An order with no instalment schedule: four payments, each filled by one recorded payment, oldest first, more when
    more are recorded. The same strip the project's payments card shows (services/renovation/beta.ts paymentsOf). */
export function paymentSlots(payments: readonly { amount_sen: number; paid_at?: string | null; created_at?: string }[]): SoInstalmentRow[] {
  const paid = payments.filter((p) => (p.amount_sen || 0) > 0)
    .sort((a, b) => String(a.paid_at ?? a.created_at ?? "").localeCompare(String(b.paid_at ?? b.created_at ?? "")));
  return Array.from({ length: Math.max(4, paid.length) }, (_, i) => ({
    seq: i + 1, label: `${ORD[i] ?? `${i + 1}th`} payment`, pctBp: 0, amountSen: paid[i]?.amount_sen ?? 0, paidSen: paid[i]?.amount_sen ?? 0, slot: true,
  }));
}

/** What the next payment should collect once `paidSen` is on the order: the first instalment's unpaid remainder. */
export function nextInstalmentSen(rows: readonly SoInstalmentRow[], paidSen: number): number {
  let left = paidSen;
  for (const r of rows) {
    const covered = Math.min(left, r.amountSen);
    left -= covered;
    if (covered < r.amountSen) return r.amountSen - covered;
  }
  return 0;
}

/** What is left to collect on an instalment: money over on an earlier one has already come off (owner, 4 Nov 2026). */
export const toCollectSen = (r: Pick<SoInstalmentRow, "amountSen" | "paidSen">): number => Math.max(0, r.amountSen - r.paidSen);

export function SoInstalments({ rows, money, onBill, onPrintInvoice }: {
  rows: readonly SoInstalmentRow[]; money: (sen: number) => string; onBill?: (id: string) => void;
  /** Print the instalment's invoice from here (a salesperson may not open the invoice page). */
  onPrintInvoice?: (invoiceId: string) => void;
}): ReactElement | null {
  if (rows.length === 0) return null;
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
      {rows.map((r) => {
        const paid = r.amountSen > 0 && r.paidSen >= r.amountSen;
        const part = !paid && r.paidSen > 0;
        const due = !paid && Boolean(r.billable);
        const partSen = r.partBeforeGoLiveSen ?? 0;
        const toBillHere = partSen > 0 && !r.document;
        return (
          <div key={r.seq} className={`flex min-w-0 flex-col gap-1 rounded-lg border p-3 ${paid ? "border-synced/30 bg-synced-bg/40" : due || part ? "border-warning-text/40" : "border-border-subtle"}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-secondary">{r.label}</span>
              {!r.slot && <span className="text-[11px] text-ink-muted">{(r.pctBp / 100).toFixed(r.pctBp % 100 ? 1 : 0)}%</span>}
            </div>
            <div className="text-[17px] font-bold tabular-nums text-ink">{r.slot && r.amountSen === 0 ? "-" : money(r.amountSen)}</div>
            {r.voNote && <div className="text-[11px] leading-snug text-ink-muted">{r.voNote}</div>}
            <div className={`text-[12px] font-semibold ${paid ? "text-synced" : part || due ? "text-warning-text" : "text-ink-muted"}`}>
              {paid ? (r.slot ? "Received" : r.paidBeforeGoLive ? "Paid before go-live" : "Paid") : toBillHere ? `${money(partSen)} billed before go-live${r.paidSen >= partSen ? " and paid" : ""}, ${money(r.amountSen - partSen)} to bill` : part ? `${money(r.paidSen)} paid, ${money(toCollectSen(r))} to collect` : r.slot ? "Not received" : r.beforeGoLive ? "Billed before go-live, not paid" : "Not paid"}
            </div>
            {(r.waitingSen ?? 0) > 0 && (
              <div className="text-[11.5px] font-medium text-ink-secondary">{money(r.waitingSen ?? 0)} waiting for finance</div>
            )}
            {(r.document || (r.billable && r.id && onBill)) && (
              <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                {r.document ? (r.document.invoiceId
                  ? <Link className="truncate text-[11.5px] font-semibold text-primary" to={`/scm/sales-invoices/${r.document.invoiceId}`}>{r.document.number}</Link>
                  : <span className="truncate text-[11.5px] text-ink-secondary">{r.document.number}</span>) : <span />}
                {r.document?.invoiceId && onPrintInvoice && (
                  <Button variant="secondary" className="h-7" onClick={() => onPrintInvoice(r.document!.invoiceId!)}>Print</Button>
                )}
                {r.billable && r.id && onBill && <Button variant="secondary" className="h-7" onClick={() => onBill(r.id!)}>Bill</Button>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const INSTALMENT_TOTAL_BP = 10000;

export function instalmentsFromBilling(view: BillingView | undefined): Instalment[] {
  return [...(view?.instalments ?? [])].sort((a, b) => a.seq - b.seq).map((row) => ({
    seq: row.seq, label: row.label, pctBp: row.pctBp, description: row.description ?? "", stageCode: row.stageCode ?? null,
    trigger: row.trigger ?? "stage_start",
  }));
}

const CUSTOM_TERM_VALUE = "custom";

export function PaymentTermPicker({ rows, onChange, canCustomise, totalSen, brandId, isDisabled }: {
  rows: Instalment[]; onChange: (rows: Instalment[]) => void; canCustomise: boolean; totalSen: number;
  /** The project's brand: its terms are offered. Null while it is not known: every brand's are. */
  brandId: number | null; isDisabled?: boolean;
}): ReactElement {
  const terms = useTerms();
  const offered = customerTerms(terms.data?.templates ?? [], brandId);
  const matchedTerm = findMatchingTerm(rows, offered);
  const isUnset = rows.length === 0;
  const pickTerm = (value: string): void => {
    const picked = offered.find((template) => template.id === value);
    if (picked) onChange(instalmentsFromTermLines(picked.lines));
    else if (value === CUSTOM_TERM_VALUE && isUnset) onChange([{ seq: 1, label: "", pctBp: INSTALMENT_TOTAL_BP, description: "", stageCode: null, trigger: "stage_start" }]);
  };
  return (
    <div className="space-y-3">
      <Field label="Payment schedule">
        <select className={cn(inputCls, "h-11 md:h-9")} disabled={isDisabled} value={matchedTerm?.id ?? (isUnset ? "" : CUSTOM_TERM_VALUE)} onChange={(event) => pickTerm(event.target.value)}>
          {isUnset && <option value="">Choose...</option>}
          {offered.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
          {(canCustomise || (!isUnset && !matchedTerm)) && <option value={CUSTOM_TERM_VALUE} disabled={!canCustomise}>Custom</option>}
        </select>
      </Field>
      {!isUnset && <InstalmentEditor rows={rows} onChange={onChange} disabled={isDisabled || !canCustomise} terms={[]} totalSen={totalSen} />}
    </div>
  );
}

export function SoInstalmentsEdit({ docNo, view, totalSen, brandId, canCustomise, onClose, onError }: {
  docNo: string; view: BillingView | undefined; totalSen: number; brandId: number | null; canCustomise: boolean; onClose: () => void; onError: (message: string) => void;
}): ReactElement {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Instalment[]>(() => instalmentsFromBilling(view));
  const [isSaving, setIsSaving] = useState(false);
  const sumBp = rows.reduce((sum, row) => sum + row.pctBp, 0);
  const save = async (): Promise<void> => {
    setIsSaving(true);
    try {
      const saved = await saveSoInstalments(docNo, rows);
      await queryClient.invalidateQueries({ queryKey: ["renovation-so-billing", docNo] });
      onClose();
      /* Its terms were what it still needed: the order is now its project's contract, or the page says why not. */
      refreshAfterContract(queryClient, saved.contract);
      const left = contractNotice(docNo, saved.contract);
      if (left) void serviceNotify(left);
      else if (saved.contract?.signed) void serviceNotify({ title: `${docNo} is now a renovation contract`, body: "It has its own customer account and advance account, and its money in is drafted for the bank." });
    } catch (err) {
      onError(refusalOf(err).message);
    } finally {
      setIsSaving(false);
    }
  };
  return (
    <div className="mb-3 space-y-3 rounded-lg border border-border-subtle p-3">
      <PaymentTermPicker rows={rows} onChange={setRows} canCustomise={canCustomise} totalSen={totalSen} brandId={brandId} isDisabled={isSaving} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" className="min-h-11 md:h-7 md:min-h-0" disabled={isSaving} onClick={onClose}>Cancel</Button>
        <Button className="min-h-11 md:h-7 md:min-h-0" disabled={isSaving || sumBp !== INSTALMENT_TOTAL_BP} onClick={() => { void save(); }}>Save</Button>
      </div>
    </div>
  );
}
