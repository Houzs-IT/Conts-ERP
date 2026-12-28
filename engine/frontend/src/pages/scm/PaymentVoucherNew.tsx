// ----------------------------------------------------------------------------
// PaymentVoucherNew — full-page Create Payment Voucher at /scm/payment-vouchers/new.
//
// A "very plain" cash-out voucher to pay a vendor that is NOT a goods invoice
// (freight forwarder, one-off service):
//   • Payee (free text) + optional supplier link (auto-fills payee)
//   • Credit account — the bank / cash / AP the money is paid FROM
//   • Lines — description + debit account (the expense/charge) + amount
//   • Purpose — SUPPLIER_PAYMENT opens "Apply to PI" (settle the supplier's
//     outstanding invoices at face value); FREIGHT / OTHER are plain cash-out.
//
// Saves as DRAFT (POST /payment-vouchers); the user posts to the GL from the
// detail page. STANDALONE — no PO / landed-cost allocation here.
//
// HOUZS VENDOR — port of 2990's apps/backend/src/pages/PaymentVoucherNew.tsx,
// Phase 1-B MYR: the foreign-currency selection UI (currency picker, exchange
// rate, MYR-equivalent) is DROPPED (that is phase A) — the PV is always MYR. The
// "Apply to PI" picker derives the supplier's outstanding PIs client-side from
// the PI list (Houzs has no supplier-filtered outstanding endpoint yet).
// ----------------------------------------------------------------------------

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { departmentOf } from '../../conts/department';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Save, Trash2, X } from 'lucide-react';
import { LineTableHead, useLineColumns, type LineColumn } from '../../vendor/scm/components/ResizableColumns';
import { Button } from '@2990s/design-system';
import { AddLineButton } from '../../vendor/scm/components/AddLineButton';
import { useCreatePaymentVoucher, usePaymentVoucherDetail, useSupplierAdvances, usePvReservations, NO_RESERVATIONS, useExtractBills, useUploadPvFile, useRefundSource, fileToBase64, type BillExtraction, type VendorMemory, type PvFilePayload } from '../../vendor/scm/lib/payment-voucher-queries';
import { takePvFiles } from '../../vendor/scm/lib/pv-file-handoff';
import { sendWithContentKey, unansweredSaveQuestion, useContentBoundIdempotencyKey } from '../../lib/idempotency';
import { useFormDraft } from '../../lib/formDraft';
import { FormDraftBar } from '../../components/FormDraftBar';
import { serviceConfirm } from '../../vendor/scm/lib/dialog-service';
import { useAccounts, useAccountRoles, postableAccounts, type Account } from '../../vendor/scm/lib/accounting-queries';
import { useSaveHotkey, SAVE_HOTKEY_HINT } from '../../vendor/scm/lib/use-save-hotkey';
import { upperFill } from '../../vendor/scm/lib/ocr-fill';
import { useSupplierPayablePis } from '../../vendor/scm/lib/purchase-invoice-queries';
import { useApInvoices } from '../../vendor/scm/lib/ap-invoice-queries';
import { useSuppliers, useSupplierDetail } from '../../vendor/scm/lib/suppliers-queries';
import { useActiveCurrencies, rateFor } from '../../vendor/scm/lib/currencies-queries';
import { CurrencySelect } from '../../vendor/scm/components/CurrencySelect';
import { sortByText } from '../../vendor/scm/lib/sort-options';
import { todayMyt } from '../../vendor/scm/lib/dates';
import { MoneyInput } from '../../vendor/scm/components/MoneyInput';
import { ActionResultDialog } from '../../vendor/scm/components/ActionResultDialog';
import { DateField } from '../../vendor/scm/components/DateField';
import { AccountSelect } from '../../vendor/scm/components/AccountSelect';
import { SearchCombo } from '../../vendor/scm/components/SearchCombo';
import { fmtDate } from '../../vendor/shared/format';
import styles from './SalesOrderDetail.module.css';
import { PageHeader } from '../../components/Layout';
import { resolveFxRate, deriveRateFromMyrPaid } from './fx-rate';

import { fmtMoneySen } from '../../vendor/shared/format';
import { ProjectLimitField } from '../../conts/ProjectLimitField';
import { UnitPicker } from '../../conts/Pickers';
import { newTabAddress } from '../../conts/embed';
import {
  DepartmentTag, LinePaysSelect, LineSubSelect, LineTarget, claimLinksOf, lineDepartment, missingTarget, paidByLines, purposeOfNew, purposeOfSaved, purposePayload,
  repurpose, useProjectSides, voucherLineCss, type LinePays, type PurposeDraft,
} from '../../conts/VoucherLineFor';
import { LineNote, useUnitMoneyNote } from '../../conts/UnitMoneyNote';
import { useSubDepartments } from '../../conts/subDepartmentQueries';
import { userErrorText } from '../../lib/error-sentences';
const ICON    = { size: 16, strokeWidth: 1.75 } as const;
const SM_ICON = { size: 14, strokeWidth: 1.75 } as const;
/* The voucher's lines as one table with one heading row (chew, 25 Nov 2026), each person's column order and widths kept
   on their account. A narrow card keeps one card per line (LINE_TABLE_MIN). */
const PV_LINE_COLS: readonly LineColumn[] = [
  { key: 'department', label: 'Department *', width: 170 },
  { key: 'for', label: 'Paid for', width: 160 },
  { key: 'account', label: 'Account *', width: 220 },
  { key: 'description', label: 'Description', width: 240 },
  { key: 'amount', label: 'Amount (MYR)', width: 120, align: 'right' },
  { key: 'tag', label: 'Dept', width: 90 },
];
const PV_ACTIONS_W = 60;
const LINE_TABLE_MIN = 900;
const lineTh: React.CSSProperties = {
  padding: '6px 8px', textAlign: 'left', fontSize: 'var(--fs-11)', fontWeight: 600, letterSpacing: '0.04em',
  textTransform: 'uppercase', color: 'var(--fg-muted)', borderBottom: '1px solid var(--border-weak, #e3e1da)', whiteSpace: 'nowrap',
};
const lineTd: React.CSSProperties = { padding: '6px 8px', verticalAlign: 'middle', borderBottom: '1px solid var(--border-weak, #e3e1da)' };

const fmtRm = (centi: number | null | undefined, currency = 'MYR'): string => {
  const v = centi ?? 0;
  return fmtMoneySen(v, currency);
};

/* Migration 0202 — what this voucher is FOR. SUPPLIER_PAYMENT settles a
   supplier's outstanding PIs at face value (the "Apply to PI" section);
   FREIGHT / OTHER are plain cash-out vouchers (lines only, no settlement). */
type PvPurpose = 'SUPPLIER_PAYMENT' | 'FREIGHT' | 'OTHER' | 'CUSTOMER_REFUND';

/* Conts (chew 2 Nov 2026; plan 2026-11-02-voucher-line-purpose): each line says what it is for (Unit, Project or
   Company), names its unit or project, and carries the department that follows (conts/VoucherLineFor.tsx). */
type DraftLine = PurposeDraft & {
  rid:              string;
  description:      string;
  debitAccountCode: string;
  amountSen:      number;
  /** The payment request or claim it pays (conts/combined-voucher.ts), on a form opened from them. */
  pays?:            LinePays;
};

/** Conts (chew, 16 Nov 2026): Make voucher on payment requests opens this form filled in (location.state). */
export type ClaimsPrefill = {
  payeeName: string; notes: string; sources: string[];
  lines: Array<{ description: string; amountSen: number; department: string; unitId: string | null; projectId: number | null; subDepartmentId: string | null;
    /** Its account when it has one already (a staff claim, set when checked). */
    accountCode?: string | null;
    paymentRequestId?: string | null; staffReceiptId?: string | null;
    /** The number of the request or claim it pays. */
    sourceNo: string }>;
};

const newLine = (purpose: PurposeDraft = purposeOfNew([]), pays?: LinePays): DraftLine => ({
  rid:              `l${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  description:      '',
  debitAccountCode: '',
  amountSen:      0,
  ...purpose,
  ...(pays ? { pays } : {}),
});
/* A new line is for what the line above was for, and pays what it pays: finance splits a claim over projects by adding
   lines under it. */
const lineUnder = (above: readonly DraftLine[]): DraftLine => newLine(purposeOfNew(above), above.at(-1)?.pays);

type LineBox = 'department' | 'account' | 'amount';
type LineProblem = { rid: string; box: LineBox; message: string };
const WRONG_LINE_COLOR = 'var(--c-festive-b)';

const lineProblemsOf = (lines: readonly DraftLine[], accountForEveryLine: string): LineProblem[] => lines.flatMap((line, lineIndex) => {
  const hasTypedAccount = line.debitAccountCode !== '' && line.debitAccountCode !== accountForEveryLine;
  if (line.amountSen <= 0 && line.description.trim() === '' && !hasTypedAccount) return [];
  const lineNumber = lineIndex + 1;
  const problems: LineProblem[] = [];
  const departmentProblem = missingTarget([{ ...line, n: lineNumber }]);
  if (departmentProblem) problems.push({ rid: line.rid, box: 'department', message: departmentProblem.body });
  if (!line.debitAccountCode) problems.push({ rid: line.rid, box: 'account', message: `Line ${lineNumber}: choose an account.` });
  if (line.amountSen <= 0) problems.push({ rid: line.rid, box: 'amount', message: `Line ${lineNumber}: enter an amount above 0.` });
  return problems;
});

/* One outstanding-PI row in the "Apply to PI" picker, with the amount the
   operator chooses to apply (centi, MYR). */
type PiAlloc = {
  /** The row's id — a purchase invoice's, or (kind API) an AP invoice's. */
  piId:               string;
  /** A purchase invoice (stock) or an AP invoice (the non-stock bill, owner
      2026-09-06) — both settle here, the payload names which. */
  kind:               'PI' | 'API';
  invoiceNumber:      string;
  supplierInvoiceRef: string | null;
  invoiceDate:        string | null;
  /** The invoice's own total — shown beside what is left (owner 2026-09-07:
      我要显示 invoice 的原本 amount). */
  totalSen:           number;
  outstandingSen:   number;
  amountSen:        number;
};

export const PaymentVoucherNew = () => {
  const navigate = useNavigate();
  /* TWO DOCUMENTS, ONE PAGE (the owner, 2026-08-30, AutoCount in hand: 正常
     auto count是可以选payment voucher / AP Payment). ?type=ap is the AP
     Payment: supplier required, the PI list IS the document (tick to pay in
     full, type for partial), and the GL debit is the AP control account —
     written by the page, never picked by hand. Without ?type it is the plain
     Payment Voucher: expense lines only, no supplier, no PI section. */
  const [searchParams] = useSearchParams();
  const isAp = searchParams.get('type') === 'ap';
  /* ?type=refund — the Customer Refund (§14): the operator names the document
     (SO any time, SI when cancelled), the server says who and how much, and
     the one Dr AR line is the system's. No payee typed, no lines, no PIs. */
  const isRefund = searchParams.get('type') === 'refund';
  const create   = useCreatePaymentVoucher();
  /* One key per voucher CONTENT (lib/idempotency.ts createContentBoundKey): stable across a re-press of the same
     voucher after a stalled submit, released when the server refuses it, so the corrected voucher is a new request
     instead of a replay of the refusal (audit 20 Nov 2026, item 20). Like GrnNew (which carries the full
     reasoning) this page shows a dialog instead of navigating, so the mount can
     outlive the document; the same trade applies and lands the same way — the
     lines are not reset on success, so a re-press submits the SAME voucher and
     replay is the right answer, and the dialog names the FIRST pvNumber rather
     than failing silently. */
  const pvKeys   = useContentBoundIdempotencyKey();
  const saving   = create.isPending;

  const accountsQ = useAccounts();
  /* The whole chart goes in: a header whose children are all retired is still
     a header (docs/bugs/0693). */
  const accounts  = useMemo<Account[]>(() => postableAccounts(accountsQ.data?.accounts ?? []), [accountsQ.data]);
  /* Paid From offers MONEY only (owner: paid from 应该只能选cash 和银行) — the
     server refuses anything else anyway; the picker just stops offering it. */
  const moneyAccounts = useMemo<Account[]>(() => accounts.filter((a) => a.acc_money === true), [accounts]);
  const rolesQ = useAccountRoles();

  const suppliersQ = useSuppliers({ status: 'ACTIVE' });

  const [payeeName, setPayeeName]                 = useState<string>('');
  /* ?supplier= — opened from a purchase invoice's Record payment (docs/bugs/0889). */
  const [supplierId, setSupplierId]               = useState<string>(() => (isAp ? searchParams.get('supplier') ?? '' : ''));
  /* Fixed by the document type — AP Payment settles PIs, Payment Voucher is
     plain cash-out. The old three-way dropdown is gone with the split. */
  const purpose: PvPurpose = isRefund ? 'CUSTOMER_REFUND' : isAp ? 'SUPPLIER_PAYMENT' : 'OTHER';
  /* Where the cursor starts (chew 3 Nov 2026): "开pv 的时候就是直接在key payee 那边", and "如果是ap payment 就是直接在找
     supplier 那边" — on opening, and again on switching between the two (the page stays mounted then). */
  const payeeRef = useRef<HTMLInputElement>(null);
  const supplierRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    (isAp ? supplierRef.current?.querySelector('input') : payeeRef.current)?.focus();
  }, [isAp]);
  const [creditAccountCode, setCreditAccountCode] = useState<string>('');
  /* Pre-fill Paid From with the company's default paying bank
     (BANK_PAY_DEFAULT, Ledger setup > Posting rules; the receiving bank
     BANK_DEFAULT when it is not set). Only while untouched. */
  useEffect(() => {
    const dflt = rolesQ.data?.roles.BANK_PAY_DEFAULT ?? rolesQ.data?.roles.BANK_DEFAULT;
    if (!dflt || creditAccountCode) return;
    if (moneyAccounts.some((a) => a.account_code === dflt)) setCreditAccountCode(dflt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rolesQ.data, moneyAccounts]);
  const [voucherDate, setVoucherDate]             = useState<string>(() => todayMyt());
  const [notes, setNotes]                         = useState<string>('');
  // Conts (finance phase 1.5; SOP 3.4): an AP payment's one project (from its bills), for its limit.
  const [projectId, setProjectId]                 = useState<number | null>(null);
  /* Conts (3 Dec 2026): or the unit it pays for instead — a unit or a project, not both, as on a voucher line. */
  const [unitId, setUnitId]                       = useState<string | null>(null);
  const pickProject = (p: number | null) => { setProjectId(p); if (p != null) setUnitId(null); };
  const pickUnit = (u: string | null) => { setUnitId(u); if (u) setProjectId(null); };

  /* Internal transfer INSIDE the PV (GL redesign item 10, owner: 不能直接在
     pv 那边开转账就好吗) — same document, same Draft→Checked→Approved chain,
     same per-bank number series. The "payee" becomes one of our own money
     accounts and the lines collapse to a single Dr <destination> leg; the
     server refuses destination === Paid From (same_account). PV mode only —
     an AP Payment settles suppliers by definition. */
  const [isTransfer, setIsTransfer]               = useState(false);
  const [toAccountCode, setToAccountCode]         = useState<string>('');
  const [transferAmount, setTransferAmount]       = useState<string>('');
  const transferSen = Math.round((Number(transferAmount) || 0) * 100);
  const toAccount = moneyAccounts.find((a) => a.account_code === toAccountCode) ?? null;

  /* ── Bill OCR (2026-09-02) ──────────────────────────────────────────────
     "Scan bill": pick the bill's page(s) — MULTI-SELECT MEANS ONE BILL — and
     the reader pre-fills payee / date / lines. Everything stays editable;
     nothing saves until the person presses save. The batch screen
     (/scm/payment-vouchers/scan) hands its per-group prefill in via
     location.state through the same applyExtraction. */
  const location = useLocation();
  const extract = useExtractBills();
  const [scanNote, setScanNote] = useState<string | null>(null);
  /* The scanned bill's own bytes, waiting to ATTACH once the voucher exists
     (owner 2026-09-03: print pv include ocr 的文件一起 — so the file must
     live with the voucher, not die with this tab). Filled by the batch
     screen's hand-off or by this page's own Scan bill; uploaded after a
     successful save, in scan order. */
  const [pendingFiles, setPendingFiles] = useState<PvFilePayload[]>([]);
  const uploadPvFile = useUploadPvFile();
  const applyExtraction = (ex: BillExtraction, extras?: { lines?: Array<{ description: string | null; amountSen: number | null }>; memory?: VendorMemory | null }) => {
    /* Vendor memory FIRST for the payee — the operator's own casing beats the
       print ("TNB" over "TENAGA NASIONAL BERHAD"); the print fills the gap. */
    const payee = extras?.memory?.payeeName ?? ex.vendorName;
    if (payee) setPayeeName((prev) => prev.trim() ? prev : payee);
    /* The voucher stays dated TODAY — the bill's date no longer overwrites it
       (owner 2026-09-08: 普通 payment scan bill 可以 default 放今天吗 → 做): the
       voucher's date is when he records the payment. The bill's own date rides
       in the notes instead, so nothing read is lost. The AP invoice form keeps
       the bill's date — there it IS the invoice date. */
    /* What the reader fills goes upper case (owner 2026-09-08; ocr-fill.ts);
       the payee above keeps the operator's own saved casing. */
    const noteBits = upperFill([
      ex.invoiceNumber ? `Bill ${ex.invoiceNumber}` : null,
      ex.invoiceDate ? `dated ${fmtDate(ex.invoiceDate)}` : null,
      ex.dueDate ? `due ${fmtDate(ex.dueDate)}` : null,
    ].filter(Boolean).join(' · '));
    if (noteBits) setNotes((prev) => prev.trim() ? prev : noteBits);
    /* The account: ONLY what this operator saved for this vendor before
       (mig 0341) — never a model guess. Absent a memory it stays empty and a
       person picks it. */
    const rememberedAccount = extras?.memory?.debitAccountCode ?? '';
    const srcLines = extras?.lines ?? ex.lines;
    /* Read lines are for what the last line was for (a fresh voucher: the Company). */
    const purpose = purposeOfNew(lines);
    const drafts = srcLines
      .filter((l) => l.amountSen != null && l.amountSen > 0)
      .map((l) => ({ ...newLine(purpose), description: upperFill(l.description) ?? '', amountSen: l.amountSen!, debitAccountCode: rememberedAccount }));
    /* A bill with no readable lines still carries its total — one line. */
    if (drafts.length === 0 && ex.totalSen != null && ex.totalSen > 0) {
      drafts.push({ ...newLine(purpose), description: upperFill(ex.invoiceNumber ? `Bill ${ex.invoiceNumber}` : 'As per bill') ?? '', amountSen: ex.totalSen, debitAccountCode: rememberedAccount });
    }
    if (drafts.length > 0) setLines(drafts);
  };
  /* The batch screen's hand-off. Its files come via the module stash, not
     location.state (a big PDF would blow the history-entry size cap — see
     pv-file-handoff.ts); take() clears, so only set when something was
     actually taken (a double-run effect must not wipe the first take). */
  useEffect(() => {
    const st = location.state as { billPrefill?: { extraction: BillExtraction; lines?: Array<{ description: string | null; amountSen: number | null }>; memory?: VendorMemory | null }; claimsPrefill?: ClaimsPrefill } | null;
    /* Conts (chew, 16 Nov 2026): opened from payment requests (Make voucher): the payee, notes and each line filled in, the
       accounts left for finance to choose here; each line remembers the request it pays. */
    if (st?.claimsPrefill) {
      const pre = st.claimsPrefill;
      const drafted = pre.lines.map((l) => ({
        ...newLine(
          purposeOfSaved({ department: departmentOf(l.department), unitId: l.unitId, projectId: l.projectId, subDepartmentId: l.subDepartmentId }),
          { no: l.sourceNo, paymentRequestId: l.paymentRequestId ?? null, staffReceiptId: l.staffReceiptId ?? null },
        ),
        description: l.description, amountSen: l.amountSen, debitAccountCode: l.accountCode ?? '',
      }));
      setPayeeName(pre.payeeName);
      setNotes(pre.notes);
      setLines(drafted);
      setPaying(paidByLines(drafted.map((d) => d.pays)));
      setScanNote(`From ${pre.sources.join(', ')} — choose each line's account, then save.`);
    }
    if (st?.billPrefill) {
      applyExtraction(st.billPrefill.extraction, { lines: st.billPrefill.lines, memory: st.billPrefill.memory });
      const carried = takePvFiles();
      if (carried.length > 0) setPendingFiles(carried);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onScanFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setScanNote('Reading the bill…');
    try {
      const files = await Promise.all([...list].map(async (f) => ({
        name: f.name, mime: f.type || 'application/pdf',
        dataBase64: await fileToBase64(f),
      })));
      const res = await extract.mutateAsync([{ files }]);
      const bill = res.bills[0];
      if (!bill) { setScanNote('The bill could not be read.'); return; }
      if (!bill.ok) { setScanNote(bill.reason); return; }
      applyExtraction(bill.extraction, { memory: bill.memory });
      /* The read pages become the voucher's attachments on save. The LAST
         successful read wins, matching applyExtraction overwriting the lines
         — this page reads ONE bill at a time. */
      setPendingFiles(files);
      setScanNote([
        'Read — check every figure before saving.',
        bill.supplierMatch ? `Looks like supplier ${bill.supplierMatch.name}.` : null,
        bill.memory?.debitAccountCode
          ? `Account ${bill.memory.debitAccountCode} filled from your last ${bill.memory.payeeName ?? 'same-vendor'} voucher — check it.`
          : null,
        bill.extraction.totalSen == null ? 'The TOTAL was not readable — enter it yourself.' : null,
      ].filter(Boolean).join(' '));
    } catch (e) {
      setScanNote(userErrorText(e, 'The bill could not be read.'));
    }
  };
  /* Multi-currency (Phase 1-A) — MYR per 1 unit of the PV currency, string-typed.
     Shown only for a foreign currency; MYR posts 1:1 (no-op). */
  const [exchangeRate, setExchangeRate]           = useState<string>('1');
  /* WHERE THE RATE CAME FROM. Three sources, and the effect below only overwrites
     the rate for the one that is still 'auto':
       'auto' — the currency master's rate_to_myr (the old rateTouched=false case);
       'myr'  — DERIVED from the ringgit the operator says actually left the bank;
       'rate' — typed straight into the rate field.
     The owner does not think in rates: he knows "I paid RM 13,404 for this ¥21,625
     invoice". 'myr' is that input; 'rate' stays as the fallback for anyone who does
     think in rates, and the rate field remains editable either way. */
  const [rateSource, setRateSource]               = useState<'auto' | 'rate' | 'myr'>('auto');
  /* The actual MYR paid, integer sen. null = not entered. */
  const [myrPaidSen, setMyrPaidSen]               = useState<number | null>(null);
  /* Multi-currency (Phase 1-A) — operator-chosen currency; defaults to the linked
     supplier's currency (below). */
  const [currencyOverride, setCurrencyOverride]   = useState<string | null>(null);
  const [lines, setLines]                         = useState<DraftLine[]>([newLine()]);
  /* Apply to all (chew, 30 Nov 2026: a claim over 12 units is one account): set on every line at once, each still changeable. */
  const [allAccount, setAllAccount]               = useState('');
  /* Conts: the payment requests and claims it was opened for, for each line to choose from (LinePaysSelect). */
  const [paying, setPaying]                       = useState<LinePays[]>([]);
  /* Each Project line's project: its funding and side set the line's tag before the save. */
  const sideOf = useProjectSides();
  /* What a unit's line will do when it is saved: the account it is taken from, the team it is counted under. */
  const unitNote = useUnitMoneyNote('out', accounts);
  const noteOf = (l: DraftLine) => unitNote({ account: l.debitAccountCode, words: l.description, ...purposePayload(l, sideOf(l.projectId)) }, voucherDate);
  /* Each line's sub-department (SOP 1.1; chew 4 Nov 2026). */
  const subs = useSubDepartments().data?.subDepartments ?? [];
  const [dialog, setDialog] = useState<{ title: string; body: string; goTo?: string } | null>(null);
  /* ── Customer Refund state (§14). refundDocNo is the COMMITTED number (blur /
     Enter on the input); the source is read from the server by that number. */
  const [refundType, setRefundType]         = useState<'SO' | 'SI'>('SO');
  const [refundDocInput, setRefundDocInput] = useState<string>('');
  const [refundDocNo, setRefundDocNo]       = useState<string>('');
  const [refundAmountSen, setRefundAmountSen] = useState<number | null>(null);
  const refundQ = useRefundSource(refundType, isRefund ? refundDocNo : '');
  const refundSrc = isRefund && refundQ.data ? refundQ.data.source : null;
  /* The amount opens at the headroom (a full refund is the common case) and
     follows a re-load; a typed figure stays until the document changes. */
  useEffect(() => {
    if (!refundSrc) { setRefundAmountSen(null); return; }
    setRefundAmountSen((prev) => (prev == null || prev > refundSrc.refundableSen ? refundSrc.refundableSen : prev));
  }, [refundSrc]);
  const refundError = refundQ.isError ? (userErrorText(refundQ.error, 'The document could not be read.')) : null;

  /* ── Copy as new (the owner, 2026-09-03, AutoCount in hand) ─────────────
     ?copyFrom=<pvId> pre-fills CONTENT from an existing voucher — payee,
     supplier, Paid From, lines, notes, currency+rate — and NOTHING with an
     identity: fresh number, today's date, approvals restart at raw Draft,
     no PI applied (the source's bills may already be knocked off). The list
     row / detail button choose ?type=ap when the source is an AP Payment,
     so an AP copies to an AP. */
  const copyFrom = searchParams.get('copyFrom');
  const copyQ = usePaymentVoucherDetail(copyFrom);
  const copyApplied = useRef(false);
  useEffect(() => {
    if (!copyFrom || copyApplied.current || !copyQ.data) return;
    copyApplied.current = true;
    const v = copyQ.data.paymentVoucher as Record<string, unknown>;
    setPayeeName(String(v.payee_name ?? ''));
    if (v.supplier_id) setSupplierId(String(v.supplier_id));
    if (v.credit_account_code) setCreditAccountCode(String(v.credit_account_code));
    if (v.notes) setNotes(String(v.notes));
    /* A copied refund carries its document, never its amount — the headroom
       is re-read live. */
    if (v.purpose === 'CUSTOMER_REFUND' && v.refund_source_doc_no) {
      setRefundType(v.refund_source_type === 'SI' ? 'SI' : 'SO');
      setRefundDocInput(String(v.refund_source_doc_no));
      setRefundDocNo(String(v.refund_source_doc_no));
    }
    const cur = typeof v.currency === 'string' ? v.currency : null;
    if (cur && cur !== 'MYR') {
      setCurrencyOverride(cur);
      const rate = v.exchange_rate == null ? '' : String(v.exchange_rate);
      if (rate) { setExchangeRate(rate); setRateSource('rate'); }
    }
    /* Each line keeps what it was for: its unit, its project, or the company. */
    const copied = (copyQ.data.lines as Array<Record<string, unknown>>)
      .map((l) => ({
        ...newLine(purposeOfSaved({
          department: departmentOf(l.department),
          unitId: l.unit_id ? String(l.unit_id) : null,
          projectId: l.project_id == null ? null : Number(l.project_id),
          subDepartmentId: l.sub_department_id ? String(l.sub_department_id) : null,
        })),
        description: String(l.description ?? ''),
        amountSen: Number(l.amount_sen ?? 0),
        debitAccountCode: String(l.debit_account_code ?? ''),
      }));
    if (copied.length > 0) setLines(copied);
    setScanNote(`Copied from ${String(v.pv_number ?? 'voucher')} — new number, today's date, approvals restart; nothing is applied to bills yet.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copyFrom, copyQ.data]);

  // Supplier link is optional. When set, auto-fill the payee (if blank) + adopt
  // the supplier's default currency (e.g. a China vendor billing RMB).
  const supplierRow = useMemo(() => (suppliersQ.data ?? []).find((s) => s.id === supplierId) ?? null, [suppliersQ.data, supplierId]);
  const supplierDetailQ = useSupplierDetail(supplierId || null);
  const supplierDetail  = supplierDetailQ.data?.supplier ?? null;
  useEffect(() => {
    if (!supplierRow) return;
    setPayeeName((prev) => prev.trim() ? prev : supplierRow.name);
  }, [supplierRow]);

  /* Multi-currency (Phase 1-A) — the PV's currency defaults to the linked
     supplier's currency; MYR when unset (strict no-op, no rate field). The
     operator may override it. The rate converts the GL posting to MYR at
     post-time server-side. */
  const currency  = (currencyOverride ?? supplierDetail?.currency ?? supplierRow?.currency ?? 'MYR').toUpperCase();
  const isForeign = currency !== 'MYR';
  /* Auto-fill the rate from the currencies MASTER when the PV settles on a foreign
     currency (still editable). MYR resets to 1; a manual edit wins. */
  const currenciesQ = useActiveCurrencies();
  useEffect(() => {
    if (!isForeign) { setExchangeRate('1'); setRateSource('auto'); setMyrPaidSen(null); return; }
    if (rateSource !== 'auto') return;
    setExchangeRate(String(rateFor(currenciesQ.data, currency)));
  }, [isForeign, currency, currenciesQ.data, rateSource]);

  const setLine  = (rid: string, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l) => (l.rid === rid ? { ...l, ...patch } : l)));
  const dropLine = (rid: string) => setLines((prev) => (prev.length <= 1 ? prev : prev.filter((l) => l.rid !== rid)));
  /* A line's For, unit or project changed: what no longer applies goes, and the department follows. */
  const setPurpose = (rid: string, patch: Partial<Pick<PurposeDraft, 'lineFor' | 'unitId' | 'projectId' | 'subDepartmentId'>>) =>
    setLines((prev) => prev.map((l) => (l.rid === rid ? repurpose(l, patch, sideOf, subs) : l)));
  const addLine  = () => setLines((prev) => [...prev, lineUnder(prev)]);
  /* Insert adds a line and LANDS on its account (owner 2026-09-06: 按 Ins 直接
     加然后直接跳到那一行去输入资料 — the AP invoice's manners, here too);
     Enter on an amount hops to the next line's account, adding one when
     there is none. The landing happens after React has drawn the card. */
  const [landOn, setLandOn] = useState<string | null>(null);
  useEffect(() => {
    if (landOn == null) return;
    /* The account cell (data-land), not the line's unit / project field, which is a combobox too and comes first. */
    document.querySelector<HTMLInputElement>(`[data-line="${landOn}"] [data-land] input[role="combobox"]`)?.focus();
    setLandOn(null);
  }, [landOn, lines]);
  /* At the end, or right below `afterRid` (chew, 25 Nov 2026: add a line between lines), for what the line above is for. */
  const addLineAndLand = (afterRid?: string) => {
    const at = afterRid == null ? lines.length : lines.findIndex((x) => x.rid === afterRid) + 1;
    const pos = at > 0 ? at : lines.length;
    const l = lineUnder(lines.slice(0, pos));
    setLines((prev) => { const next = [...prev]; next.splice(Math.min(pos, next.length), 0, l); return next; });
    setLandOn(l.rid);
  };
  const hopFrom = (rid: string) => {
    const next = lines.at(lines.findIndex((l) => l.rid === rid) + 1);
    if (next) setLandOn(next.rid); else addLineAndLand();
  };
  /* The lines' table, or a card per line when the space is narrow (a phone). */
  const lineCols = useLineColumns('conts:pv-lines', PV_LINE_COLS);
  const linesBox = useRef<HTMLDivElement>(null);
  const [linesWide, setLinesWide] = useState(true);
  useEffect(() => {
    const el = linesBox.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => { const box = entries.at(0); if (box) setLinesWide(box.contentRect.width >= LINE_TABLE_MIN); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const linesTotalSen = useMemo(() => lines.reduce((s, l) => s + l.amountSen, 0), [lines]);

  /* RINGGIT IN, RATE OUT. The rate is derived from the MYR actually paid divided by
     the foreign face total, and RE-derived when either side moves — editing a line
     amount after entering the ringgit must not leave a rate that no longer matches
     what was paid. deriveRateFromMyrPaid returns null for a zero/blank figure on
     EITHER side (the divide-by-zero included), and null leaves the rate alone rather
     than blanking it to something resolveFxRate would fold back to 1. */
  /* Defined below, after the voucher total exists (the total now follows the
     document type — see totalSen). */

  /* ── Apply to PI (migration 0202) ─────────────────────────────────────────
     Only for a SUPPLIER_PAYMENT voucher with a supplier chosen: list that
     supplier's outstanding PIs (read for that supplier on the server — POSTED /
     PARTIALLY_PAID with total − paid > 0) and let the operator apply an amount
     per PI. The allocations settle AP at face value (MYR). */
  const applyToPi = isAp && !!supplierId;
  const piListQ = useSupplierPayablePis(applyToPi ? supplierId : null);
  /* What other UNPOSTED vouchers already applied (docs/bugs/0653): an invoice
     with nothing left is not offered; a partly reserved one offers only what
     remains. paid_sen alone moves at Approve and would offer the same bill twice. */
  const reservationsQ = usePvReservations(applyToPi ? supplierId : null);
  const reserved = reservationsQ.data ?? NO_RESERVATIONS;
  const outstandingPiRows = useMemo(() => {
    if (!applyToPi) return [] as Array<Record<string, any>>;
    return ((piListQ.data?.purchaseInvoices ?? []) as Array<Record<string, any>>).filter((r) => {
      const sid = String(r.supplier_id ?? r.supplier?.id ?? '');
      if (sid !== supplierId) return false;
      const st = String(r.status ?? '').toUpperCase();
      if (st !== 'POSTED' && st !== 'PARTIALLY_PAID') return false;
      const outstanding = Number(r.total_sen ?? 0) - Number(r.paid_sen ?? 0) - (reserved.byPi[String(r.id ?? '')] ?? 0);
      return outstanding > 0;
    /* Oldest first — the order you settle a supplier in (the owner asked to
       SEE the dates; the list endpoint sends newest-first for browsing). */
    }).sort((a, b) => String(a.invoice_date ?? '').localeCompare(String(b.invoice_date ?? '')));
  }, [applyToPi, piListQ.data, supplierId, reserved]);

  // The per-PI amounts the operator has entered, keyed by PI id.
  const [allocAmounts, setAllocAmounts] = useState<Record<string, number>>({});
  // Wipe allocations whenever the supplier changes.
  useEffect(() => { setAllocAmounts({}); }, [supplierId]);
  /* ?pi= ticks that one invoice in full once the supplier's list has it —
     declared after the wipe so the first commit wipes, then ticks. Once only,
     so an operator who unticks it is not overruled; an invoice the list does
     not offer (paid since, reserved by another voucher) is simply not ticked. */
  const piParam = isAp ? searchParams.get('pi') : null;
  const piTicked = useRef(false);
  useEffect(() => {
    if (!piParam || piTicked.current) return;
    const row = outstandingPiRows.find((r) => String(r.id ?? '') === piParam);
    if (!row) return;
    piTicked.current = true;
    const owed = Number(row.total_sen ?? 0) - Number(row.paid_sen ?? 0) - (reserved.byPi[piParam] ?? 0);
    setAllocAmounts((prev) => ({ ...prev, [piParam]: owed }));
  }, [piParam, outstandingPiRows, reserved]);

  /* AP Payment: every row starts at 0 — TICK pays an invoice in full, typing
     pays part of it, and the voucher total FOLLOWS the ticks (the reverse of
     the old cascade, where lines drove a guessed spread). */
  /* The supplier's open AP INVOICES (non-stock bills) list beside the PIs —
     the owner's 我想要两个都看到 — same tick, same partial, same clamp. */
  const apListQ = useApInvoices('API');
  const openApiRows = useMemo(() => {
    if (!applyToPi) return [];
    return (apListQ.data?.rows ?? []).filter((r) =>
      String(r.supplierId ?? '') === supplierId
      && (r.status === 'POSTED' || r.status === 'PARTIALLY_PAID')
      && r.outstandingSen - (reserved.byApInvoice[r.id] ?? 0) > 0);
  }, [applyToPi, apListQ.data, supplierId, reserved]);
  /* What owners are owed for a month is paid unit by unit, with Paid on the Unit report (chew, 23 Dec 2026): named here,
     not offered. */
  const outstandingApiRows = useMemo(() => openApiRows.filter((r) => !r.ownerMonth), [openApiRows]);
  const ownersBills = openApiRows.filter((r) => r.ownerMonth).map((r) => r.invoiceNumber);

  /* ?pi= naming an AP invoice (Make voucher on a payment request paid through its bill; finance, 10 Dec 2026): ticked
     once for ?amount=, what the request asks, at most what the bill still owes; with no amount, in full. */
  const amountParam = isAp ? Number(searchParams.get('amount')) : NaN;
  /* Two, comma separated: both AP invoices of a split request (finance, 24 Dec 2026), each in full. */
  const apiTicked = useRef(new Set<string>());
  useEffect(() => {
    const ids = piParam ? piParam.split(',') : [];
    for (const id of ids) {
      if (apiTicked.current.has(id)) continue;
      const row = outstandingApiRows.find((r) => r.id === id);
      if (!row) continue;
      apiTicked.current.add(id);
      const left = row.outstandingSen - (reserved.byApInvoice[id] ?? 0);
      const want = ids.length === 1 && Number.isFinite(amountParam) && amountParam > 0 ? Math.min(amountParam, left) : left;
      setAllocAmounts((prev) => ({ ...prev, [id]: want }));
    }
  }, [piParam, outstandingApiRows, reserved, amountParam]);

  const allocations: PiAlloc[] = useMemo(() => {
    const fromPis: PiAlloc[] = outstandingPiRows.map((r) => {
      const piId = String(r.id ?? '');
      const outstanding = Number(r.total_sen ?? 0) - Number(r.paid_sen ?? 0) - (reserved.byPi[piId] ?? 0);
      const amountSen = Math.max(0, Math.min(allocAmounts[piId] ?? 0, outstanding));
      return {
        piId,
        kind:               'PI' as const,
        invoiceNumber:      String(r.invoice_number ?? piId),
        supplierInvoiceRef: (r.supplier_invoice_ref ?? null) as string | null,
        invoiceDate:        (r.invoice_date ?? null) as string | null,
        totalSen:           Number(r.total_sen ?? 0),
        outstandingSen:   outstanding,
        amountSen,
      };
    });
    const fromApis: PiAlloc[] = outstandingApiRows.map((r) => {
      const left = r.outstandingSen - (reserved.byApInvoice[r.id] ?? 0);
      return {
        piId: r.id,
        kind: 'API' as const,
        invoiceNumber: r.invoiceNumber,
        supplierInvoiceRef: r.supplierInvoiceRef,
        invoiceDate: r.invoiceDate,
        totalSen: r.totalSen,
        outstandingSen: left,
        amountSen: Math.max(0, Math.min(allocAmounts[r.id] ?? 0, left)),
      };
    });
    /* Oldest first across both kinds — the order you settle a supplier in. */
    return [...fromPis, ...fromApis].sort((a, b) => String(a.invoiceDate ?? '').localeCompare(String(b.invoiceDate ?? '')));
  }, [outstandingPiRows, outstandingApiRows, allocAmounts, reserved]);

  const allocatedSen = useMemo(() => allocations.reduce((s, a) => s + a.amountSen, 0), [allocations]);

  /* 预付 — pay AHEAD of any invoice (owner, 2026-08-30: 也可以advance payment
     先). Typed under the PI table; it rides the same voucher, the same auto
     AP debit, and on post the server records it as this supplier's advance. */
  const [advanceSen, setAdvanceSen] = useState<number>(0);
  useEffect(() => { setAdvanceSen(0); }, [supplierId]);

  /* Unsaved fields kept in this browser (lib/formDraft.ts), offered back after a reload. Not for a voucher opened
     from payment requests, a scanned bill or Copy as new: those carry links and files a draft cannot hold, and the
     source fills the form again anyway. */
  const [draftAllowed] = useState(() => {
    const st = location.state as { billPrefill?: unknown; claimsPrefill?: unknown } | null;
    return !copyFrom && !st?.billPrefill && !st?.claimsPrefill;
  });
  const draftValue = {
    payeeName, supplierId, creditAccountCode, voucherDate, notes, projectId, unitId,
    isTransfer, toAccountCode, transferAmount,
    exchangeRate, rateSource, myrPaidSen, currencyOverride,
    lines, allocAmounts, advanceSen,
    refundType, refundDocInput, refundDocNo, refundAmountSen, allAccount,
  };
  const draft = useFormDraft('pv-new', isRefund ? 'refund' : isAp ? 'ap' : 'pv', draftValue, {
    enabled: draftAllowed,
    meaningful: !!payeeName.trim() || !!supplierId || !!refundDocNo || lines.some((l) => l.amountSen > 0 || !!l.description.trim()) || !!transferAmount,
    keys: pvKeys,
  });
  /* Changing the supplier wipes its invoice amounts and prepay (the effects above), so a restored supplier's
     amounts are put back once that wipe has run. */
  const restoredAlloc = useRef<{ supplierId: string; allocAmounts: Record<string, number>; advanceSen: number } | null>(null);
  useEffect(() => {
    const r = restoredAlloc.current;
    if (!r || r.supplierId !== supplierId) return;
    restoredAlloc.current = null;
    setAllocAmounts(r.allocAmounts);
    setAdvanceSen(r.advanceSen);
  }, [supplierId]);
  const restoreDraft = (v: typeof draftValue) => {
    setPayeeName(v.payeeName); setCreditAccountCode(v.creditAccountCode); setVoucherDate(v.voucherDate);
    setNotes(v.notes); setProjectId(v.projectId); setUnitId(v.unitId ?? null);
    setIsTransfer(v.isTransfer); setToAccountCode(v.toAccountCode); setTransferAmount(v.transferAmount);
    setCurrencyOverride(v.currencyOverride); setRateSource(v.rateSource); setExchangeRate(v.exchangeRate); setMyrPaidSen(v.myrPaidSen);
    if (Array.isArray(v.lines) && v.lines.length > 0) setLines(v.lines);
    setRefundType(v.refundType); setRefundDocInput(v.refundDocInput); setRefundDocNo(v.refundDocNo); setRefundAmountSen(v.refundAmountSen);
    setAllAccount(v.allAccount || '');
    if (v.supplierId === supplierId) {
      setAllocAmounts(v.allocAmounts); setAdvanceSen(v.advanceSen);
    } else {
      restoredAlloc.current = { supplierId: v.supplierId, allocAmounts: v.allocAmounts, advanceSen: v.advanceSen };
      setSupplierId(v.supplierId);
    }
  };
  /* What this supplier is ALREADY owed from earlier prepayments — informational
     here; the knock-off lives on the voucher that holds the advance. */
  const advancesQ = useSupplierAdvances(isAp && supplierId ? supplierId : null);
  const existingAdvanceSen = advancesQ.data?.totalRemainingSen ?? 0;

  /* The voucher total: an AP Payment IS its ticks plus any prepay; a Payment
     Voucher is its lines. Nothing to over-allocate in either shape. */
  const totalSen = isRefund ? (refundAmountSen ?? 0) : isAp ? allocatedSen + advanceSen : linesTotalSen;

  /* RINGGIT IN, RATE OUT — re-derived when either side moves (see the header
     comment on the MYR-paid field). */
  const derivedRate = useMemo(
    () => (isForeign ? deriveRateFromMyrPaid(myrPaidSen, totalSen) : null),
    [isForeign, myrPaidSen, totalSen],
  );
  useEffect(() => {
    if (rateSource !== 'myr' || derivedRate === null) return;
    setExchangeRate(String(derivedRate));
  }, [rateSource, derivedRate]);

  /* The AP split (owner 2026-09-03): a 405-x supplier is an OTHER CREDITOR —
     its payment debits AP_OTHER (405-0000), everyone else AP (400-0000). The
     authoritative prefix rule lives server-side (acc/rules.ts apControlRole;
     create refuses the wrong control) — this is the display mirror. */
  /* Conts: the supplier's own control first (its record, from the AutoCount import), the prefix rule after. */
  const apAccountCode = (supplierRow?.control_account || (supplierRow?.code.startsWith('405-')
    ? rolesQ.data?.roles.AP_OTHER
    : rolesQ.data?.roles.AP)) ?? '';
  const realLines = lines.filter((l) => l.debitAccountCode && l.amountSen > 0);
  const [hasTriedToSave, setHasTriedToSave] = useState(false);
  const lineProblemsId = useId();
  const lineProblems = !isAp && !isRefund && !isTransfer ? lineProblemsOf(lines, allAccount) : [];
  const shownProblems = hasTriedToSave ? lineProblems : [];
  const getLineBoxAttributes = (rid: string, box: LineBox) => ({
    'data-box': box,
    'data-wrong': shownProblems.some((problem) => problem.rid === rid && problem.box === box) || undefined,
  });
  const focusLineBox = ({ rid, box }: LineProblem) => {
    const boxSelector = `[data-line="${rid}"] [data-box="${box}"]`;
    linesBox.current?.querySelector<HTMLElement>(`${boxSelector} input, ${boxSelector} select`)?.focus();
  };
  useEffect(() => {
    for (const control of linesBox.current?.querySelectorAll<HTMLElement>('[data-box] input, [data-box] select') ?? []) {
      const isWrong = control.closest('[data-box]')?.hasAttribute('data-wrong') ?? false;
      control.style.borderColor = isWrong ? WRONG_LINE_COLOR : '';
      if (isWrong) {
        control.setAttribute('aria-invalid', 'true');
        control.setAttribute('aria-describedby', lineProblemsId);
      } else {
        control.removeAttribute('aria-invalid');
        control.removeAttribute('aria-describedby');
      }
    }
  });
  const canSave = isRefund
    ? !!refundSrc && refundSrc.eligible && !!creditAccountCode && (refundAmountSen ?? 0) > 0 && (refundAmountSen ?? 0) <= refundSrc.refundableSen
    : isAp
    ? !!payeeName.trim() && !!supplierId && !!creditAccountCode && totalSen > 0 && !!apAccountCode
    : isTransfer
      ? !!creditAccountCode && !!toAccountCode && toAccountCode !== creditAccountCode && transferSen > 0
      : !!payeeName.trim() && !!creditAccountCode && (realLines.length > 0 || lineProblems.length > 0);

  const transferMode = !isAp && isTransfer;
  const transferPayee = toAccount ? `Internal transfer to ${toAccount.account_code} ${toAccount.account_name}` : '';
  const onSave = async () => {
    if (isRefund) {
      if (!refundSrc) { setDialog({ title: 'Name the document', body: 'Type the Sales Order or Sales Invoice number this refunds, then press Enter.' }); return; }
      if (!refundSrc.eligible) { setDialog({ title: 'This document cannot be refunded', body: refundSrc.reason ?? 'Nothing to refund.' }); return; }
      if (!creditAccountCode) { setDialog({ title: 'Pick a “Paid From” account', body: 'Choose the bank / cash account the refund leaves.' }); return; }
      if ((refundAmountSen ?? 0) <= 0) { setDialog({ title: 'Enter the refund amount', body: 'How much goes back to the customer?' }); return; }
      if ((refundAmountSen ?? 0) > refundSrc.refundableSen) { setDialog({ title: 'More than was collected', body: `${refundSrc.docNo} has ${fmtRm(refundSrc.refundableSen)} left to refund.` }); return; }
    } else if (transferMode) {
      if (!creditAccountCode) { setDialog({ title: 'Pick a “Paid From” account', body: 'Choose the account the money leaves.' }); return; }
      if (!toAccountCode) { setDialog({ title: 'Pick the destination', body: 'Choose which of our own accounts the money goes into.' }); return; }
      if (toAccountCode === creditAccountCode) { setDialog({ title: 'Same account both sides', body: 'A transfer needs two different accounts.' }); return; }
      if (transferSen <= 0) { setDialog({ title: 'Enter the amount', body: 'How much is moving?' }); return; }
    } else {
    if (!payeeName.trim()) { setDialog({ title: 'Enter a payee', body: 'Who is this voucher paying?' }); return; }
    if (!creditAccountCode) { setDialog({ title: 'Pick a “Paid From” account', body: 'Choose the bank / cash account the money leaves.' }); return; }
    if (isAp && !supplierId) { setDialog({ title: 'Pick a supplier', body: 'An AP Payment settles a supplier — choose whose invoices this pays.' }); return; }
    if (isAp && totalSen === 0) { setDialog({ title: 'Nothing to pay yet', body: 'Tick an invoice, type a partial amount, or enter a prepay figure.' }); return; }
    setHasTriedToSave(true);
    const firstProblem = lineProblems.at(0);
    if (firstProblem) { focusLineBox(firstProblem); return; }
    if (!isAp && realLines.length === 0) { setDialog({ title: 'Add at least one line', body: 'Each line needs a debit account and an amount > 0.' }); return; }
    }

    /* AP Payment: the ONE GL line is written here — Dr the AP control account
       for exactly what the ticks apply. The operator never touches a debit
       account on this document, so it cannot be mis-booked. */
    const sendLines = isRefund
      ? [] /* the server composes the one Dr AR line (§14) */
      : transferMode
      ? [{ description: 'Internal transfer', debitAccountCode: toAccountCode, amountSen: transferSen }]
      : isAp
      ? [{
        description: [
          allocations.filter((a) => a.amountSen > 0).length > 0 ? `Settle ${allocations.filter((a) => a.amountSen > 0).length} invoice(s)` : null,
          advanceSen > 0 ? `prepay ${(advanceSen / 100).toFixed(2)}` : null,
        ].filter(Boolean).join(' + ') + ` — ${payeeName.trim()}`,
        debitAccountCode: apAccountCode, amountSen: totalSen,
        ...(unitId ? { unitId } : {}),
      }]
      : realLines.map((l) => ({
        description:      l.description || undefined,
        debitAccountCode: l.debitAccountCode,
        amountSen:      l.amountSen,
        ...purposePayload(l, sideOf(l.projectId)),
      }));
    const sendAllocations = applyToPi
      ? allocations.filter((a) => a.amountSen > 0).map((a) => (
        a.kind === 'API'
          ? { apInvoiceId: a.piId, amountSen: a.amountSen }
          : { piId: a.piId, amountSen: a.amountSen }))
      : [];
    try {
      const payload = {
        payeeName:         isRefund ? (refundSrc?.customer.name ?? refundSrc?.docNo ?? '') : transferMode ? transferPayee : payeeName.trim(),
        supplierId:        transferMode || isRefund ? null : (supplierId || null),
        purpose,
        ...(isRefund ? { refundSourceType: refundType, refundSourceDocNo: refundSrc?.docNo, refundAmountSen: refundAmountSen ?? 0 } : {}),
        creditAccountCode,
        voucherDate,
        notes:             notes || undefined,
        /* Only an AP payment names one project for the voucher; a plain voucher's projects ride on its lines. */
        ...(isAp && projectId != null ? { projectId } : {}),
        // Multi-currency (Phase 1-A) — resolved currency + rate. MYR forces 1
        // (server enforces too); a blank/invalid foreign rate → 1.
        currency,
        exchangeRate:      isForeign
          ? resolveFxRate(exchangeRate)
          : 1,
        lines: sendLines,
        ...(sendAllocations.length > 0 ? { allocations: sendAllocations } : {}),
        /* What each line pays, when opened from payment requests or claims. */
        ...(!isAp && !transferMode && !isRefund ? claimLinksOf(realLines) : {}),
      };
      const sent = await sendWithContentKey(
        pvKeys, payload,
        () => serviceConfirm(unansweredSaveQuestion('voucher', 'Finance > Payment Vouchers')),
        (idempotencyKey) => create.mutateAsync({ ...payload, idempotencyKey }),
      );
      if (!sent.sent) return;
      const res = sent.value;
      draft.clear();
      /* Attach the scanned bill AFTER the voucher exists — sequentially, so
         sort_no (= print order) is the scan order. A failed upload never
         un-saves the voucher: the dialog says which files still need adding
         (the detail page's Files card takes them), and only the UNATTACHED
         remainder stays pending — a re-press replays the same voucher via the
         idempotency key and must not attach the first files twice. */
      let attached = 0;
      let attachErr: string | null = null;
      for (const f of pendingFiles) {
        try {
          await uploadPvFile.mutateAsync({ pvId: res.id, file: f });
          attached += 1;
        } catch (e) {
          attachErr = userErrorText(e, 'The file could not be uploaded.');
          break;
        }
      }
      if (attached > 0) setPendingFiles((prev) => prev.slice(attached));
      setDialog({
        title: `Voucher ${res.pvNumber} created`,
        body: [
          'Saved as a draft. Open it to post.',
          attached > 0 ? `${attached} scanned file(s) attached.` : null,
          attachErr ? `${pendingFiles.length - attached} file(s) did not attach (${attachErr}) — add them from the voucher's Files card.` : null,
        ].filter(Boolean).join(' '),
        goTo: `/scm/payment-vouchers/${res.id}`,
      });
    } catch (err) {
      setDialog({ title: 'Save failed', body: userErrorText(err, 'Refresh to check, then try again.') });
    }
  };

  /* F3 / Ctrl+S = the Create button (owner 2026-09-08: 像 autocount 按 f3);
     onSave keeps its own sentences for what is still missing. */
  useSaveHotkey(() => { void onSave(); }, !saving);

  return (
    <div className="space-y-4">
      <PageHeader back="/scm/payment-vouchers"
        eyebrow="Finance"
        title={isRefund ? 'New customer refund' : isAp ? 'New AP payment' : 'New payment voucher'}
        actions={
          <div className={styles.actions}>
            <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>{SAVE_HOTKEY_HINT}</span>
            <Button variant="ghost" size="md" onClick={() => navigate('/scm/payment-vouchers')}>
              <X {...ICON} /> Cancel
            </Button>
            <Button variant="primary" size="md" onClick={onSave} disabled={saving || !canSave}>
              <Save {...ICON} />
              {saving ? 'Saving…' : isRefund ? 'Create Refund' : isAp ? 'Create AP Payment' : 'Create Voucher'}
            </Button>
          </div>
        }
      />

      <FormDraftBar draft={draft} onRestore={restoreDraft} />

      <section className={styles.card}>
        <div className={styles.cardHeader}><h2 className={styles.cardTitle}>Header</h2></div>
        <div className={styles.cardBody}>
          {!isAp && !isRefund && (
            <div style={{ display: 'flex', gap: 8, marginBottom: 'var(--space-3)' }}>
              {/* 付给供应商/其他 vs 内部转账 (item 10) — same paper, same chain. */}
              <Button variant={!isTransfer ? 'primary' : 'secondary'} onClick={() => setIsTransfer(false)}>Payment</Button>
              <Button variant={isTransfer ? 'primary' : 'secondary'} onClick={() => setIsTransfer(true)}>Transfer</Button>
            </div>
          )}
          <div className={styles.formGrid2}>
            {transferMode ? (
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Transfer to *</span>
                <select value={toAccountCode} onChange={(e) => setToAccountCode(e.target.value)} className={styles.fieldInput}>
                  <option value="">— which of our accounts receives it —</option>
                  {moneyAccounts.filter((a) => a.account_code !== creditAccountCode).map((a) => (
                    <option key={a.account_code} value={a.account_code}>{a.account_code} · {a.account_name}</option>
                  ))}
                </select>
              </label>
            ) : isRefund ? (
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Customer</span>
              {/* From the document, never retyped — the payee IS the customer. */}
              <input type="text" readOnly aria-label="Customer" value={refundSrc ? `${refundSrc.customer.name ?? '—'}${refundSrc.customer.phone ? ` · ${refundSrc.customer.phone}` : ''}` : ''}
                placeholder="— from the document below —" className={styles.fieldInput} style={{ background: 'var(--c-cream)' }} />
            </label>
            ) : (
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Payee *</span>
              <input ref={payeeRef} type="text" value={payeeName} onChange={(e) => setPayeeName(e.target.value)}
                placeholder="Who are we paying? (e.g. ABC Freight Forwarding)" className={styles.fieldInput} required />
            </label>
            )}
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Voucher no.</span>
              <input type="text" readOnly value="(assigned on Save)" className={styles.fieldInput}
                style={{ background: 'var(--c-cream)', color: 'var(--fg-muted)' }} />
            </label>

            {/* Supplier: the WHOLE POINT of an AP Payment; gone from a plain
                voucher (expenses pay a free-text payee — a supplier bill is
                what the other document is for). */}
            {isAp && (
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Supplier *</span>
                <span ref={supplierRef} style={{ display: 'contents' }}>
                <SearchCombo
                  options={sortByText(suppliersQ.data ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
                  value={supplierId}
                  onChange={setSupplierId}
                  className={styles.fieldInput}
                  placeholder={suppliersQ.isLoading ? 'Loading suppliers…' : 'Type to find the supplier this pays'}
                />
                </span>
              </label>
            )}
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Voucher Date *</span>
              <DateField fullWidth value={voucherDate} onChange={(iso) => setVoucherDate(iso)} className={styles.fieldInput} />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Paid from *</span>
              <AccountSelect
                accounts={moneyAccounts}
                value={creditAccountCode}
                onChange={setCreditAccountCode}
                className={styles.fieldInput}
                placeholder={accountsQ.isLoading ? 'Loading accounts…' : '— Bank / cash —'}
              />
            </label>
            {isAp && (
              <ProjectLimitField projectId={projectId} onChange={pickProject} amountSen={totalSen}
                fieldClass={styles.field} labelClass={styles.fieldLabel} inputClass={styles.fieldInput} />
            )}
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Notes</span>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Internal notes" className={styles.fieldInput} rows={2} style={{ resize: 'vertical', minHeight: 60 }} />
            </label>
            {/* Under Project: the unit it pays for instead (a unit or a project, not both). */}
            {isAp && (
              <div className={styles.field} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className={styles.fieldLabel}>Unit</span>
                <UnitPicker value={unitId} onChange={pickUnit} inputClass={styles.fieldInput}
                  placeholder="None, or the unit this pays for" />
              </div>
            )}

            {/* Multi-currency (Phase 1-A). Currency defaults to the linked
                supplier's currency (MYR = strict no-op, rate field hidden); a
                foreign currency reveals the auto-filled, editable exchange rate. */}
            {!isRefund && <CurrencySelect
              currency={currency}
              onCurrencyChange={setCurrencyOverride}
              exchangeRate={exchangeRate}
              onRateChange={(v) => { setRateSource('rate'); setMyrPaidSen(null); setExchangeRate(v); }}
              rateHint={<>≈ {fmtRm(Math.round(totalSen * resolveFxRate(exchangeRate)), 'MYR')} posted to GL</>}
              styles={styles}
            />}

            {/* ── Ringgit in, rate out ─────────────────────────────────────────
                The owner knows what left the bank, not what the rate was. Enter the
                actual MYR paid and the rate is worked out from it; the rate field
                above stays editable for anyone who does think in rates. This is also
                the figure the invoice adopts: posting this voucher writes the rate
                onto the foreign PI it knocks off and re-costs that PI's GRN. */}
            {isForeign && (
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Actual MYR paid (optional)</span>
                <MoneyInput bare valueSen={myrPaidSen ?? 0}
                  onCommit={(sen) => {
                    const v = sen ?? 0;
                    if (v > 0) { setMyrPaidSen(v); setRateSource('myr'); }
                    else { setMyrPaidSen(null); setRateSource('auto'); }
                  }}
                  inputClassName={styles.fieldInput} selectOnFocus />
                <span style={{ fontSize: 'var(--fs-11)', color: 'var(--fg-muted)', marginTop: 2 }}>
                  {derivedRate !== null
                    ? <>Derived rate {derivedRate} MYR per 1 {currency} — the invoice you knock off will adopt it</>
                    : <>What actually left the bank for this {currency} payment. The rate is worked out from it.</>}
                </span>
              </label>
            )}
          </div>
        </div>
      </section>

      {/* Expense lines — the Payment Voucher's body. An AP Payment has no
          hand-written lines at all: its one GL line (Dr the AP control) is
          composed on save from the ticks below. */}
      {transferMode && (
        <section className={styles.card}>
          <div className={styles.cardHeader}><h2 className={styles.cardTitle}>Amount</h2></div>
          <div className={styles.cardBody}>
            <label className={styles.field} style={{ maxWidth: 260 }}>
              <span className={styles.fieldLabel}>How much moves (RM) *</span>
              <input type="number" min="0" step="0.01" value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value)} className={styles.fieldInput}
                placeholder="0.00" aria-label="Transfer amount" />
            </label>
            <div style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
              On posting: Dr {toAccountCode || 'Paid To'} / Cr {creditAccountCode || 'Paid From'} — it reaches the GL only when approved, through the same approval chain as payments.
            </div>
          </div>
        </section>
      )}
      {/* ── Refunds — the Customer Refund's body (§14): name the document,
          read what it collected, decide how much goes back. ── */}
      {isRefund && (
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Refunds</h2>
            <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
              {refundSrc ? `${fmtRm(refundSrc.refundableSen)} refundable` : 'Name the order or the cancelled invoice'}
            </span>
          </div>
          <div className={styles.cardBody} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant={refundType === 'SO' ? 'primary' : 'secondary'} onClick={() => { setRefundType('SO'); setRefundDocNo(''); }}>Sales Order</Button>
                <Button variant={refundType === 'SI' ? 'primary' : 'secondary'} onClick={() => { setRefundType('SI'); setRefundDocNo(''); }}>Sales Invoice</Button>
              </div>
              <label className={styles.field} style={{ flex: '1 1 260px' }}>
                <span className={styles.fieldLabel}>{refundType === 'SO' ? 'Sales Order no. *' : 'Sales Invoice no. *'}</span>
                <input type="text" value={refundDocInput} aria-label="Refunded document"
                  onChange={(e) => setRefundDocInput(e.target.value)}
                  onBlur={() => setRefundDocNo(refundDocInput.trim())}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setRefundDocNo(refundDocInput.trim()); } }}
                  placeholder={refundType === 'SO' ? 'e.g. TC-SO-2607-001' : 'e.g. TC-SI-2607-001'} className={styles.fieldInput} />
              </label>
            </div>
            {refundQ.isLoading && refundDocNo && <p style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-13)' }}>Reading {refundDocNo}…</p>}
            {refundError && <p style={{ color: 'var(--c-festive-b, #B8331F)', fontSize: 'var(--fs-13)' }}>{refundError}</p>}
            {refundSrc && (
              <>
                {!refundSrc.eligible && (
                  <p style={{ color: 'var(--c-festive-b, #B8331F)', fontSize: 'var(--fs-13)', fontWeight: 600 }}>{refundSrc.reason}</p>
                )}
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-13)' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: 'var(--fg-muted)', fontSize: 'var(--fs-11)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      <th style={{ padding: '6px 8px' }}>Paid on</th>
                      <th style={{ padding: '6px 8px' }}>Method</th>
                      <th style={{ padding: '6px 8px' }}>Bank</th>
                      <th style={{ padding: '6px 8px', textAlign: 'right' }}>Amount</th>
                      <th style={{ padding: '6px 8px' }}>In the ledger</th>
                    </tr>
                  </thead>
                  <tbody>
                    {refundSrc.payments.length === 0 && (
                      <tr><td colSpan={5} style={{ padding: '6px 8px', color: 'var(--fg-muted)' }}>No payment recorded on {refundSrc.docNo}.</td></tr>
                    )}
                    {refundSrc.payments.map((p) => (
                      <tr key={p.id} style={{ borderTop: '1px solid var(--line)', color: p.booked ? 'inherit' : 'var(--fg-muted)' }}>
                        <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{fmtDate(p.paidOn)}</td>
                        <td style={{ padding: '6px 8px' }}>{p.method}</td>
                        <td style={{ padding: '6px 8px' }}>{p.provider ?? '—'}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{fmtRm(p.amountSen)}</td>
                        <td style={{ padding: '6px 8px' }}>{p.booked ? '✓ booked' : p.method === 'imported' ? 'AutoCount era' : 'not booked'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ display: 'flex', gap: 'var(--space-4)', flexWrap: 'wrap', fontSize: 'var(--fs-13)', borderTop: '1px solid var(--line)', paddingTop: 'var(--space-3)' }}>
                  <span>Booked here <b style={{ fontFamily: 'var(--font-mono)' }}>{fmtRm(refundSrc.bookedSen)}</b></span>
                  <span>Already on refund vouchers <b style={{ fontFamily: 'var(--font-mono)' }}>{fmtRm(refundSrc.refundedSen)}</b>
                    {refundSrc.refunds.map((r) => <span key={r.id}> · <a href={`/scm/payment-vouchers/${r.id}`} style={{ color: 'var(--c-orange)' }}>{r.pvNumber}</a></span>)}
                  </span>
                  <span>Refundable <b style={{ fontFamily: 'var(--font-mono)' }}>{fmtRm(refundSrc.refundableSen)}</b></span>
                </div>
                {/* The deposit-invoice half (docs/bugs/0860): said before the
                    voucher is raised, because a credit note is a document the
                    customer may hold. */}
                {refundSrc.deposits != null && refundSrc.deposits.count > 0 && (
                  <p style={{ fontSize: 'var(--fs-13)', color: 'var(--fg-muted)' }}>
                    {refundSrc.deposits.count} deposit invoice{refundSrc.deposits.count === 1 ? '' : 's'} standing for {fmtRm(refundSrc.deposits.standingSen)} —
                    when this refund is approved, a credit note is raised against them for the amount refunded (oldest first), so the
                    sale the deposit invoice booked is taken back with the money. A part refund leaves the rest standing.
                  </p>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
                  <b style={{ fontSize: 'var(--fs-13)' }}>Refund amount (MYR)</b>
                  <label style={{ width: 180 }}>
                    <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Refund amount</span>
                    <MoneyInput bare valueSen={refundAmountSen ?? 0} aria-label="Refund amount"
                      onCommit={(sen) => setRefundAmountSen(Math.max(0, sen ?? 0))}
                      inputClassName={styles.fieldInput} selectOnFocus disabled={!refundSrc.eligible} />
                  </label>
                  <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
                    Books: Dr {rolesQ.data?.roles.AR ?? '300-0000'} Trade Debtors ({refundSrc.customer.name ?? refundSrc.docNo}) {fmtRm(refundAmountSen ?? 0)} · Cr {creditAccountCode || 'Paid From'} {fmtRm(refundAmountSen ?? 0)}
                  </span>
                </div>
              </>
            )}
          </div>
        </section>
      )}
      {!isAp && !transferMode && !isRefund && (
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.cardTitle}>Lines</h2>
          {/* Scan bill — pick the bill's page(s); MULTI-SELECT = ONE BILL.
              A pile of different bills goes through the batch screen. */}
          <label style={{ fontSize: 'var(--fs-12)', color: 'var(--c-orange)', cursor: 'pointer', fontWeight: 600 }}>
            📷 Scan bill
            <input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf"
              aria-label="Scan bill files"
              style={{ display: 'none' }}
              onChange={(e) => { void onScanFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
            {lines.length} line{lines.length === 1 ? '' : 's'} · total {fmtRm(totalSen)}
          </span>
        </div>
        <div className={styles.cardBody} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          {scanNote && (
            <div style={{ fontSize: 'var(--fs-12)', color: extract.isPending ? 'var(--fg-muted)' : 'var(--c-orange)' }}>{scanNote}</div>
          )}
          {pendingFiles.length > 0 && (
            <div style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
              📎 {pendingFiles.length} scanned file(s) will be attached to this voucher on save:{' '}
              {pendingFiles.map((f) => f.name).join(', ')}
            </div>
          )}
          {/* One row per line, left to right: For · Unit or Project · Account ·
              Description · Amount · tag. Account, then description, then
              amount stays the owner's typing order (2026-09-08), the same the
              AP invoice and Other Debtor bill keep; Tab follows the DOM. */}
          {lines.length > 1 && (
            <label className={styles.field} style={{ maxWidth: 420 }}>
              <span className={styles.fieldLabel}>Account (apply to all lines)</span>
              <AccountSelect accounts={accounts} value={allAccount} ariaLabel="Account for every line" className={styles.fieldInput}
                placeholder="One account for every line — or choose per line"
                onChange={(v) => { setAllAccount(v); if (v) setLines((ls) => ls.map((x) => ({ ...x, debitAccountCode: v }))); }} />
            </label>
          )}
          {shownProblems.length > 0 && (
            <div id={lineProblemsId} role="alert" style={{ fontSize: 'var(--fs-13)', color: WRONG_LINE_COLOR }}>
              {shownProblems.map((problem) => <div key={`${problem.rid}-${problem.box}`}>{problem.message}</div>)}
            </div>
          )}
          <div ref={linesBox}>
          {linesWide ? (
            <div style={{ overflowX: 'auto' }}>
            <table style={{ width: lineCols.total + PV_ACTIONS_W, minWidth: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
              <LineTableHead columns={lineCols} thStyle={lineTh} extra={PV_ACTIONS_W} />
              <tbody>
                {lines.map((l, idx) => {
                  const note = noteOf(l);
                  const cell: Record<string, React.ReactNode> = {
                    department: <span {...getLineBoxAttributes(l.rid, 'department')} style={{ display: 'block' }}><LineSubSelect n={idx + 1} line={l} subs={subs} className={styles.fieldInput} onChange={(id) => setPurpose(l.rid, { subDepartmentId: id })} /></span>,
                    for: <LineTarget n={idx + 1} line={l} subs={subs} inputClass={styles.fieldInput}
                      onUnit={(u) => setPurpose(l.rid, { unitId: u })} onProject={(p) => setPurpose(l.rid, { projectId: p })} />,
                    account: <span data-land {...getLineBoxAttributes(l.rid, 'account')} style={{ display: 'block' }}><AccountSelect accounts={accounts} value={l.debitAccountCode} ariaLabel="Account *"
                      onChange={(v) => setLine(l.rid, { debitAccountCode: v })} className={styles.fieldInput}
                      placeholder={accountsQ.isLoading ? 'Loading accounts…' : '— Expense / charge account —'} /><LineNote words={note} /></span>,
                    description: <>
                      <input type="text" value={l.description} onChange={(e) => setLine(l.rid, { description: e.target.value })}
                        aria-label={`line ${idx + 1} description`} placeholder="e.g. Sea freight — Shenzhen → Klang" className={styles.fieldInput} style={{ width: '100%' }} />
                      <LinePaysSelect n={idx + 1} pays={l.pays} from={paying} onChange={(pays) => setLine(l.rid, { pays })} />
                    </>,
                    amount: <span {...getLineBoxAttributes(l.rid, 'amount')} style={{ display: 'block' }}><MoneyInput bare valueSen={l.amountSen} aria-label={`line ${idx + 1} amount`}
                      onCommit={(sen) => setLine(l.rid, { amountSen: sen ?? 0 })}
                      onKeyDown={(e) => { if (e.key === 'Enter') hopFrom(l.rid); }}
                      inputClassName={styles.fieldInput} selectOnFocus /></span>,
                    tag: <DepartmentTag n={idx + 1} department={lineDepartment(l, sideOf(l.projectId))} />,
                  };
                  /* With what it pays under the description, or a note under the account, the fields sit level from the top. */
                  const td: React.CSSProperties = paying.length > 1 || note ? { ...lineTd, verticalAlign: 'top' } : lineTd;
                  return (
                    <tr key={l.rid} data-line={l.rid} onKeyDown={(e) => { if (e.key === 'Insert') { e.preventDefault(); addLineAndLand(l.rid); } }}>
                      {lineCols.cols.map((c) => <td key={c.key} style={td}>{cell[c.key]}</td>)}
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>
                        <button type="button" onClick={() => addLineAndLand(l.rid)} title="Add a line below" aria-label={`Add a line below line ${idx + 1}`}
                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--fg-muted)', padding: 4, display: 'inline-flex' }}>
                          <Plus {...SM_ICON} />
                        </button>
                        {lines.length > 1 && (
                          <button type="button" onClick={() => dropLine(l.rid)} title="Remove line" aria-label={`Remove line ${idx + 1}`}
                            style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--c-festive-b, #B8331F)', padding: 4, display: 'inline-flex' }}>
                            <Trash2 {...SM_ICON} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          ) : (
          <div className={voucherLineCss.lines}>
          {lines.map((l, idx) => (
            <div key={l.rid} data-line={l.rid} className={voucherLineCss.row}
              onKeyDown={(e) => { if (e.key === 'Insert') { e.preventDefault(); addLineAndLand(l.rid); } }}>
              <div className={`${voucherLineCss.cell} ${voucherLineCss.forCell}`} {...getLineBoxAttributes(l.rid, 'department')}>
                <span className={styles.fieldLabel}>Line {idx + 1} · Department *</span>
                <LineSubSelect n={idx + 1} line={l} subs={subs} className={styles.fieldInput} onChange={(id) => setPurpose(l.rid, { subDepartmentId: id })} />
              </div>
              <div className={voucherLineCss.cell}>
                <span className={styles.fieldLabel}>{l.department === 'shared' ? 'Paid for' : l.department === 'rental' ? 'Unit or project' : 'Project'}</span>
                <LineTarget n={idx + 1} line={l} subs={subs} inputClass={styles.fieldInput}
                  onUnit={(u) => setPurpose(l.rid, { unitId: u })} onProject={(p) => setPurpose(l.rid, { projectId: p })} />
              </div>
              <label className={voucherLineCss.cell} data-land {...getLineBoxAttributes(l.rid, 'account')}>
                <span className={styles.fieldLabel}>Account *</span>
                <AccountSelect
                  accounts={accounts}
                  value={l.debitAccountCode}
                  onChange={(v) => setLine(l.rid, { debitAccountCode: v })}
                  className={styles.fieldInput}
                  placeholder={accountsQ.isLoading ? 'Loading accounts…' : '— Expense / charge account —'}
                />
                <LineNote words={noteOf(l)} />
              </label>
              <div className={voucherLineCss.cell}>
                <label className={voucherLineCss.cell}>
                  <span className={styles.fieldLabel}>Description</span>
                  <input type="text" value={l.description} onChange={(e) => setLine(l.rid, { description: e.target.value })}
                    placeholder="e.g. Sea freight — Shenzhen → Klang" className={styles.fieldInput} />
                </label>
                <LinePaysSelect n={idx + 1} pays={l.pays} from={paying} onChange={(pays) => setLine(l.rid, { pays })} />
              </div>
              <label className={voucherLineCss.cell} {...getLineBoxAttributes(l.rid, 'amount')}>
                <span className={styles.fieldLabel}>Amount (MYR)</span>
                <MoneyInput bare valueSen={l.amountSen} aria-label={`line ${idx + 1} amount`}
                  onCommit={(sen) => setLine(l.rid, { amountSen: sen ?? 0 })}
                  onKeyDown={(e) => { if (e.key === 'Enter') hopFrom(l.rid); }}
                  inputClassName={styles.fieldInput} selectOnFocus />
              </label>
              <div className={voucherLineCss.cell}>
                <span className={styles.fieldLabel}>Department</span>
                <DepartmentTag n={idx + 1} department={lineDepartment(l, sideOf(l.projectId))} />
              </div>
              <div className={voucherLineCss.remove}>
                <button type="button" onClick={() => addLineAndLand(l.rid)} title="Add a line below" aria-label={`Add a line below line ${idx + 1}`}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--fg-muted)', padding: 4, display: 'inline-flex' }}>
                  <Plus {...SM_ICON} />
                </button>
                {lines.length > 1 && (
                  <button type="button" onClick={() => dropLine(l.rid)} title="Remove line" aria-label={`Remove line ${idx + 1}`}
                    style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--c-festive-b, #B8331F)', padding: 4, display: 'inline-flex' }}>
                    <Trash2 {...SM_ICON} />
                  </button>
                )}
              </div>
            </div>
          ))}
          </div>

          )}
          </div>
          <AddLineButton variant="block" onClick={addLine} />
        </div>
      </section>
      )}

      {/* ── Apply to PI — the AP Payment's body (migration 0202). Tick pays an
          invoice in full, a typed figure pays part of it, and the voucher
          total follows the ticks. ── */}
      {isAp && (
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Bills to pay</h2>
            <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
              {applyToPi
                ? `Applying ${fmtRm(allocatedSen)}`
                : 'Pick a supplier above to list outstanding invoices'}
            </span>
          </div>
          <div className={styles.cardBody} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            {!applyToPi ? (
              <p style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-13)' }}>
                Choose a supplier in the header to settle their outstanding purchase invoices with this voucher.
              </p>
            ) : piListQ.isLoading ? (
              <p style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-13)' }}>Loading outstanding invoices…</p>
            ) : (
              <>
                {/* No open invoice is NOT a dead end: the prepay box below
                    still books the money as this supplier's advance. It used
                    to hide behind this empty-list sentence — exactly when a
                    prepay is the whole point (owner 2026-09-06: AP payment 时
                    如何 advance pay). */}
                {ownersBills.length > 0 && (
                  <p style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-13)' }}>
                    {ownersBills.join(', ')} {ownersBills.length === 1 ? 'owes' : 'owe'} owners, unit by unit: tick the units on the Unit report and press Paid there.
                  </p>
                )}
                {allocations.length === 0 ? (
                  <p style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-13)' }}>This supplier has no outstanding invoices — a prepay below still books as their advance.</p>
                ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-13)' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: 'var(--fg-muted)', fontSize: 'var(--fs-11)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      <th style={{ padding: '6px 8px', width: 34 }} aria-label="Pay in full" />
                      <th style={{ padding: '6px 8px' }}>Invoice</th>
                      <th style={{ padding: '6px 8px' }}>Date</th>
                      <th style={{ padding: '6px 8px' }}>Supplier Ref</th>
                      <th style={{ padding: '6px 8px', textAlign: 'right' }}>Amount</th>
                      <th style={{ padding: '6px 8px', textAlign: 'right' }}>Outstanding</th>
                      <th style={{ padding: '6px 8px', textAlign: 'right' }}>Apply</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allocations.map((a) => (
                      <tr key={a.piId} style={{ borderTop: '1px solid var(--line)' }}>
                        <td style={{ padding: '6px 8px' }}>
                          {/* Tick = pay this invoice in full; untick clears it.
                              A typed partial shows an indeterminate-looking
                              unchecked box — the AMOUNT is the truth. */}
                          <input
                            type="checkbox"
                            aria-label={`Pay ${a.invoiceNumber} in full`}
                            checked={a.amountSen === a.outstandingSen && a.outstandingSen > 0}
                            onChange={(e) => {
                              const v = e.target.checked ? a.outstandingSen : 0;
                              setAllocAmounts((prev) => ({ ...prev, [a.piId]: v }));
                            }}
                            style={{ width: 16, height: 16, accentColor: 'var(--c-orange)' }}
                          />
                        </td>
                        <td style={{ padding: '6px 8px', fontFamily: 'var(--font-mono)' }}>
                          {/* Opens the bill to read before paying it (finance, 14 Dec 2026: "when i want to issue a new AP
                              payment, i cant view the PI"). A new tab, so the payment being keyed here is not lost. */}
                          <a href={a.kind === 'API'
                              ? newTabAddress(`/scm/ap-invoices?open=${encodeURIComponent(a.piId)}`, '/finance/ap-invoices')
                              : newTabAddress(`/scm/purchase-invoices/${encodeURIComponent(a.piId)}`, '/procurement/purchase-invoices')}
                            target="_blank" rel="noopener" title={`Open ${a.invoiceNumber} in a new tab`} style={{ color: 'var(--c-orange)' }}>
                            {a.invoiceNumber}
                          </a>
                          {a.kind === 'API' && (
                            <span style={{ marginLeft: 6, fontSize: 'var(--fs-11)', fontFamily: 'inherit', color: 'var(--fg-muted)' }} title="AP invoice — a non-stock supplier bill">AP</span>
                          )}
                        </td>
                        <td style={{ padding: '6px 8px', whiteSpace: 'nowrap', color: 'var(--fg-muted)' }}>{fmtDate(a.invoiceDate)}</td>
                        <td style={{ padding: '6px 8px', color: a.supplierInvoiceRef ? 'var(--fg)' : 'var(--fg-muted)' }}>{a.supplierInvoiceRef || '—'}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{fmtRm(a.totalSen)}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right', fontFamily: 'var(--font-mono)', color: 'var(--fg-muted)' }}>{fmtRm(a.outstandingSen)}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                          <MoneyInput bare valueSen={a.amountSen}
                            onCommit={(sen) => {
                              const v = Math.max(0, Math.min(a.outstandingSen, sen ?? 0));
                              setAllocAmounts((prev) => ({ ...prev, [a.piId]: v }));
                            }}
                            inputClassName={styles.fieldInput} selectOnFocus />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                )}
                {/* 预付 — money for this supplier AHEAD of any invoice. Rides
                    the same voucher; the server records it as their advance,
                    knocked off later from the voucher that holds it. */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap', borderTop: '1px solid var(--line)', paddingTop: 'var(--space-3)' }}>
                  <b style={{ fontSize: 'var(--fs-13)' }}>Pay in advance</b>
                  <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>kept as credit with this supplier until a bill uses it</span>
                  <span style={{ flex: 1 }} />
                  <label style={{ width: 160 }}>
                    <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Prepay amount</span>
                    <MoneyInput bare valueSen={advanceSen}
                      onCommit={(sen) => setAdvanceSen(Math.max(0, sen ?? 0))}
                      inputClassName={styles.fieldInput} selectOnFocus />
                  </label>
                </div>
                {existingAdvanceSen > 0 && (
                  <div style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
                    This supplier already holds {fmtRm(existingAdvanceSen)} of unspent advance — knock it off from the voucher(s) that paid it
                    {(advancesQ.data?.advances ?? []).slice(0, 3).map((a) => (
                      <span key={a.pv_id}> · <a href={`/scm/payment-vouchers/${a.pv_id}`} style={{ color: 'var(--c-orange)' }}>{a.pv_number}</a></span>
                    ))}
                  </div>
                )}
                {/* What the save will book — spelled out so the automatic AP
                    debit is never a surprise. */}
                <div style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
                  Books: Dr {apAccountCode || 'AP'} Account Payable {fmtRm(totalSen)}{advanceSen > 0 ? ` (incl. prepay ${fmtRm(advanceSen)})` : ''} · Cr {creditAccountCode || 'Paid From'} {fmtRm(totalSen)}
                </div>
              </>
            )}
          </div>
        </section>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <section className={styles.card} style={{ maxWidth: 360, width: '100%' }}>
          <div className={styles.cardBody}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-16)', fontWeight: 700 }}>
              <span>Total</span>
              <span style={{ fontFamily: 'var(--font-mono)' }}>{fmtRm(totalSen, currency)}</span>
            </div>
            {/* Multi-currency (Phase 1-A) — MYR posted to GL for a foreign PV. */}
            {isForeign && (
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-13)', color: 'var(--fg-muted)', marginTop: 'var(--space-2)' }}>
                <span>≈ posted to GL</span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{fmtRm(Math.round(totalSen * resolveFxRate(exchangeRate)), 'MYR')}</span>
              </div>
            )}
          </div>
        </section>
      </div>

      {dialog && (
        <ActionResultDialog
          title={dialog.title}
          body={dialog.body}
          primaryLabel={dialog.goTo ? 'Open Voucher' : undefined}
          onPrimary={dialog.goTo ? () => { const g = dialog.goTo!; setDialog(null); navigate(g); } : undefined}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
};
