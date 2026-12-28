// ----------------------------------------------------------------------------
// AP Invoices — /scm/ap-invoices, the Finance side's supplier bills.
//
// The owner's design (2026-09-06, AutoCount in hand), confirmed line by line:
// 可以不可以像 autocount 这样 purchase invoice 一边,然后再多一个 AP invoice …
// 我想要两个都看到, 现有的 purchase invoice remain. So: ONE table, a Kind
// column — the operational purchase invoices as a read-only mirror (they are
// raised and edited on Procurement → Purchase Invoices, which this page never
// touches; a row links there) beside the AP INVOICES raised HERE (rent, a
// service, an other creditor's bill — Draft → Post → paid down by the same AP
// Payment → Paid, or Cancelled). Lines pick their own accounts; posting books
// Dr each line / Cr the supplier's AP control by its code.
//
// The bill's paper (owner 2026-09-06: 做,附件也一起做,bundle 也带上): the form
// READS a bill with the voucher's own OCR (supplier match, number, dates,
// lines; the account from vendor memory only) and attaches the read pages on
// save; the detail shows the shared Files card; the AP Payment's print bundle
// carries these files after the voucher's own.
//
// Round 2 (same evening, screenshots in hand): the supplier box wears the
// form's own input dress, the lines are a table in HIS order — account
// number, description, amount — the bill carries an overall Description that
// the list shows, the list filters by supplier, and Print listing prints what
// the list shows.
//
// Round 3 (same night): a bill OPENS OVER the list (我点开时他是跑上去,我希望是
// pop out 出来) instead of pushing a card in above it; every field can be
// EDITED, a posted bill re-posting; a bill can be COPIED; the one form behind
// New / Edit / Copy lives in ApInvoiceForm.tsx (Insert adds a line, amounts
// read 1,800.00).
// ----------------------------------------------------------------------------

import { useEffect, useMemo, useState } from 'react';
import { isString, oneOf, useListMemory } from '../../hooks/useListMemory';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { takeBack } from '../../lib/backTrail';
import { Camera, Copy, Plus, Printer } from 'lucide-react';
import { Button } from '@2990s/design-system';
import { useAccounts, postableAccounts, type Account } from '../../vendor/scm/lib/accounting-queries';
import { useSuppliers } from '../../vendor/scm/lib/suppliers-queries';
import {
  useApInvoicesPaged, useApInvoiceFacets, fetchAllApInvoices, useApInvoiceDetail, useCreateApInvoice, useUpdateApInvoice, usePostApInvoice, useCancelApInvoice,
  useApInvoiceFiles, useUploadApInvoiceFile, useDeleteApInvoiceFile, useReorderApInvoiceFiles, fetchApInvoiceFileBlobUrl,
  type ApListKind, type ApListRow, type ApInvoiceHeader, type ApInvoiceLine, type ApInvoiceRequest, type ApInvoicePayment,
} from '../../vendor/scm/lib/ap-invoice-queries';
import { fileToBase64, PV_FILE_ACCEPT, useExtractBills, type PvFilePayload, type BillExtraction, type VendorMemory } from '../../vendor/scm/lib/payment-voucher-queries';
import { requestFileUrl } from '../../conts/claimsQueries';
import { fillFromPapers, type ReadBill } from '../../conts/requestBillRead';
import { SplitApInvoiceForm, splitHalves, type SplitBillInput, type SplitHalf } from '../../conts/SplitApInvoiceForm';
import { takePvFiles } from '../../vendor/scm/lib/pv-file-handoff';
import { generateApListingPdf } from '../../vendor/scm/lib/ap-invoice-listing-pdf';
import { DocFilesCard } from '../../vendor/scm/components/DocFilesCard';
import { DocumentHistoryButton } from './DocumentHistoryDrawer';
import { LineFilesButton } from '../../components/doc-attachments/DocAttachments';
import { Modal } from '../../vendor/scm/components/Modal';
import { SearchCombo } from '../../vendor/scm/components/SearchCombo';
import { useAuth as useHouzsAuth } from '../../auth/AuthContext';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { sendWithContentKey, unansweredSaveQuestion, useContentBoundIdempotencyKeyFor } from '../../lib/idempotency';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { fmtSen, fmtDateOrDash } from '../../vendor/shared/format';
import styles from './SalesOrderDetail.module.css';
import { PageHeader } from '../../components/Layout';
import { humaniseStatusKey } from '../../vendor/scm/lib/status-pill';
import { DataTable, type Column } from '../../components/DataTable';
import { ListPager } from '../../components/ListPager';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useDebouncedSearchTerm, useSearchResultTransition } from '../../hooks/useServerSearch';
import { funnelTicked, useServerColumnFunnels } from '../../hooks/useServerColumnFunnels';
import { conditionDateRange } from '../../components/dataTableConditionFilters';
import { cancelledDocNoClass, cancelledRowClass } from '../../lib/scm';
import { departmentOf } from '../../conts/department';
import { UnitName } from '../../conts/Pickers';
import { ApInvoiceForm, emptyApForm, formFromExtraction, scanNoteFor, type ApFormMode, type ApFormSubmit, type ApFormValues} from './ApInvoiceForm';

const ICON = { size: 16, strokeWidth: 1.75 } as const;
const myt = (): string => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

const KIND_LABEL: Record<ApListRow['kind'], string> = { API: 'AP Invoice', PI: 'Purchase Invoice' };
const soft: React.CSSProperties = { fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' };

/** What the Status column adds to a posted bill the ledger does not hold (backend conts/bills-not-in-ledger.ts). */
export const notInLedgerLabel = (r: Pick<ApListRow, 'notInLedgerReason'>): string =>
  (r.notInLedgerReason === 'migrated' ? 'Not in this ledger' : 'Not in the ledger yet');
const NOT_IN_LEDGER_WHY: Record<'no_journal' | 'migrated', string> = {
  no_journal: 'This bill is posted as a document, but no journal was written for it, usually because its item group has no ledger account yet (Ledger setup). The Supplier ledger and the Creditor aging do not count it until it is in the ledger.',
  migrated: 'This bill was brought over from the old system and was never booked in this ledger. The Supplier ledger and the Creditor aging do not count it.',
};
const chip = (on: boolean): React.CSSProperties => ({
  padding: '4px 10px', borderRadius: 999, fontSize: 'var(--fs-13)', cursor: 'pointer',
  border: '1px solid var(--c-line, rgba(34,31,32,0.2))',
  background: on ? 'var(--c-ink)' : 'transparent', color: on ? 'var(--c-cream)' : 'var(--c-ink)',
});
/* One table dress for the detail and the list. */
const th: React.CSSProperties = {
  padding: '6px 8px', textAlign: 'left', fontSize: 'var(--fs-11)', fontWeight: 600, letterSpacing: '0.04em',
  textTransform: 'uppercase', color: 'var(--fg-muted)', borderBottom: '1px solid var(--border-weak, #e3e1da)', whiteSpace: 'nowrap',
};
const td: React.CSSProperties = { padding: '6px 8px', verticalAlign: 'middle' };
const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' };
const right: React.CSSProperties = { textAlign: 'right', ...mono };
const linkBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--c-orange)', fontWeight: 600, cursor: 'pointer', fontSize: 'var(--fs-13)', background: 'none', border: 'none', padding: 0 };

const Meta = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div>
    <div className={styles.fieldLabel}>{label}</div>
    <div>{value}</div>
  </div>
);

type Detail = { invoice: ApInvoiceHeader; lines: ApInvoiceLine[]; supplier: { id: string; code: string; name: string } | null; requests?: ApInvoiceRequest[] };
/** The form's values from a bill: an EDIT keeps everything, a COPY keeps the
    supplier, description and lines and starts the paper afresh — no supplier
    number, today's date, no due date, a new number on save. */
const fromDetail = (d: Detail, copy: boolean): ApFormValues => ({
  supplierId: d.invoice.supplier_id,
  supplierRef: copy ? '' : (d.invoice.supplier_invoice_ref ?? ''),
  invoiceDate: copy ? myt() : d.invoice.invoice_date,
  dueDate: copy ? '' : (d.invoice.due_date ?? ''),
  description: d.invoice.notes ?? '',
  /* A copy is a new bill: not a quotation of the request the original came from. */
  provisional: copy ? false : d.invoice.provisional === true,
  lines: d.lines.map((l, i) => ({ rid: i + 1, description: l.description ?? '', debitAccountCode: l.debit_account_code, amountSen: l.amount_sen, department: departmentOf((l as { department?: unknown }).department),
    projectId: (l as { project_id?: number | null }).project_id ?? null, subDepartmentId: (l as { sub_department_id?: string | null }).sub_department_id ?? null,
    unitId: l.unit_id ?? null, sourceRequestLineId: copy ? null : (l.source_request_line_id ?? null) })),
});

/** Conts (chew, 16 Nov 2026): Make AP invoice on payment requests opens the New form filled in from each, one after
    another; finance chooses the supplier (when typed in) and the accounts here. */
export type RequestForBill = {
  id: string; requestNo: string; type: 'PAYMENT' | 'DEPOSIT'; supplierId: string | null; payeeName: string; wantedOn: string | null; note: string | null;
  lines: Array<{ id?: string; description: string | null; amountSen: number; department: string; projectId: number | null; unitId: string | null; subDepartmentId?: string | null }>;
  /** Its papers: read by the bill reader when the form opens (chew, 16 Nov 2026). */
  files?: Array<{ id: string; fileName: string; mime: string }>;
  /** Split into two bills before and one of them cancelled: this makes that one again, beside the bill still standing. */
  second?: { invoiceNumber: string; totalSen: number; askedSen: number };
};
/** The total a deposit was asked against, from the note its form writes ("Deposit 50% of RM 1,580.00"); null when it
 *  says none (as the engine reads it: conts/request-ap-invoice.ts quoteTotalOfNote). */
export function quoteTotalOfNote(note: string | null | undefined): number | null {
  const m = /^\s*Deposit (?:[\d.]+% )?of RM\s?([\d,]+(?:\.\d{1,2})?)/i.exec(note ?? '');
  if (!m) return null;
  const sen = Math.round(Number(m[1]!.replace(/,/g, '')) * 100);
  return Number.isFinite(sen) && sen > 0 ? sen : null;
}
/** A deposit's quotation is the whole quotation (finance, 7 Dec 2026: three were booked at the 50% deposit alone, and
 *  their balance could not be asked for): its lines spread up to the total in whole sen. Null when nothing to spread. */
export function depositQuoteAmounts(r: Pick<RequestForBill, 'type' | 'note' | 'lines'>): { totalSen: number; amounts: number[] } | null {
  if (r.type !== 'DEPOSIT') return null;
  const asked = r.lines.reduce((n, l) => n + Math.max(0, l.amountSen), 0);
  const total = quoteTotalOfNote(r.note);
  if (total == null || asked <= 0 || total <= asked) return null;
  let given = 0;
  const amounts = r.lines.map((l, i) => {
    const sen = i === r.lines.length - 1 ? total - given : Math.floor((Math.max(0, l.amountSen) * total) / asked);
    given += sen;
    return sen;
  });
  return { totalSen: total, amounts };
}
const formFromRequest = (r: RequestForBill): ApFormValues => {
  const quote = depositQuoteAmounts(r);
  return {
    supplierId: r.supplierId ?? '', supplierRef: '', invoiceDate: myt(), dueDate: r.wantedOn ?? '',
    description: `Payment request ${r.requestNo}${r.type === 'DEPOSIT' ? ' (deposit)' : ''}${r.note ? ` — ${r.note}` : ''}`,
    /* A deposit is paid on a quotation: its bill is the quotation until the formal invoice comes (SOP 3.8). */
    provisional: r.type === 'DEPOSIT',
    lines: r.lines.map((l, i) => ({ rid: i + 1, description: l.description ?? '', debitAccountCode: '', amountSen: quote?.amounts[i] ?? l.amountSen, department: departmentOf(l.department),
      projectId: l.projectId, subDepartmentId: l.subDepartmentId ?? null, unitId: l.unitId, sourceRequestLineId: l.id ?? null })),
  };
};
/** What the form says of a deposit booked at its whole quotation. */
const quoteNote = (r: RequestForBill): string => {
  const quote = depositQuoteAmounts(r);
  if (!quote) return '';
  const deposit = r.lines.reduce((n, l) => n + l.amountSen, 0);
  return ` Booked at the whole quotation, ${fmtSen(quote.totalSen)}: the deposit asked is ${fmtSen(deposit)}, the rest is its balance.`;
};

type FormState = {
  mode: ApFormMode; initial: ApFormValues; invoiceId?: string; invoiceNumber?: string; posted?: boolean; paidSen?: number;
  /** Opened from a payment request: which, and where it is in the line of them ("2 of 3"). */
  fromRequest?: { request: RequestForBill; n: number; of: number };
  /** The request booked as two bills (finance, 24 Dec 2026), or as the missing one of two; 'reading' while each one's
   *  papers are read. */
  split?: readonly SplitHalf[] | 'reading';
  /** A bill handed over from the pile page: its read pages and the reader's sentence. */
  scan?: { files: PvFilePayload[]; note: string };
};

export const ApInvoices = () => {
  const askConfirm = useConfirm();
  const notify = useNotify();
  const { can } = useHouzsAuth();
  const canCreate = can('scm.payment_voucher.create') || can('scm.payment_voucher.write');
  const canPost = can('scm.payment_voucher.post');
  const canCancel = can('scm.payment_voucher.cancel');

  const [kind, setKind] = useListMemory<ApListKind>('ap-invoices', 'kind', 'ALL', oneOf('ALL', 'API', 'PI'));
  const [supplierFilter, setSupplierFilter] = useListMemory('ap-invoices', 'supplier', '', isString);
  const [search, setSearch] = useListMemory('ap-invoices', 'search', '', isString);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useLocalStorage<number>('scm:perpage:ap-invoices', 50);
  const { serverFunnels, onColFiltersChange } = useServerColumnFunnels(
    (colFilters) => ({
      statuses: funnelTicked(colFilters, 'status'), ...conditionDateRange(colFilters['date']),
      dates: funnelTicked(colFilters, 'date'), supplierNames: funnelTicked(colFilters, 'supplier'),
    }),
    () => setPage(0),
  );
  const { requestTerm: debouncedSearch } = useDebouncedSearchTerm(search);
  const listFilters = { kind, supplierId: supplierFilter, q: debouncedSearch, ...serverFunnels };
  const listQ = useApInvoicesPaged(listFilters, page, pageSize);
  /* The funnels list every bill's date, supplier and status, not the page's (finance, 15 Dec 2026). */
  const facets = useApInvoiceFacets(listFilters).data?.facets;
  const searchTransition = useSearchResultTransition({
    inputTerm: search, requestTerm: debouncedSearch, isFetching: listQ.isFetching, isPlaceholderData: listQ.isPlaceholderData,
    hasData: listQ.data !== undefined, hasError: listQ.isError,
  });
  const rows = listQ.data?.rows ?? [];
  const total = listQ.data?.total ?? 0;
  const isFiltered = kind !== 'ALL' || supplierFilter !== '' || search.trim() !== '' || Object.values(serverFunnels).some(Boolean);
  /* ?open=<id> opens a bill straight away: the link from a payment request (chew, 15 Nov 2026). */
  const [searchParams, setSearchParams] = useSearchParams();
  const [detailId, setDetailId] = useState<string | null>(searchParams.get('open'));
  /* A bill opened from a link elsewhere (a voucher's Linked invoices, a payment request): closing it goes back to that
     page (chew, 20 Nov 2026), as Back does (lib/backTrail); with nothing behind it, the list stays. */
  const closeDetail = () => {
    const opened = searchParams.get('open');
    setDetailId(null);
    if (!opened) return;
    const to = takeBack(`${location.pathname}${location.search}`);
    if (to) navigate(to);
    else setSearchParams((p) => { p.delete('open'); return p; }, { replace: true });
  };
  const detailQ = useApInvoiceDetail(detailId);
  const detail = detailQ.data;
  /* What owners are owed for a month follows the Unit report (Conts): changed there, and paid there with Paid. */
  const byHand = !detail?.invoice.owner_month;

  /* The supplier filter (owner: supplier 筛选): the whole registry, since the list is paged and one page no longer shows every supplier. */
  const allSuppliersQ = useSuppliers();
  const supplierOptions = useMemo(() => {
    const named = (allSuppliersQ.data ?? []).map((s) => ({ value: s.id, label: `${s.code ? `${s.code} · ` : ''}${s.name}` }))
      .sort((a, b) => a.label.localeCompare(b.label));
    return [{ value: '', label: 'All suppliers' }, ...named];
  }, [allSuppliersQ.data]);
  const filteredSupplierName = supplierFilter ? (allSuppliersQ.data?.find((s) => s.id === supplierFilter)?.name ?? null) : null;

  const suppliersQ = useSuppliers({ status: 'ACTIVE' });
  const accountsQ = useAccounts();
  /* A line debits an ordinary LEAF: active, not a control (由模块过账) and
     not a header (父户不记账) — the same door the PV's lines walk, from the
     one home (postableAccounts, docs/bugs/0693). */
  const lineAccounts = useMemo<Account[]>(() => postableAccounts(accountsQ.data?.accounts ?? []), [accountsQ.data]);
  /* The detail names accounts off the UNFILTERED chart — a posted bill on a
     since-inactive account must still print that account's name. */
  const accountName = (code: string): string => (accountsQ.data?.accounts ?? []).find((a) => a.account_code === code)?.account_name ?? '';

  const create = useCreateApInvoice();
  const update = useUpdateApInvoice();
  const post = usePostApInvoice();
  const cancel = useCancelApInvoice();
  const uploadFile = useUploadApInvoiceFile();

  /* The one form — New, Edit, Copy — in its own pop-out over the list. */
  const [form, setForm] = useState<FormState | null>(null);
  const createKeys = useContentBoundIdempotencyKeyFor(form);
  const openNew = () => setForm({ mode: 'new', initial: emptyApForm() });

  /* The pile page's hand-off (/scm/ap-invoices/scan → here): ONE BILL = ONE AP
     INVOICE (owner 2026-09-08: 每张单一张 ap invoice … 分出来一张一张). The
     bill's bytes ride the module stash, not location.state (pv-file-handoff.ts);
     the state is consumed once and cleared, so a refresh does not re-open it. */
  const location = useLocation();
  const navigate = useNavigate();
  /* The payment requests still to make bills from, after the one open now. */
  const [requestQueue, setRequestQueue] = useState<RequestForBill[]>([]);
  const extractBills = useExtractBills();
  const [reading, setReading] = useState<string | null>(null);
  /* The request's papers, read as Scan bill reads one bill (its pages together); null when there are none or they
     cannot be read — the form then opens as the request filled it. */
  const readPapers = async (r: RequestForBill, only?: readonly string[]): Promise<ReadBill | null> => {
    const papers = (r.files ?? []).filter((f) => !only || only.includes(f.id)).filter((f) => PV_FILE_ACCEPT.split(',').includes(f.mime)).slice(0, 8);
    if (papers.length === 0) return null;
    try {
      const files = await Promise.all(papers.map(async (f) => {
        const url = await requestFileUrl(r.id, f.id, f.mime);
        const blob = await (await fetch(url)).blob();
        URL.revokeObjectURL(url);
        return { name: f.fileName, mime: f.mime, dataBase64: await fileToBase64(new File([blob], f.fileName, { type: f.mime })) };
      }));
      const bill = (await extractBills.mutateAsync([{ files }])).bills.at(0);
      return bill?.ok ? { extraction: bill.extraction, supplierMatch: bill.supplierMatch, memory: bill.memory } : null;
    } catch { return null; }
  };
  const openFromRequest = async (list: RequestForBill[], of: number) => {
    const [first, ...rest] = list;
    setRequestQueue(rest);
    if (!first) { setForm(null); return; }
    if (first.second) {
      const values = { ...formFromRequest(first), description: `Payment request ${first.requestNo}${first.note ? ` — ${first.note}` : ''}` };
      setForm({ mode: 'new', initial: values, fromRequest: { request: first, n: of - rest.length, of }, split: [{ values, fileIds: [] }] });
      return;
    }
    const missingSupplier = !first.supplierId ? ` Paid to "${first.payeeName}" as typed: choose the supplier.` : '';
    let initial = formFromRequest(first);
    let note = `From ${first.requestNo}: choose each line's account, then save.${missingSupplier}`;
    if ((first.files ?? []).length > 0) {
      setReading(`Reading ${first.requestNo}'s papers…`);
      const read = await readPapers(first);
      setReading(null);
      if (read) {
        const filled = fillFromPapers(initial, read);
        initial = filled.values;
        note = `From ${first.requestNo}. ${filled.note}${initial.supplierId ? '' : missingSupplier}`;
      } else {
        note = `From ${first.requestNo}: its papers could not be read — fill in from them. Choose each line's account, then save.${missingSupplier}`;
      }
    }
    note += quoteNote(first);
    setForm({ mode: 'new', initial, fromRequest: { request: first, n: of - rest.length, of }, scan: { files: [], note } });
  };
  /* Split into 2 (finance, 24 Dec 2026): each invoice's own papers read on their own, as Scan bill reads one bill. */
  const splitForm = async () => {
    const req = form?.fromRequest?.request;
    if (!form || !req) return;
    const base = { ...formFromRequest(req), supplierId: form.initial.supplierId };
    const halves = splitHalves(base, req.files ?? []);
    setForm({ ...form, split: 'reading' });
    const apart = (req.files ?? []).length > 1;
    const reads = await Promise.all(halves.map((h) => (apart ? readPapers(req, h.fileIds) : null)));
    const filled = halves.map((h, i): SplitHalf => {
      const read = reads[i];
      if (!read) return h;
      const values = { ...fillFromPapers(h.values, read).values, provisional: false, supplierId: base.supplierId };
      const only = values.lines.length === 1 ? values.lines[0]! : null;
      const lines = only && only.amountSen === 0 && read.extraction.totalSen ? [{ ...only, amountSen: read.extraction.totalSen }] : values.lines;
      return { ...h, values: { ...values, lines }, read: true, note: 'Read from its own file — check every figure before saving.' };
    });
    /* Back to one, closed, or another request since: nothing to fill. */
    setForm((now) => (now?.split === 'reading' && now.fromRequest?.request.id === req.id ? { ...now, split: filled } : now));
  };
  useEffect(() => {
    const st = location.state as { fromRequests?: RequestForBill[] } | null;
    if (!st?.fromRequests?.length) return;
    void openFromRequest(st.fromRequests, st.fromRequests.length);
    navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);
  useEffect(() => {
    const st = location.state as { apPrefill?: { extraction: BillExtraction; supplierMatch: { id: string; name: string } | null; memory: VendorMemory | null } } | null;
    if (!st?.apPrefill) return;
    const { extraction, supplierMatch, memory } = st.apPrefill;
    setForm({
      mode: 'new',
      initial: { ...emptyApForm(), ...formFromExtraction(extraction, supplierMatch, memory) },
      scan: { files: takePvFiles(), note: scanNoteFor({ extraction, supplierMatch, memory }) },
    });
    navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);
  const openEdit = (d: Detail) => setForm({
    mode: 'edit', initial: fromDetail(d, false), invoiceId: d.invoice.id, invoiceNumber: d.invoice.invoice_number,
    posted: d.invoice.status !== 'DRAFT', paidSen: Number(d.invoice.paid_sen),
  });
  /* &edit=1 opens its form as well: Open and fix on the Formal invoices tab (finance, 28 Dec 2026). */
  useEffect(() => {
    if (searchParams.get('edit') !== '1' || !detail || detail.invoice.id !== searchParams.get('open')) return;
    if (canCreate && byHand && detail.invoice.status !== 'CANCELLED') openEdit(detail);
    setSearchParams((p) => { p.delete('edit'); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, searchParams]);
  const openCopy = (d: Detail) => setForm({ mode: 'copy', initial: fromDetail(d, true), invoiceNumber: d.invoice.invoice_number });

  const submitForm = async (values: ApFormSubmit, pendingFiles: PvFilePayload[]) => {
    if (!form) return;
    try {
      if (form.mode === 'edit' && form.invoiceId) {
        const res = await update.mutateAsync({ id: form.invoiceId, body: values, replaced: form.initial.provisional === true && !values.provisional });
        setForm(null);
        void notify({
          title: `${res.invoice.invoice_number} saved`,
          body: res.reposted ? `The bill was re-posted — the old journal got its contra and ${res.jeNo ?? 'a fresh entry'} books it as saved.` : 'The draft is updated.',
          tone: 'info',
        });
        return;
      }
      const body = form.fromRequest ? { ...values, paymentRequestId: form.fromRequest.request.id } : values;
      const sent = await sendWithContentKey(createKeys, body,
        () => askConfirm(unansweredSaveQuestion('AP invoice', 'the AP invoice list')),
        (idempotencyKey) => create.mutateAsync({ ...body, idempotencyKey }));
      if (!sent.sent) return;
      const res = sent.value;
      /* Attach the scanned bill AFTER the invoice exists — sequentially, so
         sort_no (= print order) is the scan order. A failed upload never
         un-saves the bill: the notice says what still needs adding, and the
         detail's Files card takes it; nothing stays pending for the NEXT
         bill this form raises. */
      let attached = 0;
      let attachErr: string | null = null;
      for (const f of pendingFiles) {
        try {
          await uploadFile.mutateAsync({ invoiceId: res.invoice.id, file: f });
          attached += 1;
        } catch (e) {
          attachErr = e instanceof Error ? e.message : 'The file could not be uploaded.';
          break;
        }
      }
      /* From payment requests: the next one opens; the last one shows its bill. */
      if (form.fromRequest && requestQueue.length > 0) {
        void openFromRequest(requestQueue, form.fromRequest.of);
        void notify({ title: `${res.invoice.invoice_number} raised from ${form.fromRequest.request.requestNo}`, body: 'Next request opened.', tone: 'info' });
        return;
      }
      setForm(null);
      setDetailId(res.invoice.id);
      void notify({
        title: `${res.invoice.invoice_number} raised`,
        body: [
          `${fmtSen(res.invoice.total_sen)} as a draft — post it to put it on the books.`,
          form.mode === 'copy' && form.invoiceNumber ? `Copied from ${form.invoiceNumber}.` : null,
          attached > 0 ? `${attached} scanned file(s) attached.` : null,
          attachErr ? `${pendingFiles.length - attached} file(s) did not attach (${attachErr}) — add them from the bill's Files card.` : null,
        ].filter(Boolean).join(' '),
        tone: attachErr ? 'error' : 'info',
      });
    } catch (e) {
      void notify({ title: 'Bill not saved', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  /* Both invoices of a split request saved at once, or the missing one of the two. */
  const submitSplit = async (supplierId: string, bills: SplitBillInput[]) => {
    const from = form?.fromRequest;
    if (!from) return;
    try {
      const body = bills.length === 2
        ? { supplierId, paymentRequestId: from.request.id, splitBills: bills }
        : { ...bills[0]!, supplierId, paymentRequestId: from.request.id, secondBill: true as const };
      const sent = await sendWithContentKey(createKeys, body,
        () => askConfirm(unansweredSaveQuestion('AP invoice', 'the AP invoice list')),
        (idempotencyKey) => create.mutateAsync({ ...body, idempotencyKey }));
      if (!sent.sent) return;
      const made = sent.value.invoices ?? [sent.value.invoice];
      const more = requestQueue.length > 0;
      if (more) void openFromRequest(requestQueue, from.of);
      else { setForm(null); setDetailId(made[0]!.id); }
      void notify({
        title: `${made.map((m) => m.invoice_number).join(' and ')} raised from ${from.request.requestNo}`,
        body: more ? 'Next request opened.' : `${made.length > 1 ? 'Two drafts: post each' : 'A draft: post it'} to put it on the books.`, tone: 'info',
      });
    } catch (e) {
      void notify({ title: bills.length === 2 ? 'Neither bill was saved' : 'Bill not saved', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  const onPost = async (id: string, no: string) => {
    const ok = await askConfirm({
      title: `Post ${no}?`,
      body: 'This puts the bill on the books as owed to the supplier, dated by the bill. Pay it with a payment voucher.',
      confirmLabel: 'Post',
    });
    if (!ok) return;
    try {
      await post.mutateAsync(id);
    } catch (e) {
      void notify({ title: 'Post failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };
  const onCancel = async (id: string, no: string, posted: boolean) => {
    const ok = await askConfirm({
      title: `Cancel ${no}?`,
      body: posted ? 'The journal is reversed with a contra — the ledger keeps both sides. A bill with a payment on it refuses.' : 'The draft is closed; nothing was ever posted.',
      confirmLabel: 'Cancel bill', danger: true,
    });
    if (!ok) return;
    try {
      await cancel.mutateAsync(id);
    } catch (e) {
      void notify({ title: 'Cancel failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  /* Print listing (owner: print listing 功能我也想要): every row the filters match
     (all pages, not just the one on screen), totalled. */
  const [isPrintingListing, setIsPrintingListing] = useState(false);
  const printListing = async () => {
    setIsPrintingListing(true);
    try {
      await generateApListingPdf(await fetchAllApInvoices(listFilters), { kind, supplierName: filteredSupplierName });
    } catch (e) {
      void notify({ title: 'Listing not printed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    } finally {
      setIsPrintingListing(false);
    }
  };

  const projectUnit = (r: ApListRow): string => [...(r.projects ?? []), ...(r.units ?? [])].join(', ');
  const apColumns = useMemo<Column<ApListRow>[]>(() => [
    { key: 'kind', label: 'Kind', render: (r) => <span style={{ fontSize: 'var(--fs-11)', fontWeight: 600 }}>{KIND_LABEL[r.kind]}</span>, getValue: (r) => KIND_LABEL[r.kind] },
    {
      key: 'number', label: 'No.',
      render: (r) => r.kind === 'PI'
        ? <Link to={`/scm/purchase-invoices/${r.id}`} className={cancelledDocNoClass(r.status)} style={{ color: 'inherit', ...mono }}>{r.invoiceNumber}</Link>
        : <button type="button" onClick={() => setDetailId(r.id)} className={cancelledDocNoClass(r.status)} style={{ ...linkBtn, ...mono }}>{r.invoiceNumber}</button>,
      getValue: (r) => r.invoiceNumber,
    },
    {
      key: 'supplier', label: 'Supplier',
      render: (r) => <>{r.supplierName ?? '—'}{r.supplierCode ? <span style={soft}> · {r.supplierCode}</span> : null}</>,
      getValue: (r) => r.supplierName ?? '', filterCounts: facets?.supplier,
    },
    {
      key: 'ref', label: 'Ref',
      /* A quotation booked before its formal invoice says so (SOP 3.8: the list of formal invoices still owed). */
      render: (r) => (r.provisional ? <span style={{ color: 'var(--c-orange)', fontWeight: 600 }}>Quotation</span> : (r.supplierInvoiceRef ?? '—')),
      getValue: (r) => (r.provisional ? 'Quotation' : (r.supplierInvoiceRef ?? '')),
    },
    { key: 'description', label: 'Description', width: '260px', render: (r) => r.description ?? '—', getValue: (r) => r.description ?? '' },
    {
      /* Finance (10 Dec 2026): what each bill is for, from its lines: the project, then the unit. */
      key: 'tags', label: 'Project / unit', width: '180px',
      render: (r) => (projectUnit(r) || '—'),
      getValue: (r) => projectUnit(r),
    },
    { key: 'date', label: 'Date', render: (r) => fmtDateOrDash(r.invoiceDate), getValue: (r) => r.invoiceDate, filterCounts: facets?.date, filterType: 'date', exportFormat: 'date' },
    { key: 'due', label: 'Due', render: (r) => fmtDateOrDash(r.dueDate), getValue: (r) => r.dueDate, exportFormat: 'date' },
    {
      key: 'total', label: 'Total', align: 'right', render: (r) => fmtSen(r.totalSen),
      getValue: (r) => r.totalSen, exportValue: (r) => r.totalSen / 100, exportFormat: 'money',
    },
    {
      key: 'outstanding', label: 'Outstanding', align: 'right',
      render: (r) => <span style={{ fontWeight: r.outstandingSen > 0 ? 700 : 400 }}>{fmtSen(r.outstandingSen)}</span>,
      getValue: (r) => r.outstandingSen, exportValue: (r) => r.outstandingSen / 100, exportFormat: 'money',
    },
    {
      /* A bill can be posted as a document while no journal carries it (Conts: item groups without a ledger account).
         The Supplier ledger and Creditor ageing then show nothing for it, so the status says so beside "Posted". */
      key: 'status', label: 'Status',
      render: (r) => (
        <span style={{ fontSize: 'var(--fs-11)' }}>
          {humaniseStatusKey(r.status)}
          {r.inLedger === false && <span title={NOT_IN_LEDGER_WHY[r.notInLedgerReason ?? 'no_journal']} style={{ color: 'var(--c-orange)', fontWeight: 600 }}> · {notInLedgerLabel(r)}</span>}
        </span>
      ),
      getValue: (r) => r.status, exportValue: (r) => (r.inLedger === false ? `${humaniseStatusKey(r.status)} - ${notInLedgerLabel(r)}` : humaniseStatusKey(r.status)),
      filterCounts: facets?.status,
    },
  ], [facets]);

  const formTitle = form?.fromRequest?.request.second
    ? `New AP invoice — the other half of ${form.fromRequest.request.requestNo}, beside ${form.fromRequest.request.second.invoiceNumber}`
    : form?.fromRequest
    ? `New AP invoice — from ${form.fromRequest.request.requestNo}${form.fromRequest.of > 1 ? ` (${form.fromRequest.n} of ${form.fromRequest.of})` : ''}`
    : form?.mode === 'edit'
    ? `Edit ${form.invoiceNumber ?? 'AP invoice'}`
    : form?.mode === 'copy' ? `New AP invoice — copied from ${form.invoiceNumber ?? 'a bill'}` : 'New AP invoice — a supplier bill not for stock';

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Finance"
        title="Supplier bills"
        actions={canCreate ? (
          <span style={{ display: 'inline-flex', gap: 'var(--space-4)', alignItems: 'center' }}>
            {/* The supplier bills booked more than once (ported from Houzs). */}
            <button type="button" onClick={() => navigate('/scm/ap-invoices/duplicates')} style={linkBtn}>
              <Copy {...ICON} /> Duplicate bills
            </button>
            {/* The pile: many supplier bills at once, read and split one AP
                invoice each (owner 2026-09-08: scan bill 的按钮可以直接做在
                + new ap invoice 附近吗). */}
            <button type="button" onClick={() => navigate('/scm/ap-invoices/scan')} style={linkBtn}>
              <Camera {...ICON} /> Scan bills
            </button>
            <button type="button" onClick={openNew} style={linkBtn}>
              <Plus {...ICON} /> New AP invoice
            </button>
          </span>
        ) : undefined}
      />

      {reading && <div role="status" style={{ color: 'var(--c-orange)', fontWeight: 600 }}>{reading}</div>}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.cardTitle}>Supplier bills: both kinds</h2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {([['ALL', 'All'], ['API', 'AP invoices'], ['PI', 'Purchase invoices']] as const).map(([v, label]) => (
              <button key={v} type="button" style={chip(kind === v)} onClick={() => { setKind(v); setPage(0); }}>{label}</button>
            ))}
            <div style={{ minWidth: 260 }}>
              <SearchCombo options={supplierOptions} value={supplierFilter} onChange={(next) => { setSupplierFilter(next); setPage(0); }}
                className={styles.fieldInput} aria-label="Filter by supplier" placeholder="All suppliers" />
            </div>
            <Button variant="secondary" size="sm" onClick={() => void printListing()} disabled={total === 0 || isPrintingListing}>
              <Printer {...ICON} /> {isPrintingListing ? 'Preparing…' : 'Print listing'}
            </Button>
          </div>
        </div>
        <div className={styles.cardBody} style={{ overflowX: 'auto' }}>
          {/* A refused or failed read says so — an empty sentence over a 403 hid
             docs/bugs/0648 for an afternoon. */}
          <DataTable<ApListRow>
            tableId="ap-invoices"
            exportName="ap-invoices"
            exportLines={{
              fetchRows: () => fetchAllApInvoices(listFilters),
              linesOf: () => [],
              sheetName: 'AP Invoices',
              onError: (e) => void notify({ title: 'Export failed', body: e.message, tone: 'error' }),
            }}
            columns={apColumns}
            rows={listQ.data ? rows : null}
            loading={listQ.isLoading || searchTransition.isSearching}
            error={listQ.isError ? `The list could not be loaded — ${listQ.error instanceof Error ? listQ.error.message : 'something went wrong.'}` : null}
            emptyLabel={isFiltered
              ? 'No supplier bills match this filter. Pick another supplier or kind.'
              : 'No supplier bills yet. A purchase invoice shows here once it is posted on the Procurement side; raise an AP invoice for a bill that is not for stock.'}
            search={{
              value: search,
              onChange: (next) => { setSearch(next); setPage(0); },
              placeholder: 'Search no, supplier, ref, description…',
              debounceMs: 0,
              searching: searchTransition.isSearching,
              countPending: listQ.isLoading || listQ.isPlaceholderData || listQ.isError || searchTransition.resultsAreStale,
              scope: 'server',
              totalRecords: total,
            }}
            onColFiltersChange={onColFiltersChange}
            getRowKey={(r) => `${r.kind}-${r.id}`}
            /* Double-click opens it (chew, 19 Nov 2026): a purchase invoice on its own page, an AP invoice in its pop-out. */
            onRowDoubleClick={(r) => (r.kind === 'PI' ? navigate(`/scm/purchase-invoices/${r.id}`) : setDetailId(r.id))}
            getRowClassName={(r) => cancelledRowClass(r.status)}
            getRowStyle={(r) => (r.status === 'CANCELLED' ? { opacity: 0.55 } : undefined)}
          />
          {!searchTransition.resultsAreStale && (
            <ListPager page={page} pageSize={pageSize} total={total} onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); setPage(0); }} />
          )}
        </div>
      </section>

      {/* The bill, popped out over the list (owner: 我希望是 pop out 出来). */}
      {detailId && detail && (
        <Modal
          title={`${detail.invoice.invoice_number} · ${detail.supplier?.name ?? '—'}`}
          onClose={closeDetail}
          ariaLabel={`AP invoice ${detail.invoice.invoice_number}`}
          actions={(
            <>
              <span style={soft}>{humaniseStatusKey(detail.invoice.status)}</span>
              <DocumentHistoryButton doc="AP_INVOICE" id={detail.invoice.id} label={detail.invoice.invoice_number} record={detail.invoice} />
              {canCreate && byHand && detail.invoice.status !== 'CANCELLED' && (
                <Button variant="secondary" size="sm" onClick={() => openEdit(detail)}>Edit</Button>
              )}
              {canCreate && byHand && (
                <Button variant="secondary" size="sm" onClick={() => openCopy(detail)}>Copy</Button>
              )}
              {canPost && detail.invoice.status === 'DRAFT' && (
                <Button variant="primary" size="sm" onClick={() => void onPost(detail.invoice.id, detail.invoice.invoice_number)} disabled={post.isPending}>
                  {post.isPending ? 'Posting…' : 'Post'}
                </Button>
              )}
              {canCancel && byHand && detail.invoice.status !== 'CANCELLED' && Number(detail.invoice.paid_sen) === 0 && (
                <Button variant="ghost" size="sm" onClick={() => void onCancel(detail.invoice.id, detail.invoice.invoice_number, detail.invoice.status !== 'DRAFT')} disabled={cancel.isPending}>
                  Cancel bill
                </Button>
              )}
            </>
          )}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 'var(--space-3)', fontSize: 'var(--fs-13)' }}>
            <Meta label="Supplier" value={<span><span style={mono}>{detail.supplier?.code ?? ''}</span> {detail.supplier?.name ?? '—'}</span>} />
            <Meta label="Supplier's invoice no." value={detail.invoice.provisional
              ? <span style={{ color: 'var(--c-orange)', fontWeight: 600 }}>Quotation — no formal invoice yet</span>
              : (detail.invoice.supplier_invoice_ref ?? '—')} />
            <Meta label="Invoice date" value={fmtDateOrDash(detail.invoice.invoice_date)} />
            <Meta label="Due date" value={fmtDateOrDash(detail.invoice.due_date)} />
            {/* What the bill is for (finance, 15 Dec 2026), from its lines, as the list's Project / unit column. */}
            <Meta label="Project / unit" value={[...(detail.projects ?? []), ...(detail.units ?? [])].join(', ') || '—'} />
            <Meta label="Description" value={detail.invoice.notes ?? '—'} />
            {(detail.requests ?? []).length > 0 && (
              <Meta label="Payment requests" value={(detail.requests ?? []).map((q) => (
                <span key={q.id} style={{ display: 'block' }}>
                  <span style={mono}>{q.requestNo}</span>
                  <span style={soft}> · {q.type === 'DEPOSIT' ? 'deposit' : q.balance ? 'balance' : 'payment'} · {humaniseStatusKey(q.status)} · {fmtSen(q.amountSen)}</span>
                </span>
              ))} />
            )}
          </div>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 'var(--fs-13)' }}>
            <thead>
              <tr>
                <th style={{ ...th, width: 36 }}>#</th>
                <th style={th}>Account</th>
                <th style={th}>Description</th>
                <th style={th}>Project / unit</th>
                <th style={{ ...th, textAlign: 'right' }}>Amount</th>
                <th style={th} aria-label="Files" />
              </tr>
            </thead>
            <tbody>
              {detail.lines.map((l) => (
                <tr key={l.id}>
                  <td style={{ ...td, ...mono, color: 'var(--fg-muted)' }}>{l.line_no}</td>
                  <td style={td}><span style={mono}>{l.debit_account_code}</span>{accountName(l.debit_account_code) ? <span style={soft}> · {accountName(l.debit_account_code)}</span> : null}</td>
                  <td style={td}>{l.description ?? '—'}</td>
                  <td style={td}>
                    {l.project_name && <span style={{ display: 'block' }}>{l.project_name}</span>}
                    {l.unit_id ? <span style={{ display: 'block' }}>{l.unit_label ?? <UnitName id={l.unit_id} />}</span> : null}
                    {!l.project_name && !l.unit_id && '—'}
                  </td>
                  <td style={{ ...td, ...right }}>{fmtSen(l.amount_sen)}</td>
                  <td style={{ ...td, ...right }}><LineFilesButton docType="ap_invoice" docId={detail.invoice.id} lineId={l.id} canEdit={canCreate && detail.invoice.status !== 'CANCELLED'} /></td>
                </tr>
              ))}
              <tr style={{ borderTop: '1px solid var(--border-weak, #e3e1da)' }}>
                <td colSpan={4} style={{ ...td, fontWeight: 600 }}>Total · paid {fmtSen(detail.invoice.paid_sen)}</td>
                <td style={{ ...td, ...right, fontWeight: 700 }}>{fmtSen(detail.invoice.total_sen)}</td>
                <td style={td} />
              </tr>
            </tbody>
          </table>
          <ApInvoicePaymentsCard payments={detail.payments ?? []} paidSen={Number(detail.invoice.paid_sen)} byUnit={!byHand} />
          <ApInvoiceFilesCard invoiceId={detail.invoice.id} canWrite={canCreate}
            locked={detail.invoice.status !== 'DRAFT' && detail.invoice.status !== 'CANCELLED'}
            closed={detail.invoice.status === 'CANCELLED'} />
        </Modal>
      )}

      {form && (
        <Modal title={formTitle} onClose={() => { setForm(null); setRequestQueue([]); }} ariaLabel={formTitle}>
          {form.fromRequest?.request.type === 'PAYMENT' && !form.fromRequest.request.second && (
            <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap', marginBottom: 'var(--space-3)', fontSize: 'var(--fs-13)' }}>
              <span style={{ marginRight: 'auto' }}>{(form.fromRequest.request.files ?? []).length > 1 ? `This request has ${form.fromRequest.request.files!.length} files. ` : ''}How many invoices is it?</span>
              <Button size="sm" variant={form.split ? 'secondary' : 'primary'} aria-pressed={!form.split} onClick={() => setForm({ ...form, split: undefined })}>One AP invoice</Button>
              <Button size="sm" variant={form.split ? 'primary' : 'secondary'} aria-pressed={!!form.split} onClick={() => { if (!form.split) void splitForm(); }}>Split into 2</Button>
            </div>
          )}
          {form.split === 'reading' && <div role="status" style={{ color: 'var(--c-orange)' }}>Getting the two invoices ready…</div>}
          {form.split && form.split !== 'reading' && form.fromRequest && (
            <SplitApInvoiceForm key={`split-${form.fromRequest.request.id}`} requestId={form.fromRequest.request.id} supplierId={form.initial.supplierId}
              supplierFixed={!!form.fromRequest.request.second && !!form.initial.supplierId}
              halves={form.split} files={form.fromRequest.request.files ?? []}
              askedSen={form.fromRequest.request.second?.askedSen ?? form.fromRequest.request.lines.reduce((n, l) => n + l.amountSen, 0)}
              alreadySen={form.fromRequest.request.second?.totalSen ?? 0}
              suppliers={suppliersQ.data ?? []} suppliersLoading={suppliersQ.isLoading} lineAccounts={lineAccounts}
              saving={create.isPending} onSubmit={submitSplit} onCancel={() => { setForm(null); setRequestQueue([]); }} />
          )}
          {!form.split && <ApInvoiceForm
            key={`${form.mode}-${form.invoiceId ?? 'new'}${form.scan ? '-scan' : ''}${form.fromRequest ? `-${form.fromRequest.request.id}` : ''}`}
            mode={form.mode}
            initial={form.initial}
            initialFiles={form.scan?.files}
            initialNote={form.scan?.note}
            suppliers={suppliersQ.data ?? []}
            suppliersLoading={suppliersQ.isLoading}
            lineAccounts={lineAccounts}
            posted={form.posted}
            paidSen={form.paidSen}
            saving={create.isPending || update.isPending || uploadFile.isPending}
            onSubmit={submitForm}
            onCancel={() => { setForm(null); setRequestQueue([]); }}
          />}
        </Modal>
      )}
    </div>
  );
};

/* ── Payments card (finance, 21 Dec 2026): the payment vouchers that pay this bill, each opening the voucher itself. */
/* byUnit: what owners are owed for a month, paid unit by unit with Paid on the Unit report (chew, 23 Dec 2026). */
export const ApInvoicePaymentsCard = ({ payments, paidSen, byUnit = false }: { payments: ApInvoicePayment[]; paidSen: number; byUnit?: boolean }) => (
  <section className={styles.card} aria-label="Payments">
    <div className={styles.cardHeader}>
      <h2 className={styles.cardTitle}>Payments</h2>
      <span style={soft}>
        {payments.length === 0 ? 'Not paid yet' : `${payments.length} voucher${payments.length === 1 ? '' : 's'} · paid ${fmtSen(paidSen)}`}
      </span>
    </div>
    <div className={styles.cardBody}>
      {payments.length === 0 ? (
        <p style={{ ...soft, margin: 0 }}>No payment voucher pays this bill yet.{byUnit && ' Tick the units on the Unit report and press Paid there.'}</p>
      ) : (
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 'var(--fs-13)' }}>
          <thead>
            <tr>
              <th style={th}>Voucher</th>
              <th style={th}>Date</th>
              <th style={th}>Status</th>
              <th style={{ ...th, textAlign: 'right' }}>Paid on this bill</th>
              <th style={th} aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id}>
                <td style={{ ...td, ...mono }}>
                  {p.pvNumber}
                  {p.voucherTotalSen !== p.amountSen && <span style={{ ...soft, display: 'block' }}>voucher total {fmtSen(p.voucherTotalSen)}</span>}
                </td>
                <td style={td}>{fmtDateOrDash(p.voucherDate)}</td>
                <td style={td}>{humaniseStatusKey(p.status)}</td>
                <td style={{ ...td, ...right }}>{fmtSen(p.amountSen)}</td>
                <td style={{ ...td, textAlign: 'right' }}>
                  <Link to={`/scm/payment-vouchers/${encodeURIComponent(p.id)}`} aria-label={`View payment voucher ${p.pvNumber}`}
                    style={{ color: 'var(--c-orange)', fontWeight: 600 }}>View</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  </section>
);

/* ── Files card — the supplier's bill behind this AP invoice (mig
   20260906T2100): the voucher's DocFilesCard bound to this document's hooks
   and rule — a POSTED bill keeps its files (no check layer; the ledger is its
   lock) but still takes a late scan, a CANCELLED one takes no more. */
const ApInvoiceFilesCard = ({ invoiceId, canWrite, locked, closed }: { invoiceId: string; canWrite: boolean; locked: boolean; closed: boolean }) => {
  const filesQ = useApInvoiceFiles(invoiceId);
  const upload = useUploadApInvoiceFile();
  const remove = useDeleteApInvoiceFile();
  const reorder = useReorderApInvoiceFiles();
  return (
    <DocFilesCard
      files={filesQ.data?.files ?? []}
      canWrite={canWrite} locked={locked} closed={closed}
      lockedNote=" · locked with the posted bill"
      emptyNote="No files yet. A bill scanned on the New form attaches its pages here by itself; use Attach file for anything else."
      removeBody="The stored file is deleted with its row. A posted bill refuses this — evidence locks with the document."
      attachAriaLabel="Attach bill files"
      uploading={upload.isPending} removing={remove.isPending}
      onUpload={(file) => upload.mutateAsync({ invoiceId, file })}
      onRemove={(fileId) => remove.mutateAsync({ invoiceId, fileId })}
      reordering={reorder.isPending}
      onReorder={(fileIds) => reorder.mutateAsync({ invoiceId, fileIds })}
      openUrl={(fileId) => fetchApInvoiceFileBlobUrl(invoiceId, fileId)}
    />
  );
};
