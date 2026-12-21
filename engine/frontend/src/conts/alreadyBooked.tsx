// Conts only (not part of Houzs's code): is this in the books already? New AP invoice and New payment voucher ask before
// they save (chew, 21 Dec 2026: a supplier's sales order was booked first and its formal invoice booked beside it; a
// request whose voucher was copied, then cancelled, was paid a second time). The server compares it with every paper
// already in (backend src/conts/already-booked.ts); the person decides, nothing is refused here. A check that cannot be
// made finds nothing, so it never stops a save. Staff's claims and requests ask the same in Property OS.
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { serviceConfirm } from "../vendor/scm/lib/dialog-service";
import type { PvFilePayload } from "../vendor/scm/lib/payment-voucher-queries";
import { fmtDate, fmtMoneySen } from "../vendor/shared/format";

export type BookedMatch = {
  source: "Payment request" | "Claim" | "Petty cash" | "AP invoice" | "Purchase invoice" | "Payment voucher" | "AutoCount purchase invoice";
  id: string | null; docNo: string; date: string | null; amountSen: number | null; party: string | null; status: string | null;
  /** The bill's own number on that paper, when it has one. */
  billNo: string | null;
  /** What it and this one have in common: invoice no., photo or file, company, project or unit, amount, part of the amount, date, items. */
  same: string[];
  /** What to do with it instead of entering it again. */
  todo: string | null;
  /** On a voucher paying requests or claims: the one it is like. */
  paper?: string;
};

type Ask = {
  /** The bill, or the voucher typed by hand. */
  amountSen: number; supplierId?: string; name?: string; date?: string; invoiceNumber?: string; items?: string;
  projects?: number[]; units?: string[]; lineSens?: number[]; quotation?: boolean; voucher?: boolean;
  /** The request this very bill is made from. */
  excludeRequestId?: string;
  /** The scanned bill that will be attached: the very same file on another paper is the same bill. */
  files?: readonly PvFilePayload[];
};
type Paying = { requestIds: string[]; receiptIds: string[] };

/** Each file's size and SHA-256, which is how the server compares it: the file itself is not sent for this. One that
 *  cannot be made is left out. */
async function marksOf(files: readonly PvFilePayload[]): Promise<Array<{ size: number; sha256: string }>> {
  const out: Array<{ size: number; sha256: string }> = [];
  for (const f of files) {
    try {
      const bytes = Uint8Array.from(atob(f.dataBase64), (c) => c.charCodeAt(0));
      const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      out.push({ size: bytes.byteLength, sha256: Array.from(sha, (n) => n.toString(16).padStart(2, "0")).join("") });
    } catch { /* nothing to compare */ }
  }
  return out;
}

async function bookedBefore(ask: Ask | Paying): Promise<BookedMatch[]> {
  try {
    const body = "files" in ask ? { ...ask, files: await marksOf(ask.files ?? []) } : ask;
    return (await authedFetch<{ matches?: BookedMatch[] }>("/ap-invoices/already-booked", { method: "POST", body: JSON.stringify(body) })).matches ?? [];
  } catch { return []; }
}

/** What the lines are for, their projects and units, each once; and what each comes to, when there are several. */
export const placesOf = (lines: ReadonlyArray<{ projectId?: number | null; unitId?: string | null; amountSen: number }>): { projects: number[]; units: string[]; lineSens: number[] } => ({
  projects: [...new Set(lines.map((l) => l.projectId).filter((p): p is number => p != null))],
  units: [...new Set(lines.map((l) => l.unitId).filter((u): u is string => !!u))],
  lineSens: lines.length > 1 ? lines.map((l) => l.amountSen) : [],
});
/** Their descriptions, as the items compared. */
export const itemsOf = (lines: ReadonlyArray<{ description?: string }>): string | undefined =>
  lines.map((l) => l.description?.trim()).filter(Boolean).join(" · ").slice(0, 500) || undefined;

const PAGE: Partial<Record<BookedMatch["source"], (id: string) => string>> = {
  "AP invoice": (id) => `/scm/ap-invoices?open=${id}`,
  "Purchase invoice": (id) => `/scm/purchase-invoices/${id}`,
  "Payment voucher": (id) => `/scm/payment-vouchers/${id}`,
  "Payment request": (id) => `/scm/payment-requests/r/${id}`,
  Claim: (id) => `/scm/payment-requests/c/${id}`,
};
const line: React.CSSProperties = { display: "block" };
const soft: React.CSSProperties = { ...line, color: "var(--fg-muted)" };
const box: React.CSSProperties = { ...line, marginTop: 8, padding: "8px 10px", border: "1px solid var(--line)", borderRadius: "var(--radius-md)" };

/* The dialog puts its body in a paragraph: spans only. */
function Match({ m }: { m: BookedMatch }) {
  const to = m.id ? PAGE[m.source]?.(encodeURIComponent(m.id)) : undefined;
  const name = `${m.source} ${m.docNo}`;
  return (
    <span style={box}>
      {m.paper ? <span style={soft}>{m.paper} looks like</span> : null}
      <span style={line}>
        {to ? <a href={to} target="_blank" rel="noopener" style={{ color: "var(--c-orange)", fontWeight: 700 }}>{name}</a> : <b>{name}</b>}
        {[m.date ? fmtDate(m.date) : null, m.amountSen != null ? fmtMoneySen(m.amountSen) : null, m.status].filter(Boolean).map((x) => ` · ${x}`).join("")}
      </span>
      {m.party ? <span style={soft}>{m.party}</span> : null}
      {m.billNo ? <span style={soft}>Its invoice / order no.: {m.billNo}</span> : null}
      <span style={soft}>Same: <b style={{ color: "var(--c-ink)" }}>{m.same.join(", ")}</b></span>
      {m.todo ? <span style={{ ...line, marginTop: 4 }}>{m.todo}</span> : null}
    </span>
  );
}

async function confirmed(matches: BookedMatch[], title: string, lead: string, confirmLabel: string): Promise<boolean> {
  if (matches.length === 0) return true;
  return serviceConfirm({
    title, danger: true, confirmLabel, cancelLabel: "Go back and check",
    body: (
      <span style={{ ...line, maxHeight: "50vh", overflowY: "auto" }} data-testid="already-booked">
        {lead}
        {matches.map((m) => <Match key={`${m.paper ?? ""} ${m.source} ${m.docNo}`} m={m} />)}
      </span>
    ),
  });
}

/** Before a new AP invoice is saved: true to save it. */
export const billIsNew = async (ask: Ask): Promise<boolean> =>
  confirmed(await bookedBefore(ask), "Is this bill in the books already?", "It looks like one already in. The same bill entered twice is a cost counted twice.", "Not the same, save it");

/** Before a new payment voucher is saved: true to save it. `paying`: the requests and claims it pays, when it was made
 *  from them; otherwise it is asked about as typed. */
export const paymentIsNew = async (typed: Ask, paying: ReadonlyArray<{ paymentRequestId: string | null; staffReceiptId: string | null }>): Promise<boolean> => {
  const ids = (of: Array<string | null>) => [...new Set(of.filter((x): x is string => !!x))];
  const requestIds = ids(paying.map((p) => p.paymentRequestId));
  const receiptIds = ids(paying.map((p) => p.staffReceiptId));
  return confirmed(await bookedBefore(requestIds.length + receiptIds.length ? { requestIds, receiptIds } : { ...typed, voucher: true }),
    "Has this been paid already?", "It looks like a paper already in. Check it before paying again.", "Save it anyway");
};
