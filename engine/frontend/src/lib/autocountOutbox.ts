import { useCallback, useState } from "react";

import { api } from "../api/client";
import { useQuery } from "../hooks/useQuery";
import { fmtDateTime } from "../vendor/shared/format";
import {
  archiveAcOutboxDoc,
  restoreAcOutboxDoc,
  acShelfDone,
  acShelfNote,
  acShelfFailedNote,
  AC_ARCHIVE_FAILED_LINE,
  AC_RESTORE_FAILED_LINE,
  type AcArchiveResult,
} from "./autocountArchive";

export const AC_FILTER_STATES = [
  "all",
  "pending",
  "attention",
  "sent",
  "archived",
] as const;
export type AcFilterState = (typeof AC_FILTER_STATES)[number];

export const AC_DEFAULT_STATE: AcFilterState = "attention";

export const AC_DOC_TYPES = ["SO", "DO", "IV", "PO", "GR", "PI"] as const;
export type AcDocType = (typeof AC_DOC_TYPES)[number];

export const AC_DOC_TYPE_LABEL: Record<AcDocType, string> = {
  SO: "Sales order",
  DO: "Delivery order",
  IV: "Invoice",
  PO: "Purchase order",
  GR: "Goods received",
  PI: "Supplier invoice",
};

export const AC_DOC_TYPE_PLURAL: Record<AcDocType, string> = {
  SO: "Sales orders",
  DO: "Delivery orders",
  IV: "Invoices",
  PO: "Purchase orders",
  GR: "Goods received",
  PI: "Supplier invoices",
};

export const acDocTypeLabel = (t: string): string =>
  t in AC_DOC_TYPE_LABEL ? AC_DOC_TYPE_LABEL[t as AcDocType] : t;
export const acDocTypePlural = (t: string): string =>
  t in AC_DOC_TYPE_PLURAL ? AC_DOC_TYPE_PLURAL[t as AcDocType] : t;

export interface AcOutboxFilters {
  state: AcFilterState;
  docNo: string;
}

export const AC_DEFAULT_FILTERS: AcOutboxFilters = { state: AC_DEFAULT_STATE, docNo: "" };

export interface AcOutboxRow {
  id: string;
  op: string;
  doc_type: string;
  doc_no: string;
  doc_id: string | null;
  status: string;
  state: string;
  attempts: number;
  reason: string | null;
  reason_kind: string | null;
  remedy: string | null;
  needs_attention: boolean;
  can_requeue: boolean;
  can_send_now: boolean;
  ac_doc_no: string | null;
  archived_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  sent_at: string | null;
}

export interface AcOutboxResponse {
  writeback: { value: string | null; on: boolean | null; scope: string };
  counts: {
    pending: number;
    sent: number;
    failed: number;
    skipped: number;
    requeued: number;
    attention: number;
    archived: number;
    total: number;
  };
  counts_complete: boolean;
  oldest_pending: {
    doc_type: string;
    doc_no: string;
    op: string;
    attempts: number;
    reason: string | null;
    created_at: string | null;
  } | null;
  rows: AcOutboxRow[];
  truncated: boolean;
  meta: {
    max_attempts: number;
    state_meaning: Record<string, string>;
    skip_kinds: Array<{ kind: string; remedy: string }>;
  };
}

export function buildAcOutboxQs(f: AcOutboxFilters): string {
  const p = new URLSearchParams();
  if (f.state !== "all") p.set("state", f.state);
  if (f.docNo.trim()) p.set("docNo", f.docNo.trim());
  const s = p.toString();
  return s ? `?${s}` : "";
}

/**
 * The queue for the ACTIVE COMPANY. The company is never a parameter here — the
 * client stamps X-Company-Id and the route's own predicate is the boundary
 * (backend scm/lib/companyScope.ts), so a page that passed one would be
 * inventing a second, weaker mechanism.
 *
 * Polled, because this is a status board and the drain runs every 5 minutes.
 * 30s is well inside that and matches the app's default staleTime.
 */
export function useAutoCountOutbox(filters: AcOutboxFilters, enabled = true) {
  const qs = buildAcOutboxQs(filters);
  return useQuery<AcOutboxResponse>(
    "/api/scm/autocount-outbox",
    () => api.get<AcOutboxResponse>(`/api/scm/autocount-outbox${qs}`),
    [qs],
    { staleTime: 30_000, keepPreviousData: true, enabled },
  );
}

export interface AcRequeueResult {
  accepted: boolean;
  code: string;
  message: string;
  row_id: string;
  doc_type: string;
  doc_no: string;
  op: string;
  new_row_id: string | null;
  reason: string | null;
  ancestors_sent?: AcAncestorSent[] | null;
}

export interface AcAncestorSent {
  doc_type: string;
  doc_no: string;
  code: string;
  reason?: string;
}

export function acAncestorLine(a: AcAncestorSent): string {
  const what = a.reason === 'stale'
    ? 'AutoCount had an older version'
    : 'AutoCount did not have it yet';
  const ok = a.code === 'sent' || a.code === 'accepted';
  const how = ok ? 'sent' : `not sent — ${a.code}`;
  return `${a.doc_no} — ${what}, ${how}.`;
}

export async function requeueAcOutboxRow(rowId: string): Promise<AcRequeueResult> {
  return api.post<AcRequeueResult>(
    `/api/scm/autocount-outbox/${encodeURIComponent(rowId)}/requeue`,
  );
}

export async function sendNowAcOutboxRow(rowId: string): Promise<AcRequeueResult> {
  return api.post<AcRequeueResult>(
    `/api/scm/autocount-outbox/${encodeURIComponent(rowId)}/send-now`,
  );
}

export async function relinkAcLines(
  docType: string,
  docNo: string,
): Promise<AcRelinkResult> {
  return api.post<AcRelinkResult>('/api/scm/autocount-outbox/relink-lines', { docType, docNo });
}

export interface AcRelinkResult {
  ok: boolean;
  matched?: number;
  alreadyKeyed?: number;
  bookLines?: number;
  couldNotMatch?: string[];
  message?: string;
  error?: string | null;
}

export const AC_RELINK_LABEL = "Match up lines";
export const AC_RELINK_BUSY_LABEL = "Matching";


export const AC_SEND_AGAIN_LABEL = "Send again";
export const AC_SEND_AGAIN_BUSY_LABEL = "Sending";

export const AC_SEND_NOW_LABEL = "Send now";
export const AC_SEND_NOW_BUSY_LABEL = "Sending";

export const AC_REQUEUE_TODO: Record<string, string> = {
  requeued: "Nothing more to do. It goes out with the next five-minute send.",
  "requeued-as-recorded":
    "Nothing more to do. One thing to know: this kind is sent exactly as it was first written down, so if you changed the document after it was refused, that change is not in what goes out.",
  "already-sent":
    "Nothing, and do not look for a way round it. A second copy in the account book is worse than this row.",
  "already-in-autocount":
    "Nothing. The account book already has this document under its own number.",
  "row-pending":
    "Wait. If it is still here in half an hour, the AutoCount computer is not answering.",
  "already-queued":
    "Nothing here. There is a live attempt for this document already — work that one.",
  "already-requeued":
    "Find the newer send for this document. This one is only the record of what happened.",
  "still-refused":
    "Read the reason below. It is what is blocking the document NOW, which may not be what you just put right.",
  "not-recoverable":
    "Send again cannot help this one. The reason on the row says what to do instead.",
  "switch-off":
    "Sending to AutoCount has to be switched back on first, which is not something this screen can do.",
  "document-gone":
    "Nothing to send. If this document ought to still exist, that is the thing worth looking into.",
  declined:
    "Press it once more. If the same thing happens again, it needs somebody to look at the code.",
  "row-not-found": "Refresh the page — this row is not in this company's list.",
  "read-failed": "Nothing was tried. Give it a moment and press again.",
  "would-requeue": "Nothing was written — this was a rehearsal, not a send.",
  "sent-now": "Nothing more to do — it is in the account book already, not just queued.",
  "send-now-refused":
    "Read what AutoCount said below. This row has now used all its tries, so once you have put that right it is Send again, not Send now.",
  "send-now-retrying":
    "Read what came back below. The document is still queued either way and will keep going out on its own.",
  "send-now-waiting":
    "Nothing to do. This document is made from an earlier one, and it goes across by itself once that one is in AutoCount.",
  "not-waiting":
    "Nothing to push — this row is not queued. If it was refused or held back, Send again is the one to use.",
  "already-in-flight":
    "Nothing, and nothing went wrong. It is being sent right this moment; give it a few seconds and look again.",
  "attempts-spent":
    "This one has used all its tries, so pushing it does nothing. Put right what AutoCount objected to, then use Send again.",
};

export const acRequeueTodo = (code: string): string | null => AC_REQUEUE_TODO[code] ?? null;

export interface AcRequeueNote {
  tone: AcTone;
  text: string;
  todo: string | null;
  quote: string | null;
  quoteTechnical: string | null;
  ancestors: string[];
  clearsReason: boolean;
}

export function useAcRequeue(onAccepted: () => void) {
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, AcRequeueNote>>({});

  const run = useCallback(
    async (rowId: string, call: (id: string) => Promise<AcRequeueResult>) => {
      setSendingId(rowId);
      try {
        const r = await call(rowId);
        const quoted = r.reason === null ? null : acSplitMachineText(r.reason);
        setNotes((prev) => ({
          ...prev,
          [rowId]: {
            tone: r.accepted ? "good" : "wait",
            text: r.message,
            todo: acRequeueTodo(r.code),
            quote: quoted?.said ?? null,
            quoteTechnical: quoted?.detail ?? null,
            ancestors: (r.ancestors_sent ?? []).map(acAncestorLine),
            clearsReason: r.accepted,
          },
        }));
        if (r.accepted) onAccepted();
      } catch (e) {
        setNotes((prev) => ({
          ...prev,
          [rowId]: {
            tone: "bad",
            text: "Nothing was sent — the request never got through.",
            todo: null,
            quote: e instanceof Error ? e.message : String(e),
            quoteTechnical: null,
            ancestors: [],
            clearsReason: false,
          },
        }));
      } finally {
        setSendingId(null);
      }
    },
    [onAccepted],
  );

  const relink = useCallback(async (rowId: string, docType: string, docNo: string) => {
    setSendingId(rowId);
    try {
      const r = await relinkAcLines(docType, docNo);
      const matched = r.matched ?? 0;
      const stuck = r.couldNotMatch ?? [];
      setNotes((prev) => ({
        ...prev,
        [rowId]: {
          tone: matched > 0 && stuck.length === 0 ? "good" : matched > 0 ? "wait" : "bad",
          text: r.message ?? (matched > 0
            ? `${matched} line(s) matched up. Open the document and save it again.`
            : "Nothing could be matched — the document is unchanged."),
          todo: stuck.length ? stuck.join("; ") : null,
          quote: null,
          quoteTechnical: null,
          ancestors: [],
          clearsReason: false,
        },
      }));
      if (matched > 0) onAccepted();
    } catch (e) {
      setNotes((prev) => ({
        ...prev,
        [rowId]: {
          tone: "bad",
          text: "Nothing was matched — the request never got through.",
          todo: null,
          quote: e instanceof Error ? e.message : String(e),
          quoteTechnical: null,
          ancestors: [],
          clearsReason: false,
        },
      }));
    } finally {
      setSendingId(null);
    }
  }, [onAccepted]);

  const sendAgain = useCallback((rowId: string) => run(rowId, requeueAcOutboxRow), [run]);
  const sendNow = useCallback((rowId: string) => run(rowId, sendNowAcOutboxRow), [run]);

  const setDocShelf = useCallback(
    async (
      rowId: string,
      docType: string,
      docNo: string,
      call: (t: string, n: string) => Promise<AcArchiveResult>,
      failedText: string,
    ) => {
      setSendingId(rowId);
      try {
        const r = await call(docType, docNo);
        setNotes((prev) => ({ ...prev, [rowId]: acShelfNote(r) }));
        if (acShelfDone(r)) onAccepted();
      } catch (e) {
        setNotes((prev) => ({ ...prev, [rowId]: acShelfFailedNote(failedText, e) }));
      } finally {
        setSendingId(null);
      }
    },
    [onAccepted],
  );

  const archiveDoc = useCallback(
    (rowId: string, docType: string, docNo: string) =>
      setDocShelf(rowId, docType, docNo, archiveAcOutboxDoc, AC_ARCHIVE_FAILED_LINE),
    [setDocShelf],
  );
  const restoreDoc = useCallback(
    (rowId: string, docType: string, docNo: string) =>
      setDocShelf(rowId, docType, docNo, restoreAcOutboxDoc, AC_RESTORE_FAILED_LINE),
    [setDocShelf],
  );

  return { sendingId, notes, sendAgain, sendNow, relink, archiveDoc, restoreDoc };
}

const STATE_WORDS = {
  pending: "Waiting",
  sent: "In AutoCount",
  failed: "Not accepted",
  skipped: "Held back",
  requeued: "Replaced",
} as const;

export const AC_STATE_LABEL: Record<string, string> = STATE_WORDS;

export const AC_FILTER_STATE_LABEL: Record<AcFilterState, string> = {
  all: "All",
  pending: "Waiting",
  attention: "Not accepted",
  sent: "In AutoCount",
  archived: "Cleared",
};

export const AC_STATE_PLAIN_MEANING: Record<string, string> = {
  pending:
    "On its way. It is sent every five minutes, and it is only a problem if it stays here.",
  sent: "In the AutoCount account book, under the number shown on the row.",
  failed:
    "AutoCount would not take it, or it ran out of tries. The document is in the ERP and not in the account book.",
  skipped:
    "The ERP stopped it on purpose and never offered it to AutoCount. The row says why.",
  requeued:
    "A refusal a newer send has replaced. The document is queued or in AutoCount under that newer send, so there is nothing to do here and nothing to press.",
};

export type AcTone = "good" | "bad" | "wait" | "muted";

export const AC_STATE_TONE: Record<string, AcTone> = {
  pending: "wait",
  sent: "good",
  failed: "bad",
  skipped: "bad",
  requeued: "muted",
};

export const acStateLabel = (state: string): string => AC_STATE_LABEL[state] ?? state;
export const acStateTone = (state: string): AcTone => AC_STATE_TONE[state] ?? "muted";

const OP_LABEL: Record<string, string> = {
  create_so: "New sales order",
  create_po: "New purchase order",
  so_to_do: "Delivery order from a sales order",
  po_to_gr: "Goods received from a purchase order",
  do_to_iv: "Invoice from a delivery order",
  gr_to_pi: "Supplier invoice from goods received",
  cancel: "Cancellation",
  edit: "Change to the document",
};

export const acOpLabel = (op: string): string => OP_LABEL[op] ?? op;

export function acRowKind(docType: string, op: string): string {
  if (op === "edit") return `Change to the ${acDocTypeLabel(docType).toLowerCase()}`;
  if (op === "cancel") return `Cancellation of the ${acDocTypeLabel(docType).toLowerCase()}`;
  return OP_LABEL[op] ?? acDocTypeLabel(docType);
}

export interface AcReasonCopy {
  headline: string;
  explain: string;
  toFix: string;
}

export const AC_UNRECOGNISED_COPY: AcReasonCopy = {
  headline: "This one was held back for a reason the ERP has no wording for yet",
  explain:
    "The ERP stopped the document on purpose but has no plain explanation on file for this case. What it wrote down is quoted below, word for word.",
  toFix: "Show the quoted note to whoever looks after the AutoCount link.",
};

export const AC_REASON_COPY: Record<string, AcReasonCopy> = {
  "keyless-line": {
    headline: "The ERP cannot tell which lines AutoCount already has",
    explain:
      "A change only goes across if every line on the document can be matched to the same line in the account book, and at least one line here cannot be.",
    toFix:
      "The lines have to be matched up against AutoCount, and then the document saved again. Send again cannot do it — a change has nothing to re-create.",
  },
  "sofa-collapse": {
    headline: "This sofa build will not fit on one AutoCount line",
    explain:
      "AutoCount holds a sofa as a single line. This build cannot be folded into one without the ERP making up wording nobody chose.",
    toFix:
      "Fix the build in the ERP so it fits one line, save it, then use Send again. Failing that, enter this one in AutoCount by hand.",
  },
  "item-code": {
    headline: "An item on this document is not matched to AutoCount",
    explain:
      "One of the items does not point at exactly one item in AutoCount, and the ERP will not guess which of them was meant.",
    toFix: "Have the item matched to its AutoCount item, then use Send again.",
  },
  "desc2-too-long": {
    headline: "The further description on a line is too long for AutoCount",
    explain:
      "AutoCount keeps only 100 characters of further description on a line, and one line here is over that.",
    toFix:
      "Shorten the special order or the colour wording on that line, save it, then use Send again.",
  },
  "missing-location": {
    headline: "A line does not say which warehouse the stock comes from",
    explain:
      "AutoCount will not take a document whose lines carry no warehouse, so the ERP stopped it before sending.",
    toFix:
      "Set the warehouse on that line, then use Send again.",
  },
  "missing-sales-location": {
    headline: "The order does not say which warehouse it sells from",
    explain:
      "The order carries no stock location of its own and has no live line to take one from, and AutoCount will not accept it without one.",
    toFix:
      "Set the sales location on the order, or add a line that carries a warehouse, then use Send again.",
  },
  "missing-agent": {
    headline: "The order names no salesperson AutoCount knows",
    explain:
      "AutoCount will not take a sales order without a salesperson it has on file, so the ERP stopped it before sending.",
    toFix: "Assign a salesperson on the order, then use Send again.",
  },
  "missing-creditor": {
    headline: "The supplier on this order has no AutoCount code",
    explain:
      "AutoCount identifies a supplier by its own code, and the supplier named here does not have one recorded in the ERP.",
    toFix: "Give the supplier its AutoCount code, then use Send again.",
  },
  "dtlkey-subset": {
    headline: "Only part of the earlier document was taken, and AutoCount cannot be told which part",
    explain:
      "Some line on the document this came from is not matched to AutoCount, so the ERP cannot name the lines to carry across. Sending it anyway would move every outstanding line in the account book, including ones that never moved here.",
    toFix:
      "Have the earlier document's lines matched to AutoCount, then raise this document again.",
  },
  "cancelled-before-send": {
    headline: "It was cancelled before it ever went",
    explain:
      "The document was cancelled in the ERP while it was still queued, so the ERP withdrew it. Neither the document nor its cancellation ever reached the account book.",
    toFix: "Nothing. There is no difference between the two systems to put right.",
  },
  "edit-before-counterpart": {
    headline: "It was changed before AutoCount had it",
    explain:
      "The document that creates this one in AutoCount is still waiting to go, and it will carry the earlier document's lines across, not this change.",
    toFix: "Save this document again once the one before it has gone through.",
  },
  "grn-mislinked": {
    headline: "This goods received is filed under its purchase order's number",
    explain:
      "It carries the AutoCount number of the purchase order rather than its own, which is how the changeover recorded them. Sending anything for it would name the wrong document in the account book.",
    toFix:
      "The real receipt numbers are on the purchase order. Picking the right one is a judgement, so this needs a person who knows the delivery.",
  },
  "compose-failed": {
    headline: "The ERP could not read its own document",
    explain:
      "Something went wrong reading this document before anything was sent. AutoCount never saw it and nothing is wrong in the account book.",
    toFix:
      "Use Send again — this often clears by itself. If the same thing happens twice, it needs somebody to look at it.",
  },
  "host-unreachable": {
    headline: "The AutoCount computer did not answer",
    explain:
      "The document never left the ERP — nothing was sent, nothing was refused, and nothing is wrong in the account book. The computer that runs the AutoCount link is not responding.",
    toFix:
      "Someone needs to check that machine: the sync service has to be running on it. Once it is, use Send again — the document is still here and nothing was lost.",
  },
  "masters-not-opened": {
    headline: "A customer, item or salesperson is not set up in AutoCount",
    explain:
      "AutoCount would not open one of the names on this document, so the whole document was left out.",
    toFix:
      "Add the missing customer, item or salesperson in AutoCount, then use Send again.",
  },
  "no-source-document": {
    headline: "There is no earlier document to carry across",
    explain:
      "AutoCount builds a delivery order, a goods received or an invoice only by carrying an earlier document into it, and this one was raised on its own.",
    toFix:
      "Raise it from the document it should follow. This one stays in the ERP only — sending it again will not help.",
  },
  "no-autocount-shape": {
    headline: "Merged from several documents, and recorded before we could send that",
    explain:
      "This document was built from more than one earlier document at once. AutoCount would not take that when this row was written, so nothing was ever composed for it. It can take it now — but only documents raised since then are sent automatically.",
    toFix: "Raise the matching document in AutoCount by hand. Sending it again will not help, because nothing was composed to send.",
  },
  "mixed-source-lines": {
    headline: "Part of this invoice was never delivered on the document it follows",
    explain:
      "Some lines came across from the delivery order and some were added to the invoice on their own. AutoCount can only carry across the lines that came from the delivery order, so the invoice in the account book would be worth less than the one the customer holds.",
    toFix:
      "Raise the delivered lines from the delivery order, and the lines added on their own as a separate invoice. Sending it again will not help.",
  },
  unrecognised: AC_UNRECOGNISED_COPY,
};

export const AC_FAILED_COPY: AcReasonCopy = {
  headline: "AutoCount would not take this document",
  explain:
    "It was offered to the account book and came back refused, or it ran out of tries. AutoCount's own words are quoted below.",
  toFix:
    "Read AutoCount's own words below. If they name something on the document — a customer, an item, a"
    + " salesperson, a warehouse — put that right in AutoCount and save the document here again. If they"
    + " name nothing you can act on, that is the answer and not a gap in it: there is nothing on this"
    + " document for you to change. Pass it to whoever looks after the AutoCount link, with the document"
    + " number, and leave the row alone.",
};

export interface AcAutoCountSaid {
  needle: string;
  seen: string;
  copy: AcReasonCopy;
}

export const AC_AUTOCOUNT_SAID: readonly AcAutoCountSaid[] = [
  {
    needle: "Primary Key Error",
    seen:
      "production, 2026-08-20 (workflow run 32382073444): HC-SO-2608-001, "
      + "HC-SO-2608-002 and HC-PO-2608-001, every one of them sending its own "
      + "document number as DocNo and every one refused with these words.",
    copy: {
      headline: "AutoCount already has a document with this number",
      explain:
        "The ERP files each document in AutoCount under its own number, and AutoCount answered that this number is already taken. It will answer the same way every time until either that number is free or this document is given a different one.",
      toFix:
        "This one cannot be put right from the ERP, and sending it again will not help. Somebody with the AutoCount account book has to look the number up there: if what they find is this same document, it is already filed and only the link back to the ERP is missing; if it belongs to a different document, then this one needs a new number.",
    },
  },
];

export function acAutoCountCopy(reason: string | null | undefined): AcReasonCopy | null {
  const text = reason ?? "";
  if (!text) return null;
  for (const entry of AC_AUTOCOUNT_SAID) {
    if (text.includes(entry.needle)) return entry.copy;
  }
  return null;
}

export function acReasonCopy(
  state: string,
  reasonKind: string | null,
  reason: string | null,
): AcReasonCopy | null {
  if (state === "requeued") return null;
  if (reasonKind) return AC_REASON_COPY[reasonKind] ?? AC_UNRECOGNISED_COPY;
  if (state === "failed" || state === "pending") {
    const said = acAutoCountCopy(reason);
    if (said) return said;
  }
  if (state === "failed") return AC_FAILED_COPY;
  return null;
}

export type AcReplySource = "autocount" | "erp" | "attempt" | "none";

export function acReplySource(state: string, reason: string | null): AcReplySource {
  if (!reason) return "none";
  if (state === "skipped" || state === "requeued") return "erp";
  if (state === "pending") return "attempt";
  return "autocount";
}

export const AC_REPLY_LABEL: Record<AcReplySource, string> = {
  autocount: "AutoCount replied",
  erp: "AutoCount was not asked",
  attempt: "The last send attempt reported",
  none: "AutoCount said nothing",
};

export const AC_NOT_ASKED_NOTE = "The ERP stopped this before it was ever sent.";

export const AC_MACHINE_DETAIL_MARK = " || ";

export interface AcMachineText {
  said: string;
  detail: string | null;
}

export function acSplitMachineText(text: string): AcMachineText {
  const at = text.indexOf(AC_MACHINE_DETAIL_MARK);
  if (at < 0) return { said: text, detail: null };
  return {
    said: text.slice(0, at).trim(),
    detail: text.slice(at + AC_MACHINE_DETAIL_MARK.length).trim(),
  };
}

export const AC_TECHNICAL_LABEL = "Technical detail, for whoever looks after the AutoCount link";

export interface AcSaid {
  label: string;
  notAsked: boolean;
  said: string | null;
  technical: string | null;
  silent: boolean;
}

export function acWhatWasSaid(row: AcOutboxRow, pageHasItsOwnWords: boolean): AcSaid {
  const source = acReplySource(row.state, row.reason);
  const base = { label: AC_REPLY_LABEL[source], notAsked: source === "erp" };
  if (row.reason === null) return { ...base, said: null, technical: null, silent: true };
  if (pageHasItsOwnWords) {
    return { ...base, said: null, technical: row.reason, silent: false };
  }
  const { said, detail } = acSplitMachineText(row.reason);
  return { ...base, said, technical: detail, silent: false };
}

export const AC_REPLACED_LINE = "Replaced by a newer send — nothing to do on this one";

export const AC_REPLACED_NOTE =
  "This is the record of the first refusal, not something to act on — the document is queued or in AutoCount under a newer send.";

export interface AcRowDetail {
  line: string | null;
  copy: AcReasonCopy | null;
  said: AcSaid | null;
  showRequeuedNote: boolean;
  expandable: boolean;
}

export function acRowDetail(row: AcOutboxRow, reasonCleared: boolean): AcRowDetail {
  const copy = reasonCleared ? null : acReasonCopy(row.state, row.reason_kind, row.reason);
  const showSaid = !reasonCleared
    && (copy !== null || (row.reason !== null && row.state !== "sent"));
  const showRequeuedNote = !reasonCleared && row.state === "requeued";
  const expandable = copy !== null || showSaid || showRequeuedNote;
  const specific = copy !== null && copy !== AC_UNRECOGNISED_COPY && copy !== AC_FAILED_COPY;
  const said = showSaid ? acWhatWasSaid(row, specific || showRequeuedNote) : null;
  const line = copy !== null
    ? copy.headline
    : showRequeuedNote
      ? AC_REPLACED_LINE
      : said !== null
        ? said.label
        : null;
  return { line, copy, said, showRequeuedNote, expandable };
}

export const acDocumentKey = (row: AcOutboxRow): string =>
  `${row.doc_type}\u0000${row.doc_no}`;

export interface AcDocGroup {
  key: string;
  docType: string;
  docNo: string;
  current: AcOutboxRow;
  sends: AcOutboxRow[];
  earlier: AcOutboxRow[];
}

const sendTime = (row: AcOutboxRow): number => {
  const t = row.created_at === null ? NaN : new Date(row.created_at).getTime();
  return Number.isFinite(t) ? t : -Infinity;
};

export function acGroupByDocument(rows: AcOutboxRow[]): AcDocGroup[] {
  const byKey = new Map<string, AcOutboxRow[]>();
  const order: string[] = [];
  for (const r of rows) {
    const key = acDocumentKey(r);
    const bucket = byKey.get(key);
    if (bucket) bucket.push(r);
    else {
      byKey.set(key, [r]);
      order.push(key);
    }
  }
  return order.map((key) => {
    const bucket = byKey.get(key)!;
    const sends = [...bucket].sort((a, b) => sendTime(b) - sendTime(a));
    const current = sends[0]!;
    return {
      key,
      docType: current.doc_type,
      docNo: current.doc_no,
      current,
      sends,
      earlier: sends.slice(1),
    };
  });
}

export function acEarlierSendsHeading(n: number): string {
  return n === 1
    ? "1 earlier send for this document"
    : `${n} earlier sends for this document`;
}

export const AC_EARLIER_SENDS_NOTE =
  "Every time this document was offered to AutoCount, oldest last. They are the record of what"
  + " was sent and what came back; the line above is where the document stands now.";

export function useAcSendHistory() {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const isOpen = (g: AcDocGroup): boolean => open[g.key] ?? false;
  const toggle = useCallback((g: AcDocGroup) => {
    setOpen((prev) => ({ ...prev, [g.key]: !(prev[g.key] ?? false) }));
  }, []);
  return { isOpen, toggle };
}

export const acIsReplaced = (group: AcDocGroup): boolean => group.current.state === "requeued";

export interface AcDocSplit {
  live: AcDocGroup[];
  replaced: AcDocGroup[];
}

export function acSplitReplaced(groups: AcDocGroup[]): AcDocSplit {
  return {
    live: groups.filter((g) => !acIsReplaced(g)),
    replaced: groups.filter(acIsReplaced),
  };
}

export function acReplacedHeading(n: number): string {
  return n === 1
    ? "1 replaced document, kept as a record"
    : `${n} replaced documents, kept as a record`;
}

export const AC_REPLACED_GROUP_NOTE =
  "Each of these was refused once and a newer send has replaced it. Their documents are queued or"
  + " in AutoCount under that newer send, so there is nothing here to do — they are kept so the"
  + " refusal that happened can still be found.";

export const AC_ONLY_REPLACED_LINE =
  "Nothing live here. Every document the filters matched has been replaced by a newer send, and is"
  + " folded below.";

export function useAcReplacedGroup() {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => { setOpen((v) => !v); }, []);
  return { open, toggle };
}

export const AC_LOAD_FAILED_LINE =
  "The queue could not be read, so nothing below is the current picture.";

export const acOpensItself = (row: AcOutboxRow): boolean => row.reason_kind === "unrecognised";

export function useAcExpandedRows() {
  const [choice, setChoice] = useState<Record<string, boolean>>({});
  const isOpen = (row: AcOutboxRow): boolean => choice[row.id] ?? acOpensItself(row);
  const toggle = useCallback((row: AcOutboxRow) => {
    setChoice((prev) => ({ ...prev, [row.id]: !(prev[row.id] ?? acOpensItself(row)) }));
  }, []);
  return { isOpen, toggle };
}

export type AcDocTypeCounts = Record<AcDocType | "all", number>;

export function acDocTypeCounts(groups: AcDocGroup[]): AcDocTypeCounts {
  const out: AcDocTypeCounts = { all: groups.length, SO: 0, DO: 0, IV: 0, PO: 0, GR: 0, PI: 0 };
  for (const g of groups) {
    if ((AC_DOC_TYPES as readonly string[]).includes(g.docType)) out[g.docType as AcDocType] += 1;
  }
  return out;
}

export function acStateCount(d: AcOutboxResponse | null, s: AcFilterState): number {
  if (!d) return 0;
  return s === "all" ? d.counts.total : d.counts[s];
}

export function acGroupsOfType(groups: AcDocGroup[], docType: AcDocType | ""): AcDocGroup[] {
  return docType ? groups.filter((g) => g.docType === docType) : groups;
}

export function acListCountLine(shown: number, total: number): string {
  return `${shown} of ${total} document${total === 1 ? "" : "s"}`;
}


export const AC_COUNTS_PARTIAL_LINE =
  "The queue is now too long to count in one pass, so the numbers on the chips are at least this"
  + " many and possibly more.";

export function acRowStatusLine(row: AcOutboxRow, maxAttempts: number): string {
  const times = (n: number) => `${n} time${n === 1 ? "" : "s"}`;
  switch (row.state) {
    case "sent":
      return row.ac_doc_no
        ? `In the account book as ${row.ac_doc_no}`
        : "In the account book";
    case "pending":
      return row.attempts > 0
        ? `Tried ${times(row.attempts)}, will keep trying up to ${maxAttempts}`
        : "Not tried yet, going out with the next send";
    case "failed":
      return `Tried ${times(row.attempts)}, then stopped`;
    case "skipped":
      return "Held back on purpose";
    case "requeued":
      return "Replaced by a newer send";
    default:
      return "";
  }
}

export function acRowStandsAt(row: AcOutboxRow, maxAttempts: number): string {
  const parts = [acRowKind(row.doc_type, row.op), acRowStatusLine(row, maxAttempts)];
  if (row.state === "pending") parts.push(`waiting ${acAge(row.created_at)}`);
  parts.push(
    row.state === "sent" && row.sent_at
      ? `arrived ${fmtDateTime(row.sent_at)}`
      : `queued ${fmtDateTime(row.created_at ?? "")}`,
  );
  return parts.filter((p) => p !== "").join(" · ");
}

export function acListTitle(state: AcFilterState, docType: AcDocType | ""): string {
  const s = state === "all" ? "All documents" : AC_FILTER_STATE_LABEL[state];
  return docType ? `${s} · ${acDocTypePlural(docType)}` : s;
}

export function acEmptyLine(d: AcOutboxResponse, state: AcFilterState): string {
  if (d.counts.total === 0) {
    return "Nothing has ever been queued for AutoCount in this company.";
  }
  if (state === "attention" && d.counts.attention === 0) {
    return "Nothing needs your attention. Every document is either in AutoCount or on its way.";
  }
  return "Nothing here. Try another status or another document type.";
}

export function acAge(iso: string | null, now: number = Date.now()): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const mins = Math.max(0, Math.floor((now - t) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}

export function acHeadline(d: AcOutboxResponse | null): { tone: AcTone; text: string } {
  if (!d) return { tone: "muted", text: "Reading the list…" };
  if (d.writeback.on === null) {
    return {
      tone: "muted",
      text:
        "Whether sending to AutoCount is switched on for this company could not be established,"
        + " so this list cannot say whether a save would queue anything.",
    };
  }
  if (!d.writeback.on) {
    return {
      tone: "muted",
      text:
        "Sending to AutoCount is switched off. Saving a document queues nothing and sends nothing"
        + (d.counts.total > 0 ? "; everything below already happened." : "."),
    };
  }
  if (d.counts.attention > 0) {
    const n = d.counts.attention;
    return {
      tone: "bad",
      text: `${n} document${n === 1 ? " is" : "s are"} not in the account book — ${n === 1 ? "it is" : "they are"} in the ERP and need${n === 1 ? "s" : ""} your attention.`,
    };
  }
  if (!d.counts_complete) {
    return {
      tone: "muted",
      text:
        "The queue was too long to count in one pass, so this line cannot say whether everything"
        + " reached AutoCount. Filter to Not accepted or Held back to check the documents that matter.",
    };
  }
  if (d.counts.total === 0) {
    return {
      tone: "muted",
      text:
        "Sending is switched on and nothing has ever been queued. Save a document and it will appear here.",
    };
  }
  return {
    tone: "good",
    text:
      d.counts.pending > 0
        ? `Everything is in AutoCount. ${d.counts.pending} still on the way, going out with the next five-minute send.`
        : "Everything is in AutoCount. Nothing is waiting and nothing was refused.",
  };
}

export function acWritebackLine(d: AcOutboxResponse): string {
  if (d.writeback.on === null) {
    return "Sending to AutoCount could not be checked for this company — the switch itself reads as "
      + `${JSON.stringify(d.writeback.scope)}.`;
  }
  if (d.writeback.on) {
    return d.writeback.scope === "all"
      ? "Sending to AutoCount is switched on for every company."
      : "Sending to AutoCount is switched on for this company.";
  }
  if (d.writeback.scope !== "off") {
    return "Sending to AutoCount is switched off for this company — it is switched on for "
      + `${d.writeback.scope.includes(",") ? "other companies" : "another company"}, not this one.`;
  }
  return d.writeback.value === null
    ? "Sending to AutoCount is switched off — the switch has never been set."
    : `Sending to AutoCount is switched off. The switch is set to ${JSON.stringify(d.writeback.value)}, which does not read as on.`;
}
