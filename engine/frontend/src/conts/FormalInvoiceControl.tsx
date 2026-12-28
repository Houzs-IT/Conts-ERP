// Conts only (not part of Houzs's code): a formal invoice owed on a payment request, a claim or a petty cash receipt
// (chew, 18 Dec 2026: "如果任何人submit 上来没有正单（invoice），我finance mark 了后submit 的人要可以看到"). Finance marks it
// here, saying what is wanted; the person sees it on My claims (Invoice owed) and sends it there; finance then accepts it
// (Formal invoice OK) or asks again. A request paid in full through an AP invoice that is still a quotation owes it with
// no mark: replacing the quotation with the formal invoice on the AP invoice page accepts it as well. Engine:
// conts/formal-invoice.ts and formal-invoice-routes.ts.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../components/Button";
import { usePrompt } from "../vendor/scm/components/PromptDialog";
import { useAuth } from "../auth/AuthContext";
import { pettyPath, requestsPath, useFinanceAction, type FormalInvoice } from "./claimsQueries";
import { userErrorText } from "../lib/error-sentences";

/** A day in Malaysia, as "18 Dec 2026". */
export const fiDay = (v: string | null): string =>
  (v ? new Date(v).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" }) : "");

/** The line a list shows under the status while one is open; none once accepted, or when none was asked for. */
export function formalInvoiceLine(f: FormalInvoice | null | undefined): string | null {
  if (!f) return null;
  if (f.state === "OWED") return f.auto ? "Formal invoice owed (paid on a quotation)" : "Formal invoice owed";
  if (f.state === "RECEIVED") return "Formal invoice sent: check it";
  return null;
}

/** Where it stands, in words: who did the last thing, and when. */
export function formalInvoiceText(f: FormalInvoice, quotationNo?: string | null): string {
  if (f.state === "OWED") {
    if (f.auto) return `Owed: ${quotationNo ?? "its AP invoice"} is still a quotation, paid in full.`;
    return `Owed since ${fiDay(f.at)}${f.by ? `, asked by ${f.by}` : ""}.`;
  }
  if (f.state === "RECEIVED") return `Sent${f.by ? ` by ${f.by}` : ""}${f.at ? ` on ${fiDay(f.at)}` : ""}: in Documents.`;
  return `In${f.by ? `, accepted by ${f.by}` : ""}${f.at ? ` on ${fiDay(f.at)}` : ""}.`;
}

type Props = {
  kind: "request" | "receipt"; id: string; no: string;
  /** Nothing is owed on a withdrawn or rejected request, nor a rejected or replaced receipt. */
  closed: boolean;
  formalInvoice: FormalInvoice | null | undefined;
  /** A request's AP invoice while it is still a quotation: the formal invoice replaces it there. */
  quotation?: { id: string; invoiceNumber: string } | null;
  /** In a list row: the buttons alone, beside the row's others; the list says where it stands. */
  compact?: boolean;
};

/** The formal invoice of one request or receipt: where it stands, and finance's buttons (Ledger edit). */
export function FormalInvoiceControl({ kind, id, no, closed, formalInvoice: f, quotation, compact = false }: Props) {
  const { can } = useAuth();
  const edit = can("scm.payment_voucher.write") && !closed;
  const act = useFinanceAction();
  const prompt = usePrompt();
  const [note, setNote] = useState<string | null>(null);
  const path = kind === "request" ? `${requestsPath}/${id}/formal-invoice` : `${pettyPath}/receipts/${id}/formal-invoice`;
  const run = async (body: { action: "owed" | "checked" | "clear"; note?: string }) => {
    setNote(null);
    try { await act.mutateAsync({ path, body }); } catch (e) { setNote(userErrorText(e, "Not saved.")); }
  };
  const ask = async (again: boolean) => {
    const v = await prompt({
      title: again ? `Ask for ${no}'s formal invoice again?` : `No formal invoice on ${no}?`,
      body: "The person sees it on My claims, under Invoice owed, and sends the formal invoice there.",
      placeholder: again ? "What is wrong with the one sent" : "What is wanted (optional)", multiline: true,
      confirmLabel: again ? "Ask again" : "Mark as owed",
      validate: (x) => (again && !x.trim() ? "Say what is wanted, so the person knows." : null),
    });
    if (v != null) await run({ action: "owed", note: v });
  };
  const btn = "h-8";
  const open = f && f.state !== "CHECKED";
  const buttons = edit && (
    <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
      {!f && <Button className={btn} variant={compact ? "ghost" : "secondary"} disabled={act.isPending} onClick={() => void ask(false)}>No formal invoice</Button>}
      {open && <Button className={btn} disabled={act.isPending} onClick={() => void run({ action: "checked" })}>Formal invoice OK</Button>}
      {f?.state === "RECEIVED" && <Button className={btn} variant="secondary" disabled={act.isPending} onClick={() => void ask(true)}>Ask again</Button>}
      {f?.state === "OWED" && !f.auto && <Button className={btn} variant="ghost" disabled={act.isPending} onClick={() => void run({ action: "clear" })}>Take back</Button>}
      {f?.state === "CHECKED" && !compact && <Button className={btn} variant="ghost" disabled={act.isPending} onClick={() => void ask(true)}>Ask again</Button>}
    </span>
  );
  if (compact) return edit ? <>{buttons}{note && <span className="text-xs text-err">{note}</span>}</> : null;
  if (!f && !edit) return <span className="text-ink-muted">Not asked for</span>;
  return (
    <span style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }} data-testid="formal-invoice">
      {f && <span className={f.state === "CHECKED" ? "text-ink-muted" : "text-err"}>{formalInvoiceText(f, quotation?.invoiceNumber)}</span>}
      {f?.note && <span className="text-xs text-ink-muted" style={{ whiteSpace: "pre-line" }}>Asked for: {f.note}</span>}
      {open && quotation && (
        <Link className="text-xs underline" to={`/scm/ap-invoices?open=${encodeURIComponent(quotation.id)}`}>Replace the quotation {quotation.invoiceNumber} with it</Link>
      )}
      {buttons}
      {note && <span className="text-xs text-err">{note}</span>}
    </span>
  );
}
