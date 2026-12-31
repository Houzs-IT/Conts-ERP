// Conts only (not part of Houzs's code): /scm/payment-requests — everything staff ask finance to pay, in one list (chew,
// 16 Nov 2026: "也是付款啊，只是付的人是员工罢了"):
//   a payment request  pay a supplier, against a PO or not, or a deposit (SOP 3.2, 3.5; design
//                      docs/superpowers/specs/2026-10-28-payment-requests-petty-cash-design.md §4.6);
//   a staff claim      a person's own spending with no float behind it, paid back by transfer (Claim to me).
// Waiting ones come first, oldest first. Two ways to pay:
//   Make voucher     opens the New voucher form filled in from one or several ticked (any payees, requests and claims
//                    together), where finance chooses each line's account (Apply to all sets every line); each line
//                    remembers what it pays, and a claim handed in is checked by its voucher (chew, 30 Nov 2026);
//                    A petty cash top-up instead asks only for the bank and makes the float's own top-up, on its own, for
//                    what the float needs now (finance, 24 Dec 2026: an ordinary voucher left the float empty);
//   Make AP invoice  (requests only) opens the New AP invoice form filled in, one per request (a deposit's is its
//                    quotation), where finance chooses the supplier and the accounts; paid on the Payment voucher page.
// Finance also rejects with a reason, or closes a request paid short. A claim has no Check of its own: its accounts are
// chosen on the voucher (chew, 30 Nov 2026: 选account的动作本来就应该是在pv 还是ap invoice).
// Formal invoices (chew, 18 Dec 2026): finance marks one with no formal invoice in its detail; the person sends it from
// My claims, and the Formal invoices tab lists every one owed or sent, petty cash receipts too (FormalInvoiceControl).
import { isString, oneOf, useListMemory } from "../hooks/useListMemory";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { PageHeader } from "../components/Layout";
import { Button } from "../components/Button";
import { DataTable, type Column } from "../components/DataTable";
import { TabStrip } from "../components/TabStrip";
import { usePrompt } from "../vendor/scm/components/PromptDialog";
import { useAuth } from "../auth/AuthContext";
import {
  REQUEST_STATUS, RECEIPT_STATUS, type RequestBill, financeReceiptFileUrl, pettyPath, requestFileUrl, requestStatusNote, requestsPath, useFinanceAction, useFinanceReceipt, useFinanceReceipts,
  useFormalInvoices, usePaymentRequest, usePaymentRequests, type PaymentRequest, type Receipt,
} from "./claimsQueries";
import { FormalInvoiceControl, fiDay, formalInvoiceLine } from "./FormalInvoiceControl";
import { FormalCheckButtons, FormalReadCell, quotationOf, useFormalReads } from "./FormalInvoiceCheck";
import { RevisedDocuments, useRevisions } from "./RevisedDocuments";
import { FileButtons, Money, useChooseBank, usePettyOptions } from "./ClaimsParts";
import { recoveryOpen, recoveryUnits } from "./ownerRecovery";
import { useLineDepartmentLabel } from "./SubDepartmentSelect";
import { fmtDate, fmtSenPlain } from "../vendor/shared/format";
import type { ClaimsPrefill } from "../pages/scm/PaymentVoucherNew";
import type { RequestForBill } from "../pages/scm/ApInvoices";
import styles from "../pages/scm/SalesOrderDetail.module.css";
import { userErrorText } from "../lib/error-sentences";

/** One row: a payment request, or a staff claim paid back by finance. */
type Row = { kind: "request"; id: string; q: PaymentRequest } | { kind: "claim"; id: string; c: Receipt };
type Line = PaymentRequest["lines"][number];

const OPEN = (r: PaymentRequest) => r.status === "SUBMITTED" || r.status === "PART_PAID";
/** Make voucher: open, not paid through an AP invoice, no voucher being prepared. */
const canVoucher = (r: PaymentRequest) => OPEN(r) && !r.apInvoice && !r.vouchers.some((v) => v.status === "DRAFT");
/** Make AP invoice: a payment while nothing pays it yet; a deposit while open or once paid (its quotation). Never a
 *  utility request: those are paid by voucher against their accrual (chew, 16 Nov 2026). */
const canBill = (r: PaymentRequest) => !r.topUp && !r.fromBills && !r.apInvoice && (r.type === "DEPOSIT" ? OPEN(r) || r.status === "PAID" : OPEN(r) && r.vouchers.every((v) => v.status === "CANCELLED"));
/** The AP invoices it is paid through: both when it was split into two (finance, 24 Dec 2026). */
export const billsOf = (r: PaymentRequest): RequestBill[] => (r.splitInvoices?.length ? r.splitInvoices : r.apInvoice ? [r.apInvoice] : []);
/** Split, one of the two cancelled: the other may be made again. */
const lacksSecond = (r: PaymentRequest) => r.splitInvoices?.length === 1 && (OPEN(r) || r.status === "PAID");
/** The New AP invoice form for the missing half: what was first asked less what the standing half comes to, over the lines
 *  first asked. */
export const secondBillPrefill = (r: PaymentRequest): RequestForBill => {
  const asked = (r.askedLines ?? []) as { description?: string | null; amountSen: number; department?: string; projectId?: number | null; unitId?: string | null; subDepartmentId?: string | null }[];
  const from = asked.at(0) ?? r.lines.at(0);
  const rest = Math.max(0, (r.askedAmountSen ?? r.amountSen) - r.amountSen);
  return {
    ...billsPrefill([r])[0]!,
    second: { invoiceNumber: r.splitInvoices![0]!.invoiceNumber, totalSen: r.amountSen, askedSen: r.askedAmountSen ?? r.amountSen },
    lines: [{ description: null, amountSen: rest, department: from?.department ?? "", projectId: from?.projectId ?? null, unitId: from?.unitId ?? null, subDepartmentId: from?.subDepartmentId ?? null }],
  };
};
/** A claim paid back now: handed in or checked, no voucher on it yet (the voucher checks it; chew, 30 Nov 2026). */
const claimPayable = (c: Receipt) => (c.status === "HANDED_IN" || c.status === "CHECKED") && !c.paybackPvId;

/* The claims shown under each "Show" choice, beside the requests of that status. */
const CLAIMS_SHOWN: Record<string, Receipt["status"][]> = {
  SUBMITTED: ["HANDED_IN", "CHECKED"], PROCEEDED: ["CHECKED"], PART_PAID: [], PAID: ["PAID_BACK"], REJECTED: ["REJECTED"], CLOSED: ["WRITTEN_OFF"], WITHDRAWN: [],
};
/** Finance has taken it on (chew, 20 Nov 2026): a voucher (not cancelled) or an AP invoice is on the request, or a
 *  voucher pays the claim back. "Waiting for payment" lists only what nobody has started; these go under "Voucher
 *  made" until paid. The person who asked still sees it waiting on My claims. */
/* A balance request is born on its deposit's bill: that bill is not finance starting on it, an unposted voucher paying
   the bill is (finance, 10 Dec 2026). */
const proceeded = (r: Row) => (r.kind === "request" ? (r.q.parentRequestNo ? (r.q.apInvoice?.draftVouchers?.length ?? 0) > 0 : !!r.q.apInvoice) || r.q.vouchers.some((v) => v.status !== "CANCELLED") : !!r.c.paybackPvId);
/** The engine's status for a "Show" choice: "Voucher made" is part of what is still waiting. */
const serverStatus = (s: string) => (s === "PROCEEDED" ? "SUBMITTED" : s);

type UtilKind = "electricity" | "water" | "internet" | "sewerage";
const UTIL_KINDS: [UtilKind, string][] = [["electricity", "Electricity"], ["water", "Water"], ["internet", "Wifi"], ["sewerage", "Indah Water"]];
/** A utility request's kind, from its lines ("Electricity 2026-11 …", "Indah Water …"); one request is one provider. */
const utilKindOf = (r: PaymentRequest): UtilKind | null => {
  const d = r.lines.map((l) => l.description ?? "").join(" ");
  return /indah water/i.test(d) ? "sewerage" : /^\s*electricity/im.test(d) ? "electricity" : /^\s*water/im.test(d) ? "water" : /^\s*internet/im.test(d) ? "internet" : null;
};
const no = (r: Row) => (r.kind === "request" ? r.q.requestNo : r.c.receiptNo);
/** The PO a request pays, or a claim paid for (chew, 2 Dec 2026): two requests on one PO stand out. Or a claim's production orders. */
const poOf = (r: Row) => (r.kind === "request" ? r.q.poNumber : r.c.poNumber ?? r.c.productionNumber) ?? null;
const askedOn = (r: Row) => (r.kind === "request" ? r.q.createdAt.slice(0, 10) : r.c.spendDate);
/** The asking day in Malaysia, as every screen writes a date (W5-14: the staff side read 25/12/2026, this list 2026-12-25). */
const askedOnText = (r: Row) => fmtDate(r.kind === "request" ? r.q.createdAt : r.c.spendDate);
/** The supplier's revised quotation or invoice on it is still with the reviewer or finance. */
const revisionWaiting = (q: PaymentRequest) => (q.revisions ?? []).some((r) => r.status === "REVIEW" || r.status === "FINANCE");
const by = (r: Row) => (r.kind === "request" ? r.q.requesterName : r.c.submitterName);
const payTo = (c: Receipt) => c.payTo ?? c.submitterName;
/** Beside an account that is not the person's own: whose saved one it is, or that it is nobody's, so finance looks twice. */
export const accountNote = (c: Receipt) =>
  (!c.bank?.differsFromSaved ? "" : c.bankSavedFor ? ` · ${c.bankSavedFor}'s saved account` : " · not a saved account");
const payee = (r: Row) => (r.kind === "request" ? r.q.payeeName : payTo(r.c));
/** What a top-up not on a voucher yet needs now, when that is not what was asked; null for everything else. */
const topUpNow = (r: Row): number | null =>
  (r.kind === "request" && r.q.topUp && canVoucher(r.q) && r.q.topUp.toPaySen !== r.q.amountSen ? r.q.topUp.toPaySen : null);
const amount = (r: Row) => (r.kind === "request" ? topUpNow(r) ?? r.q.amountSen : r.c.amountSen);
const isTopUp = (r: Row) => r.kind === "request" && !!r.q.topUp;
/** The page's tabs: payment requests, staff claims, utility bills (requests made from bills), and the formal invoices
 *  still owed or sent (any status, petty cash receipts too). */
const TABS = ["requests", "claims", "utilities", "formal", "revised"] as const;
type Tab = (typeof TABS)[number];
const fiOf = (r: Row) => (r.kind === "request" ? r.q.formalInvoice : r.c.formalInvoice) ?? null;
/** The formal invoice sent first, so the list's one button opens it. */
const formalFirst = <F extends { officialDoc?: boolean }>(fs: F[]): F[] => [...fs].sort((a, b) => Number(!!b.officialDoc) - Number(!!a.officialDoc));
/** Nothing is owed on these (the engine's DEAD_REQUEST / DEAD_RECEIPT). */
const fiClosed = (r: Row) => (r.kind === "request" ? r.q.status === "WITHDRAWN" || r.q.status === "REJECTED" : r.c.status === "REJECTED" || r.c.status === "REPLACED");
const tabOf = (r: Row): Tab => (r.kind === "claim" ? "claims" : r.q.fromBills ? "utilities" : "requests");
const waiting = (r: Row) => (r.kind === "request" ? OPEN(r.q) : r.c.status === "HANDED_IN" || r.c.status === "CHECKED");

/* A utility request made before its lines carried their accrual account: the account from the line's kind, as the
   engine now sets it (conts/utility-bill-routes.ts UTILITY_ACCRUAL; chew, 16 Nov 2026). */
const UTILITY_ACCRUAL: Array<[RegExp, string]> = [[/^Electricity\b/, "420-0010"], [/^Water\b/, "420-0020"], [/^Internet\b/, "420-0030"], [/^Indah Water\b/, "420-0040"]];
const accountOf = (r: PaymentRequest, l: Line): string | null =>
  l.accountCode ?? (r.fromBills ? UTILITY_ACCRUAL.find(([kind]) => kind.test(l.description ?? ""))?.[1] ?? null : null);

/** The New voucher form's lines, payee and notes from these requests and claims (chew, 16 Nov 2026). */
export const voucherPrefill = (rows: Row[]): ClaimsPrefill => {
  const payees = [...new Set(rows.map(payee))];
  const many = payees.length > 1;
  return {
    payeeName: many ? `Various (${payees.length})` : payees[0]!,
    notes: rows.map((r) => (r.kind === "request"
      ? `${r.q.requestNo} ${r.q.payeeName}${r.q.type === "DEPOSIT" ? " (deposit)" : ""}${r.q.note ? ` — ${r.q.note}` : ""}`
      : `${r.c.receiptNo} ${r.c.submitterName}${r.c.bank ? ` — ${r.c.bank.bankName} ${r.c.bank.accountNo}${r.c.bank.accountName ? ` (${r.c.bank.accountName})` : ""}` : ""}`)).join("\n"),
    sources: rows.map(no),
    lines: rows.flatMap((r): ClaimsPrefill["lines"] => (r.kind === "request"
      ? r.q.lines.map((l) => ({
        description: [many ? r.q.payeeName : null, l.description ?? r.q.requestNo].filter(Boolean).join(" · "), amountSen: l.amountSen,
        department: l.department, unitId: l.unitId, projectId: l.projectId, subDepartmentId: l.subDepartmentId ?? null, accountCode: accountOf(r.q, l), paymentRequestId: r.q.id, sourceNo: r.q.requestNo,
      }))
      : r.c.lines.map((l) => ({
        description: [many ? payTo(r.c) : null, l.description ?? r.c.vendorName ?? `Receipt ${r.c.receiptNo}`].filter(Boolean).join(" · "), amountSen: l.amountSen,
        department: l.department, unitId: l.unitId, projectId: l.projectId, subDepartmentId: l.subDepartmentId ?? null, accountCode: l.accountCode, staffReceiptId: r.c.id, sourceNo: r.c.receiptNo,
      })))),
  };
};
/** The New AP invoice form's requests, one bill each. */
const billsPrefill = (rs: PaymentRequest[]): RequestForBill[] => rs.map((r) => ({
  id: r.id, requestNo: r.requestNo, type: r.type, supplierId: r.supplierId, payeeName: r.payeeName, wantedOn: r.wantedOn, note: r.note,
  lines: r.lines.map((l) => ({ id: l.id, description: l.description, amountSen: l.amountSen, department: l.department, projectId: l.projectId, unitId: l.unitId, subDepartmentId: l.subDepartmentId ?? null })),
  files: r.files,
}));

/** A claim from someone who keeps a petty cash float (finance, 7 Dec 2026: CLM-2611-008 claimed what the float's top-up
 *  TC-HPV-2611-195 had already paid): said in words, with the last top-up, so finance checks before paying it. */
export const floatWarningText = (k: NonNullable<Receipt["keepsFloat"]>): string => {
  const float = `Keeps a petty cash float${k.department ? ` (${k.department})` : ""}.`;
  const t = k.lastTopUp;
  if (!t) return `${float} Check this claim is not spending handed in to the float.`;
  const on = t.date ? ` on ${fmtDate(t.date)}` : "";
  const rm = `RM ${(t.amountSen / 100).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${float} Last topped up ${rm} by ${t.pvNumber}${on}${t.status === "POSTED" ? "" : " (not posted yet)"}. Check this claim is not the same spending.`;
};

const rm = (sen: number) => `${sen < 0 ? "−" : ""}RM ${fmtSenPlain(Math.abs(sen))}`;

/* The row's buttons in fixed places and widths, so every row lines up (chew, 16 Nov 2026). */
const actionGrid: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(3, 128px)", gap: 6, alignItems: "center" };
const slotBtn = "h-8 w-full justify-center";

export function PaymentRequests() {
  const [status, setStatus] = useListMemory("payment-requests", "status", "SUBMITTED", isString);
  /* Utility bills on a tab of their own (chew, 18 Nov 2026): they are paid against their accrual, by due date. */
  /* Staff claims on a tab of their own too (3 Dec 2026), apart from payment requests.
     ?tab=utilities and ?tab=claims (Finance's To do) open on them. */
  const [searchParams] = useSearchParams();
  /* The tab is remembered; a ?tab= link (Finance's To do) opens its tab and becomes the remembered one. */
  const [tab, setTab] = useListMemory<Tab>("payment-requests", "tab", "requests", oneOf(...TABS));
  const linkedTab = TABS.find((t) => t === searchParams.get("tab"));
  useEffect(() => { if (linkedTab) setTab(linkedTab); }, [linkedTab, setTab]);
  /* Within utilities, by kind (chew, 18 Nov 2026): electricity, water, wifi, Indah Water. */
  const [utilKind, setUtilKind] = useState<UtilKind | "">("");
  const q = usePaymentRequests(serverStatus(status));
  const claimsQ = useFinanceReceipts("");
  const fiQ = useFormalInvoices();
  /* Suppliers' revised quotations and invoices (finance, 31 Dec 2026), counted while finance is to check them. */
  const revisedQ = useRevisions();
  const revisedWaiting = (revisedQ.data?.revisions ?? []).filter((r) => r.status === "FINANCE").length;
  /* Each line's sub-department (SOP 1.1), "No unit" on a team's line without one. */
  const deptLabel = useLineDepartmentLabel();
  const lineSummary = (ls: Line[]) => ls.map((l) => [deptLabel(l), l.accountCode, l.description].filter(Boolean).join(" · ")).join("; ");
  /* The units (or jobs, projects) the lines are for, each once: a column of its own (chew, 20 Nov 2026). */
  const unitsOf = (r: Row) => [...new Set((r.kind === "request" ? r.q.lines : r.c.lines).map((l) => l.targetLabel).filter((x): x is string => !!x))].join(", ");
  const act = useFinanceAction();
  const prompt = usePrompt();
  const navigate = useNavigate();
  const { can } = useAuth();
  const full = can("scm.payment_voucher.approve");
  const edit = can("scm.payment_voucher.write");
  const [note, setNote] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [opening, setOpening] = useState(false);

  /* Every request and claim the "Show" choice lists, before the tabs split them. */
  const listed = useMemo<Row[] | null>(() => {
    if (!q.data) return null;
    const shown = status ? CLAIMS_SHOWN[status] ?? [] : null;
    const claims = (claimsQ.data?.receipts ?? []).filter((c) => (shown ? shown.includes(c.status) : c.status !== "REPLACED"));
    const every: Row[] = [...q.data.requests.map((x) => ({ kind: "request" as const, id: x.id, q: x })), ...claims.map((c) => ({ kind: "claim" as const, id: `claim:${c.id}`, c }))];
    return status === "SUBMITTED" ? every.filter((r) => !proceeded(r)) : status === "PROCEEDED" ? every.filter(proceeded) : every;
  }, [q.data, claimsQ.data, status]);
  /* Formal invoices: sent ones first (finance checks them), then those owed, the longest waiting first. */
  const formalRows = useMemo<Row[] | null>(() => {
    if (!fiQ.data) return null;
    const every: Row[] = [...fiQ.data.requests.map((x) => ({ kind: "request" as const, id: x.id, q: x })), ...fiQ.data.receipts.map((c) => ({ kind: "claim" as const, id: `claim:${c.id}`, c }))];
    const sent = (r: Row) => (fiOf(r)?.state === "RECEIVED" ? 0 : 1);
    return every.sort((a, b) => sent(a) - sent(b) || (fiOf(a)?.at ?? askedOn(a)).localeCompare(fiOf(b)?.at ?? askedOn(b)));
  }, [fiQ.data]);
  const rows = useMemo<Row[] | null>(() => {
    if (tab === "formal") return formalRows;
    if (!listed) return null;
    const mine = listed.filter((r) => tabOf(r) === tab && (tab !== "utilities" || !utilKind || (r.kind === "request" && utilKindOf(r.q) === utilKind)));
    /* Utilities: the soonest due first. Otherwise waiting first, oldest first; the rest newest first. */
    if (tab === "utilities") return mine.sort((a, b) => (a.kind === "request" ? a.q.wantedOn ?? "9999" : "9999").localeCompare(b.kind === "request" ? b.q.wantedOn ?? "9999" : "9999"));
    return mine.sort((a, b) => Number(waiting(b)) - Number(waiting(a)) || (waiting(a) ? askedOn(a).localeCompare(askedOn(b)) : askedOn(b).localeCompare(askedOn(a))));
  }, [listed, tab, utilKind, formalRows]);
  /* The banks a top-up is paid from, read only when one is listed. */
  const banks = usePettyOptions(full && (listed ?? []).some((r) => isTopUp(r) && r.kind === "request" && canVoucher(r.q)));
  const chooseBank = useChooseBank();
  /* Each tab counts what it would list. */
  const countOn = (t: Tab, also: (r: Row) => boolean = () => true) => (listed ?? []).filter((r) => tabOf(r) === t && also(r)).length || undefined;
  const tickedRows = (rows ?? []).filter((r) => ticked.has(r.id));
  const topUpWithOthers = tickedRows.length > 1 && tickedRows.some(isTopUp);
  const tickedRequests = tickedRows.flatMap((r) => (r.kind === "request" ? [r.q] : []));

  const run = async (path: string, body: unknown, method: "POST" | "PATCH" = "POST") => {
    setNote(null);
    try { return await act.mutateAsync({ path, body, method }); } catch (e) { setNote(userErrorText(e, "Not saved.")); return null; }
  };
  /* A petty cash top-up: only the bank is chosen; the engine works the amount out again and ties the voucher to the float
     (petty-cash-routes.ts raiseTopUp), as Top up on Petty cash does. */
  const topUpVoucher = async (x: PaymentRequest, t: NonNullable<PaymentRequest["topUp"]>) => {
    setNote(null);
    if (t.toPaySen <= 0) { setNote(`${x.requestNo}: the float is already at its amount, so there is nothing to top up.`); return; }
    const list = banks.data?.banks ?? (await banks.refetch()).data?.banks ?? [];
    if (list.length === 0) { setNote("The banks could not be read. Please try again."); return; }
    const bank = await chooseBank(list, `Top up ${x.payeeName}'s petty cash from which bank?`, [
      [t.departmentName, t.accountCode].filter(Boolean).join(" · "),
      `Float should be: ${rm(t.floatSen)}`, `Balance now: ${rm(t.balanceSen)}`, `To pay ${x.payeeName}: ${rm(t.toPaySen)}`,
      "Choosing a bank makes the draft voucher.",
    ].filter(Boolean).join("\n"));
    if (!bank) return;
    const made = await run(`${requestsPath}/${x.id}/voucher`, { bankAccountCode: bank });
    if (made?.pvId) { setTicked(new Set()); navigate(`/scm/payment-vouchers/${String(made.pvId)}`); }
  };
  /* Paid exactly as the forms say: the accounts (and a payee's supplier) are chosen there (chew, 16 Nov 2026). */
  const openVoucher = async (rs: Row[]) => {
    const one = rs.length === 1 && rs[0]!.kind === "request" ? rs[0]!.q : null;
    if (one?.topUp) { await topUpVoucher(one, one.topUp); return; }
    let rows = rs;
    /* A claim goes to its PO's project until a voucher pays it (chew, 16 Dec 2026): read again, as this list may be from
       before the PO was given one. */
    if (rs.some((r) => r.kind === "claim" && r.c.poNumber)) {
      setNote(null);
      setOpening(true);
      const now = await claimsQ.refetch();
      setOpening(false);
      if (now.isError) { setNote("The claims could not be read again. Please try again."); return; }
      rows = rs.map((r) => (r.kind === "claim" ? { ...r, c: now.data?.receipts.find((c) => c.id === r.c.id) ?? r.c } : r));
    }
    setTicked(new Set());
    navigate("/scm/payment-vouchers/new", { state: { claimsPrefill: voucherPrefill(rows) } });
  };
  /* Make voucher on a request paid through its bill (finance, 10 Dec 2026: so a balance is paid from here, like any
     request): an AP Payment to its supplier, the bill ticked for what the request asks (at most what the bill owes). */
  const payBill = (x: PaymentRequest, bills: RequestBill[]) => {
    const q = new URLSearchParams({ type: "ap", supplier: x.supplierId ?? "", pi: bills.map((b) => b.id).join(",") });
    if (x.status === "SUBMITTED" && !x.splitInvoices?.length) q.set("amount", String(x.amountSen));
    navigate(`/scm/payment-vouchers/new?${q.toString()}`);
  };
  const openBills = (rs: PaymentRequest[]) => { setTicked(new Set()); navigate("/scm/ap-invoices", { state: { fromRequests: billsPrefill(rs) } }); };
  const openSecondBill = (r: PaymentRequest) => { setTicked(new Set()); navigate("/scm/ap-invoices", { state: { fromRequests: [secondBillPrefill(r)] } }); };
  const reject = async (r: PaymentRequest) => {
    const reason = await prompt({ title: `Reject ${r.requestNo}?`, body: `${r.requesterName} asked to pay ${r.payeeName}.`, placeholder: "Why", multiline: true, confirmLabel: "Reject",
      validate: (v) => (v.trim() ? null : "Say why, so the person knows.") });
    if (reason != null) await run(`${requestsPath}/${r.id}/reject`, { reason });
  };
  const close = async (r: PaymentRequest) => {
    const reason = await prompt({ title: `Close ${r.requestNo} as paid?`, body: "What is still owed will not be paid.", placeholder: "Why it is closed short", multiline: true, confirmLabel: "Close",
      validate: (v) => (v.trim() ? null : "Say why.") });
    if (reason != null) await run(`${requestsPath}/${r.id}/close`, { reason });
  };
  const rejectClaim = async (c: Receipt) => {
    const reason = await prompt({ title: `Reject ${c.receiptNo}?`, placeholder: "Why", multiline: true, confirmLabel: "Reject", validate: (v) => (v.trim() ? null : "Say why, so the person knows.") });
    if (reason != null) await run(`${pettyPath}/receipts/${c.id}/reject`, { reason });
  };

  const columns = useMemo<Column<Row>[]>(() => [
    {
      key: "no", label: tab === "claims" ? "Claim" : "Request", getValue: (r) => [no(r), poOf(r)].filter(Boolean).join(" "),
      render: (r) => (
        <span>
          <span style={{ fontWeight: 600 }}>{no(r)}</span>
          {poOf(r) && <span className="block text-xs text-ink-muted">{poOf(r)}</span>}
        </span>
      ),
    },
    { key: "on", label: tab === "claims" ? "Spent on" : "Asked on", render: askedOnText, getValue: askedOn },
    { key: "by", label: "By", render: by, getValue: by },
    {
      key: "payee", label: "Pay", getValue: payee,
      render: (r) => (r.kind === "request" ? (
        <span>
          {r.q.payeeName}
          {r.q.type === "DEPOSIT" && <span className="ml-1 text-xs text-ink-muted">(deposit)</span>}
          {r.q.payeeToCheck && <span className="ml-1 text-xs text-err">to be checked</span>}
        </span>
      ) : (
        <span>
          {payTo(r.c)} <span className="text-xs text-ink-muted">(claim)</span>
          {r.c.bank ? <span className="block text-xs text-ink-muted">{r.c.bank.bankName} {r.c.bank.accountNo}{accountNote(r.c)}</span>
            : <span className="block text-xs text-err">No bank details</span>}
          {r.c.keepsFloat && <span className="block text-xs text-err" style={{ maxWidth: 260, whiteSpace: "normal" }}>{floatWarningText(r.c.keepsFloat)}</span>}
        </span>
      )),
    },
    { key: "unit", label: "Unit", getValue: unitsOf, render: (r) => {
      const back = ((r.kind === "request" ? r.q.recoveries : r.c.recoveries) ?? []).reduce((n, x) => n + x.amountSen, 0);
      return (
        <span>
          {unitsOf(r) || <span className="text-ink-muted">—</span>}
          {back > 0 && <span className="block text-xs text-ink-muted">Owner pays back <Money sen={back} /></span>}
        </span>
      );
    } },
    {
      key: "what", label: "For",
      render: (r) => (r.kind === "request" ? lineSummary(r.q.lines) : [r.c.vendorName, lineSummary(r.c.lines)].filter(Boolean).join(" — ")),
      getValue: (r) => (r.kind === "request" ? lineSummary(r.q.lines) : r.c.vendorName ?? ""),
      /* The search reads what the cell shows: a claim's shop and its lines. */
      searchValue: (r) => (r.kind === "request" ? lineSummary(r.q.lines) : [r.c.vendorName, lineSummary(r.c.lines)].filter(Boolean).join(" — ")),
    },
    { key: "amount", label: "Amount", align: "right", getValue: amount, exportValue: (r) => amount(r) / 100, exportFormat: "money", render: (r) => (
      <span>
        <Money sen={amount(r)} strong />
        {r.kind === "request" && topUpNow(r) != null && <span className="block text-xs text-ink-muted">Asked for <Money sen={r.q.amountSen} /></span>}
      </span>
    ) },
    { key: "wanted", label: tab === "utilities" ? "Due" : "Wanted by", render: (r) => (r.kind === "request" ? fmtDate(r.q.wantedOn) : "—"), getValue: (r) => (r.kind === "request" ? r.q.wantedOn ?? "" : "") },
    {
      key: "files", label: "Documents", getValue: (r) => (r.kind === "request" ? r.q.files.length : r.c.files.length),
      render: (r) => (r.kind === "request"
        ? <FileButtons compact files={r.q.files} open={(f, mime) => requestFileUrl(r.q.id, f, mime)} />
        : <FileButtons compact files={r.c.files} open={(f, mime) => financeReceiptFileUrl(r.c.id, f, mime)} />),
    },
    {
      key: "status", label: "Status", getValue: (r) => (r.kind === "request" ? r.q.status : r.c.status),
      /* The status as shown, and a request's voucher numbers, so a search for a PV finds its request. */
      searchValue: (r) => (r.kind === "request" ? [REQUEST_STATUS[r.q.status], ...r.q.vouchers.map((v) => v.pvNumber)].join(" ") : r.c.status),
      render: (r) => (r.kind === "request" ? (
        <span>
          {REQUEST_STATUS[r.q.status]}
          {requestStatusNote(r.q) && <span className="block text-xs text-ink-muted">{requestStatusNote(r.q)}</span>}
          {r.q.vouchers.filter((v) => v.status !== "CANCELLED").map((v) => (
            <Link key={v.id} className="block text-xs underline" to={`/scm/payment-vouchers/${v.id}`}>{v.pvNumber}</Link>
          ))}
          {billsOf(r.q).map((b) => (
            <Link key={b.id} className="block text-xs underline" to={`/scm/ap-invoices?open=${encodeURIComponent(b.id)}`}>
              {b.invoiceNumber}{b.provisional ? " (quotation)" : ""}{(r.q.splitInvoices?.length ?? 0) > 1 && b.status === "PAID" ? " (paid)" : ""}
            </Link>
          ))}
          {r.q.parentRequestNo && <span className="block text-xs text-ink-muted">Balance of {r.q.parentRequestNo}</span>}
          {r.q.askedAmountSen != null && r.q.askedAmountSen !== r.q.amountSen && (
            <span className="block text-xs text-ink-muted">Asked <Money sen={r.q.askedAmountSen} />; now as the invoice</span>
          )}
          {formalInvoiceLine(fiOf(r)) && <span className="block text-xs text-err">{formalInvoiceLine(fiOf(r))}</span>}
        </span>
      ) : (
        <span>
          {/* The word the person who handed it in sees on My claims: one word per state on both sides (W5-14). */}
          {RECEIPT_STATUS[r.c.status]}
          {r.c.rejectReason && <span className="block text-xs text-ink-muted">{r.c.rejectReason}</span>}
          {r.c.overLimit && <span className="block text-xs text-err">Project over its limit</span>}
          {r.c.paybackPvId && <Link className="block text-xs underline" to={`/scm/payment-vouchers/${r.c.paybackPvId}`}>Voucher</Link>}
          {formalInvoiceLine(fiOf(r)) && <span className="block text-xs text-err">{formalInvoiceLine(fiOf(r))}</span>}
        </span>
      )),
    },
    {
      key: "act", label: "", getValue: () => "",
      render: (r) => {
        if (r.kind === "claim") {
          const c = r.c;
          /* A checked claim nothing pays yet is rejectable too (finance, 7 Dec 2026: CLM-2611-008, paid some other way). */
          const voucher = full && claimPayable(c);
          const rejectable = edit && (c.status === "HANDED_IN" || (c.status === "CHECKED" && !c.floatId && !c.paybackPvId));
          if (!voucher && !rejectable) return null;
          return (
            <span style={actionGrid}>
              {voucher ? <Button className={slotBtn} disabled={act.isPending || opening} onClick={() => void openVoucher([r])}>Make voucher</Button> : <span />}
              <span />
              {rejectable ? <Button className={slotBtn} variant="secondary" disabled={act.isPending} onClick={() => void rejectClaim(c)}>Reject</Button> : <span />}
            </span>
          );
        }
        const x = r.q;
        /* Paid through its AP invoice: an AP Payment against the bill, opened from here (Make voucher); a bill still in
           draft is posted first; a voucher already paying it is named. */
        const second = edit && lacksSecond(x);
        if (x.apInvoice && (OPEN(x) || second)) {
          /* Split into two (finance, 24 Dec 2026): each half waits, is held by a voucher or is paid on its own. */
          const bills = billsOf(x), held = bills.filter((b) => (b.draftVouchers ?? []).length > 0);
          const open = OPEN(x) ? bills.filter((b) => b.status !== "PAID" && !held.includes(b)) : [];
          const heldText = held.length > 0 && (
            <span className="text-xs text-ink-muted">
              {held.map((b) => (
                <span key={b.id} className="block">
                  {b.draftVouchers!.map((v) => <Link key={v.id} className="underline mr-1" to={`/scm/payment-vouchers/${v.id}`}>{v.pvNumber}</Link>)}
                  pays {b.invoiceNumber}
                </span>
              ))}
            </span>
          );
          if (open.length === 0 && !second) return heldText || null;
          /* Not paid on the old total while a revised document waits. */
          if (revisionWaiting(x)) return <span>{heldText}<span className="block text-xs text-ink-muted" style={{ whiteSpace: "normal", maxWidth: 260 }}>A revised document is waiting. Finish it before paying.</span></span>;
          const canPay = full && !!x.supplierId;
          const posted = canPay ? open.filter((b) => b.status === "POSTED" || b.status === "PARTIALLY_PAID") : [];
          const draft = canPay ? open.find((b) => !posted.includes(b)) : undefined;
          const slots = [
            posted.length > 0 && <Button key="pay" className={slotBtn} disabled={act.isPending} onClick={() => payBill(x, posted)}>Make voucher</Button>,
            draft && <Button key="post" className={slotBtn} variant="secondary" title={`${draft.invoiceNumber} is not posted yet: post it, then Make voucher`}
              onClick={() => navigate(`/scm/ap-invoices?open=${encodeURIComponent(draft.id)}`)}>Post the bill</Button>,
            second && <Button key="second" className={slotBtn} variant="secondary" title="One of its two AP invoices was cancelled: make another"
              onClick={() => openSecondBill(x)}>Add 2nd invoice</Button>,
          ].filter(Boolean);
          return (
            <span>
              {heldText}
              {!canPay && open.length > 0 && <span className="block text-xs text-ink-muted">Pay {open.map((b) => b.invoiceNumber).join(" and ")} on Payment vouchers</span>}
              {slots.length > 0 && <span style={actionGrid}>{slots}{slots.length < 3 && <span />}{slots.length < 2 && <span />}</span>}
            </span>
          );
        }
        const voucher = full && canVoucher(x), bill = edit && canBill(x);
        /* A cancelled voucher does not count (the engine's live()): PRQ-2611-025 kept its cancelled draft and could not be rejected. */
        const rejectable = edit && x.status === "SUBMITTED" && x.vouchers.every((v) => v.status === "CANCELLED") && !x.apInvoice;
        const closable = full && x.status === "PART_PAID";
        if (!voucher && !bill && !rejectable && !closable) return null;
        const third = rejectable
          ? <Button className={slotBtn} variant="secondary" disabled={act.isPending} onClick={() => void reject(x)}>Reject</Button>
          : closable ? <Button className={slotBtn} variant="secondary" disabled={act.isPending} onClick={() => void close(x)}>Close</Button> : <span />;
        return (
          <span style={actionGrid}>
            {voucher ? <Button className={slotBtn} disabled={act.isPending || opening} onClick={() => void openVoucher([r])}>Make voucher</Button> : <span />}
            {bill ? <Button className={slotBtn} variant="secondary" disabled={act.isPending} onClick={() => openBills([x])}>Make AP invoice</Button> : <span />}
            {third}
          </span>
        );
      },
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the actions read the latest options and permissions through closures
  ], [full, edit, act.isPending, opening, deptLabel, tab, banks.data]);
  /* The Formal invoices tab: what it is, who sent it, the supplier or shop the invoice comes from, and where it stands;
     double-click to accept it or ask again (FormalInvoiceControl, in the detail). */
  const reads = useFormalReads(tab === "formal" ? fiQ.data?.requests : undefined, edit);
  const formalColumns = useMemo<Column<Row>[]>(() => [
    {
      key: "no", label: "Request / claim", getValue: no,
      render: (r) => (
        <span>
          <span style={{ fontWeight: 600 }}>{no(r)}</span>
          <span className="block text-xs text-ink-muted">
            {r.kind === "request"
              ? r.q.apInvoice ? billsOf(r.q).map((b) => `${b.invoiceNumber}${b.provisional ? " (quotation)" : ""}`).join(", ") : REQUEST_STATUS[r.q.status]
              : r.c.floatId ? `Petty cash${r.c.floatName ? ` · ${r.c.floatName}` : ""}` : `Claim · ${RECEIPT_STATUS[r.c.status]}`}
          </span>
        </span>
      ),
    },
    { key: "on", label: "Asked on", render: askedOnText, getValue: askedOn },
    { key: "by", label: "By", render: by, getValue: by },
    { key: "from", label: "Invoice from", render: (r) => (r.kind === "request" ? r.q.payeeName : r.c.vendorName ?? "—"), getValue: (r) => (r.kind === "request" ? r.q.payeeName : r.c.vendorName ?? "") },
    { key: "amount", label: "Amount", align: "right", render: (r) => <Money sen={amount(r)} strong />, getValue: amount, exportValue: (r) => amount(r) / 100, exportFormat: "money" },
    {
      key: "files", label: "Documents", getValue: (r) => (r.kind === "request" ? r.q.files.length : r.c.files.length),
      render: (r) => (r.kind === "request"
        ? <FileButtons compact files={formalFirst(r.q.files)} open={(f, mime) => requestFileUrl(r.q.id, f, mime)} />
        : <FileButtons compact files={formalFirst(r.c.files)} open={(f, mime) => financeReceiptFileUrl(r.c.id, f, mime)} />),
    },
    {
      key: "fi", label: "Formal invoice", getValue: (r) => fiOf(r)?.state ?? "",
      searchValue: (r) => [formalInvoiceLine(fiOf(r)), fiOf(r)?.note].filter(Boolean).join(" "),
      render: (r) => {
        const f = fiOf(r);
        if (!f) return null;
        return (
          <span>
            <span className={f.state === "RECEIVED" ? "font-semibold" : "text-err"}>
              {f.state === "RECEIVED" ? `Sent ${fiDay(f.at)}: check it` : f.auto ? "Owed (paid on a quotation)" : `Owed since ${fiDay(f.at)}`}
            </span>
            {f.note && <span className="block text-xs text-ink-muted">Asked for: {f.note}</span>}
          </span>
        );
      },
    },
    {
      key: "read", label: "Read from the invoice",
      getValue: (r) => { const x = reads[r.id]; return x && typeof x === "object" ? x.number ?? "" : ""; },
      render: (r) => <FormalReadCell read={reads[r.id]} />,
    },
    ...(edit ? [{
      key: "check", label: "Check", getValue: () => "",
      render: (r: Row) => (fiClosed(r) ? null
        : <FormalCheckButtons kind={r.kind === "request" ? "request" : "receipt"} id={r.kind === "request" ? r.q.id : r.c.id} no={no(r)} formalInvoice={fiOf(r)}
            quotation={r.kind === "request" ? quotationOf(r.q) : null} read={reads[r.id]} />),
    }] : []),
  ], [reads, edit]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PageHeader eyebrow="Finance" title="Payment requests" description="What staff ask finance to pay: a supplier or a deposit (Payment requests), or their own spending paid back (Claims). Make the voucher, then check and approve it as usual." />
      {tab !== "formal" && tab !== "revised" && <label className={styles.field} style={{ maxWidth: 220 }}>
        <span className={styles.fieldLabel}>Show</span>
        <select className={styles.fieldInput} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="SUBMITTED">Waiting for payment</option>
          <option value="PROCEEDED">Voucher made, not paid yet</option>
          <option value="PART_PAID">Part paid</option>
          <option value="PAID">Paid</option>
          <option value="REJECTED">Rejected</option>
          <option value="CLOSED">Closed</option>
          <option value="WITHDRAWN">Withdrawn</option>
          <option value="">All</option>
        </select>
      </label>}
      <TabStrip<Tab>
        value={tab}
        onChange={(t) => { setTab(t); setTicked(new Set()); }}
        options={[
          { value: "requests", label: "Payment requests", count: countOn("requests") },
          { value: "claims", label: "Claims", count: countOn("claims") },
          { value: "utilities", label: "Utility bills", count: countOn("utilities") },
          { value: "formal", label: "Formal invoices", count: formalRows?.length || undefined },
          { value: "revised", label: "Revised documents", count: revisedWaiting || undefined },
        ]}
      />
      {tab === "utilities" && (
        <TabStrip<UtilKind | "">
          value={utilKind}
          onChange={(k) => { setUtilKind(k); setTicked(new Set()); }}
          options={[{ value: "" as const, label: "All" }, ...UTIL_KINDS.map(([k, label]) => ({
            value: k, label, count: countOn("utilities", (r) => r.kind === "request" && utilKindOf(r.q) === k),
          }))]}
        />
      )}
      {note && <div role="alert" className="text-err">{note}</div>}
      {/* Ticked: one voucher for them all (requests and claims together), or an AP invoice per request (chew, 16 Nov
          2026). Finance checks what is ticked; the engine still refuses, by name, one already being paid. */}
      {tickedRows.length > 0 && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600 }}>{tickedRows.length} ticked · <Money sen={tickedRows.reduce((n, r) => n + amount(r), 0)} /></span>
          {full && <Button className="h-8" disabled={act.isPending || opening || topUpWithOthers} title={topUpWithOthers ? "Pay the petty cash top-up on its own: untick it, or untick the others." : undefined} onClick={() => void openVoucher(tickedRows)}>Make one voucher</Button>}
          {edit && tab === "requests" && (
            <Button className="h-8" variant="secondary" disabled={act.isPending || tickedRequests.length !== tickedRows.length || tickedRequests.some((r) => r.fromBills || r.topUp)}
              title={tickedRequests.length !== tickedRows.length ? "A claim is paid back by voucher, not an AP invoice: untick the claims."
                : tickedRequests.some((r) => r.topUp) ? "A petty cash top-up is paid by voucher, not an AP invoice: untick it."
                : tickedRequests.some((r) => r.fromBills) ? "Utility bills are paid by voucher against their accrual: untick them." : undefined}
              onClick={() => openBills(tickedRequests)}>Make AP invoices</Button>
          )}
          <Button className="h-8" variant="ghost" onClick={() => setTicked(new Set())}>Clear</Button>
          {topUpWithOthers && <span className="text-xs text-err">Pay the petty cash top-up on its own.</span>}
        </div>
      )}
      {tab === "revised" ? <RevisedDocuments edit={edit} /> : tab === "formal" ? (
        <DataTable<Row>
          tableId="conts-formal-invoices"
          columns={formalColumns}
          rows={rows}
          loading={fiQ.isLoading}
          error={fiQ.isError ? "The formal invoices did not load." : null}
          emptyLabel="No formal invoice is owed."
          getRowKey={(r) => r.id}
          clientSearch={{ placeholder: "Search request, claim, staff, supplier…" }}
          onRowDoubleClick={(r: Row) => navigate(r.kind === "request" ? `/scm/payment-requests/r/${r.q.id}` : `/scm/payment-requests/c/${r.c.id}`)}
        />
      ) : (
        <DataTable<Row>
          tableId="conts-payment-requests"
          columns={columns}
          rows={rows}
          loading={q.isLoading}
          error={q.isError ? "The requests did not load." : claimsQ.isError ? "The claims did not load." : null}
          emptyLabel={tab === "claims" ? "No claims." : tab === "utilities" ? "No utility bills." : "No requests."}
          getRowKey={(r) => r.id}
          /* A search under the tabs (owner, 8 Dec 2026): request or claim no., who asked, payee, unit, what for, amount. */
          clientSearch={{ placeholder: tab === "claims" ? "Search claim, staff, shop, unit…" : tab === "utilities" ? "Search bill, payee, unit, account…" : "Search request, requester, payee, unit…" }}
          onRowDoubleClick={(r: Row) => navigate(r.kind === "request" ? `/scm/payment-requests/r/${r.q.id}` : `/scm/payment-requests/c/${r.c.id}`)}
          selection={{
            selectedIds: ticked,
            onToggle: (id: string) => setTicked((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; }),
            onToggleAll: (keys: string[], all: boolean) => setTicked(all ? new Set() : new Set(keys)),
            rowLabel: (r: Row) => `Tick ${no(r)}`,
          }}
        />
      )}
    </div>
  );
}

/** One request or claim in full: who, what for, each line, its files and vouchers. */
function RowDetail({ r, lineText }: { r: Row; lineText: (l: Line) => string }) {
  const field = (label: string, value: ReactNode) => (
    <div style={{ display: "grid", gridTemplateColumns: "120px 1fr", gap: 8, fontSize: 13 }}>
      <span className="text-ink-muted">{label}</span><span>{value ?? "—"}</span>
    </div>
  );
  const lines = r.kind === "request" ? r.q.lines : r.c.lines;
  return (
    <section className="rounded-lg border border-line bg-surface" style={{ display: "flex", flexDirection: "column", gap: 12, padding: 20, maxWidth: 820 }}>
      {r.kind === "request" ? (
        <>
          {field("Status", <>{REQUEST_STATUS[r.q.status]}{requestStatusNote(r.q) && <span className="block text-xs text-ink-muted">{requestStatusNote(r.q)}</span>}</>)}
          {field("Asked on", askedOnText(r))}
          {field("By", r.q.requesterName)}
          {field("Pay", <>{r.q.payeeName}{r.q.type === "DEPOSIT" ? " (deposit)" : ""}{r.q.payeeToCheck ? <span className="ml-1 text-xs text-err">to be checked</span> : null}</>)}
          {r.q.poNumber && field("PO", r.q.poNumber)}
          {field(r.q.fromBills ? "Due" : "Wanted by", fmtDate(r.q.wantedOn))}
          {field("Amount", <Money sen={r.q.amountSen} />)}
          {field("Note", r.q.note)}
          {r.q.renoReviewedBy && field("Reviewed by", r.q.renoReviewedBy)}
          {r.q.apInvoice && field(billsOf(r.q).length > 1 ? "AP invoices" : "AP invoice", billsOf(r.q).map((b) => b.invoiceNumber).join(", "))}
          {r.q.vouchers.length > 0 && field("Vouchers", r.q.vouchers.map((v) => (
            <Link key={v.id} className="block underline" to={`/scm/payment-vouchers/${v.id}`}>{v.pvNumber} ({v.status.toLowerCase()})</Link>
          )))}
          {r.q.lines.some((l) => l.unitId && !l.maintenanceIssueId) && field("Owner pays back", <OwnerRecovery r={r} />)}
        </>
      ) : (
        <>
          {field("Status", RECEIPT_STATUS[r.c.status])}
          {r.c.renoReviewedBy && field("Reviewed by", r.c.renoReviewedBy)}
          {field("Spent on", fmtDate(r.c.spendDate))}
          {field("By", <>{r.c.submitterName}{r.c.keepsFloat && <span className="block text-xs text-err">{floatWarningText(r.c.keepsFloat)}</span>}</>)}
          {field("Shop", r.c.vendorName)}
          {r.c.poNumber && field("PO", r.c.poNumber)}
          {r.c.productionNumber && field("Production order", r.c.productionNumber)}
          {payTo(r.c) !== r.c.submitterName && field("Pay", payTo(r.c))}
          {field("Bank", r.c.bank ? `${r.c.bank.bankName} ${r.c.bank.accountNo}` : <span className="text-err">No bank details</span>)}
          {field("Amount", <Money sen={r.c.amountSen} />)}
          {field("Note", r.c.note)}
          {r.c.lines.some((l) => l.unitId && !l.maintenanceIssueId) && field("Owner pays back", <OwnerRecovery r={r} />)}
        </>
      )}
      {field("Formal invoice", (
        <FormalInvoiceControl kind={r.kind === "request" ? "request" : "receipt"} id={r.kind === "request" ? r.q.id : r.c.id} no={no(r)} closed={fiClosed(r)}
          formalInvoice={fiOf(r)} quotation={r.kind === "request" && r.q.apInvoice?.provisional ? r.q.apInvoice : null} />
      ))}
      <div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>Lines ({lines.length})</div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.id ?? i} style={{ borderTop: "1px solid var(--line)" }}>
                <td style={{ padding: "6px 4px" }}>{lineText(l)}</td>
                <td style={{ padding: "6px 4px", textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}><Money sen={l.amountSen} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>Documents</div>
        {r.kind === "request"
          ? <FileButtons files={r.q.files} open={(f, mime) => requestFileUrl(r.q.id, f, mime)} />
          : <FileButtons files={r.c.files} open={(f, mime) => financeReceiptFileUrl(r.c.id, f, mime)} />}
      </div>
    </section>
  );
}

/** What each unit's owner pays back on a request (chew, 20 Nov 2026) or a claim (23 Nov 2026), set by the person asking
 *  or here by finance: once a request is PAID (0352), or a claim CHECKED (0363), the owner is charged as O2 on their
 *  statement, and a charge made is changed there. */
function OwnerRecovery({ r }: { r: Row }) {
  const { can } = useAuth();
  const act = useFinanceAction();
  const prompt = usePrompt();
  const [note, setNote] = useState<string | null>(null);
  const units = recoveryUnits(r.kind === "request" ? r.q.lines : r.c.lines);
  const recoveries = (r.kind === "request" ? r.q.recoveries : r.c.recoveries) ?? [];
  const path = r.kind === "request" ? `${requestsPath}/${r.q.id}/recoveries` : `${pettyPath}/receipts/${r.c.id}/recoveries`;
  const open = recoveryOpen(r.kind, r.kind === "request" ? r.q.status : r.c.status) && can("scm.payment_voucher.write");
  const set = async (unitId: string, label: string, max: number, now: number | null) => {
    const typed = await prompt({ title: `What does the owner of ${label} pay back?`, body: `Up to ${(max / 100).toFixed(2)}. Leave it empty for nothing.`,
      placeholder: "RM", defaultValue: now != null ? (now / 100).toFixed(2) : (max / 100).toFixed(2), confirmLabel: "Save",
      validate: (v) => { const t = v.trim(); if (!t) return null; const n = Math.round(Number(t.replace(/,/g, "")) * 100); return Number.isFinite(n) && n > 0 && n <= max ? null : `More than 0.00 and no more than ${(max / 100).toFixed(2)}.`; } });
    if (typed == null) return;
    const t = typed.trim();
    setNote(null);
    try { await act.mutateAsync({ path, method: "PUT", body: { unitId, amountSen: t ? Math.round(Number(t.replace(/,/g, "")) * 100) : null } }); }
    catch (e) { setNote(userErrorText(e, "Not saved.")); }
  };
  return (
    <span style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {units.map(([unitId, u]) => {
        const rec = recoveries.find((x) => x.unitId === unitId);
        return (
          <span key={unitId} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span>{u.label}:</span>
            {rec ? <strong><Money sen={rec.amountSen} /></strong> : <span className="text-ink-muted">nothing</span>}
            {rec?.charged && <span className="text-xs text-ink-muted">charged to the owner (O2)</span>}
            {rec && !rec.charged && <span className="text-xs text-ink-muted">charged to the owner once {r.kind === "request" ? "paid" : "its voucher is made"}</span>}
            {open && !rec?.charged && <Button variant="secondary" className="h-7" disabled={act.isPending} onClick={() => void set(unitId, u.label, u.sen, rec?.amountSen ?? null)}>{rec ? "Change" : "Owner pays back"}</Button>}
          </span>
        );
      })}
      {note && <span className="text-xs text-err">{note}</span>}
    </span>
  );
}

/** A request or claim on its own page (chew, 19 Nov 2026: double-click a row to see what was handed in; no pop-out). */
export function PaymentRequestDetail() {
  const { kind, id = "" } = useParams<{ kind: string; id: string }>();
  const isClaim = kind === "c";
  const q = usePaymentRequest(id, !isClaim);
  const claimsQ = useFinanceReceipt(id, isClaim);
  /* A petty cash receipt owing its formal invoice opens here too, from the Formal invoices tab (chew, 18 Dec 2026). */
  const fiQ = useFormalInvoices(isClaim);
  const deptLabel = useLineDepartmentLabel();
  const r: Row | null = isClaim
    ? (() => { const c = claimsQ.data?.receipts.find((x) => x.id === id) ?? fiQ.data?.receipts.find((x) => x.id === id); return c ? { kind: "claim" as const, id: `claim:${c.id}`, c } : null; })()
    : (() => { const x = q.data?.requests.find((y) => y.id === id); return x ? { kind: "request" as const, id: x.id, q: x } : null; })();
  const loading = isClaim ? claimsQ.isLoading || fiQ.isLoading : q.isLoading;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PageHeader back="/scm/payment-requests" eyebrow="Finance" title={r ? no(r) : isClaim ? "Claim" : "Payment request"} />
      {r ? <RowDetail r={r} lineText={(l) => [deptLabel(l), l.targetLabel, l.accountCode, l.description].filter(Boolean).join(" · ")} />
        : <div className="text-ink-muted">{loading ? "Loading…" : "This request was not found."}</div>}
    </div>
  );
}
