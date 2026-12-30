// Conts only (not part of Houzs's code): the Check column of the Formal invoices tab (finance, 28 Dec 2026: "just add a
// check button or column beside the formal invoice, if its correct then finance will click on the check button, then the
// system would auto untick the quotation label or turn into invoice, and replace the quotation with invoice"). What the
// invoice sent says stands beside the button, so finance compares it with the paper before pressing. Engine:
// conts/formal-invoice-check.ts.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../components/Button";
import { usePrompt } from "../vendor/scm/components/PromptDialog";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtDate } from "../vendor/shared/format";
import { pettyPath, requestsPath, useFinanceAction, type FormalInvoice, type FormalRead, type PaymentRequest } from "./claimsQueries";

/** The quotation a sent invoice takes the place of; null when there is none, and Check then only accepts it. */
export const quotationOf = (q: PaymentRequest) => (q.formalInvoice?.state === "RECEIVED" && q.apInvoice?.provisional ? q.apInvoice : null);

export type ReadState = FormalRead | "reading" | "failed";
const AT_ONCE = 2;

/** What each invoice sent says, by request: as kept, else read now, two at a time and once a visit. Only for someone who
 *  may check them (`edit`). */
export function useFormalReads(requests: PaymentRequest[] | undefined, edit: boolean): Partial<Record<string, ReadState>> {
  const [got, setGot] = useState<Partial<Record<string, ReadState>>>({});
  const tried = useRef(new Set<string>());
  const waiting = useRef<PaymentRequest[]>([]);
  const running = useRef(0);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (!edit) return;
    /* Sent again is another paper: named by its time as well. */
    const key = (q: PaymentRequest) => `${q.id}:${q.formalInvoice?.at ?? ""}`;
    const fresh = (requests ?? []).filter((q) => quotationOf(q) && !q.formalRead && !tried.current.has(key(q)));
    if (!fresh.length) return;
    for (const q of fresh) tried.current.add(key(q));
    waiting.current.push(...fresh);
    setGot((g) => ({ ...g, ...Object.fromEntries(fresh.map((q) => [q.id, "reading" as const])) }));
    const here = () => live.current;
    const work = async () => {
      running.current += 1;
      for (let q = waiting.current.shift(); q && here(); q = waiting.current.shift()) {
        const id = q.id;
        let said: ReadState = "failed";
        try { said = (await authedFetch<{ read: FormalRead }>(`${requestsPath}/${id}/formal-invoice/read`, { method: "POST", body: "{}" })).read; } catch { /* said as not read; the next visit tries again */ }
        if (here()) setGot((g) => ({ ...g, [id]: said }));
      }
      running.current -= 1;
    };
    while (running.current < Math.min(AT_ONCE, waiting.current.length + running.current)) void work();
  }, [requests, edit]);
  const out: Partial<Record<string, ReadState>> = {};
  for (const q of requests ?? []) {
    const r = q.formalRead ?? got[q.id];
    if (r && quotationOf(q)) out[q.id] = r;
  }
  return out;
}

/** The invoice's number and date as read, and whether its total is the AP invoice's. */
export function FormalReadCell({ read }: { read: ReadState | undefined }) {
  if (!read) return <span className="text-ink-muted">—</span>;
  if (read === "reading") return <span className="text-ink-muted">Reading…</span>;
  if (read === "failed") return <span className="text-err">Could not be read</span>;
  return (
    <span>
      {(read.number || read.date) && <span>{[read.number, read.date ? fmtDate(read.date) : null].filter(Boolean).join(" · ")}</span>}
      <span className={`block text-xs ${read.problem ? "text-err" : "text-ink-muted"}`}>{read.problem ?? "Total matches"}</span>
    </span>
  );
}

type Props = {
  kind: "request" | "receipt"; id: string; no: string; formalInvoice: FormalInvoice | null;
  quotation: { id: string; invoiceNumber: string } | null; read: ReadState | undefined;
};

/** Check, or Open and fix when a person has to look; and Ask again when it is the wrong paper. */
export function FormalCheckButtons({ kind, id, no, formalInvoice, quotation, read }: Props) {
  const act = useFinanceAction();
  const prompt = usePrompt();
  const navigate = useNavigate();
  const [note, setNote] = useState<string | null>(null);
  if (formalInvoice?.state !== "RECEIVED") return null;
  const path = kind === "request" ? `${requestsPath}/${id}/formal-invoice` : `${pettyPath}/receipts/${id}/formal-invoice`;
  const run = async (to: string, body: unknown) => {
    setNote(null);
    try { await act.mutateAsync({ path: to, body }); } catch (e) { setNote(e instanceof Error ? e.message : "Not saved."); }
  };
  const ready = read && typeof read === "object" && !read.problem ? read : null;
  const check = () => (quotation
    ? ready && run(`${path}/replace`, { invoiceNumber: ready.number, invoiceDate: ready.date })
    : run(path, { action: "checked" }));
  const again = async () => {
    const v = await prompt({
      title: `Ask for ${no}'s formal invoice again?`, body: "The person sees it on My claims, under Invoice owed, and sends the formal invoice there.",
      placeholder: "What is wrong with the one sent", multiline: true, confirmLabel: "Ask again",
      validate: (x) => (!x.trim() ? "Say what is wanted, so the person knows." : null),
    });
    if (v != null) await run(path, { action: "owed", note: v });
  };
  const fix = quotation && !ready && !!read && read !== "reading";
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
      <span style={{ display: "inline-flex", gap: 6 }}>
        {fix
          ? <Button className="h-8" variant="secondary" onClick={() => navigate(`/scm/ap-invoices?open=${encodeURIComponent(quotation.id)}&edit=1`)}>Open and fix</Button>
          : <Button className="h-8" disabled={act.isPending || (!!quotation && !ready)} onClick={() => void check()}
              title={quotation ? `${quotation.invoiceNumber} becomes the formal invoice` : undefined}>{act.isPending ? "Saving…" : "Check"}</Button>}
        <Button className="h-8" variant="ghost" disabled={act.isPending} onClick={() => void again()}>Ask again</Button>
      </span>
      {note && <span className="text-xs text-err" style={{ whiteSpace: "normal", maxWidth: 280 }}>{note}</span>}
    </span>
  );
}
