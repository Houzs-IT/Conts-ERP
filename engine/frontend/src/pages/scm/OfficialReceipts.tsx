// ----------------------------------------------------------------------------
// OfficialReceipts — /scm/official-receipts, the OR book (GL redesign item 9b).
// Every customer payment's OFFICIAL RECEIPT document lives here: the drafts
// waiting for their money to be confirmed and the formal run per channel.
// Distinct from /scm/receipts (这个月收了什么钱 money-in list) — that page is
// about the ledger, this one is about the paper. Buttons per row — Print
// (DRAFT prints with the watermark) and, on a draft, Confirm received —
// finance's alone (scm.payment_voucher.post; SOP 4.2/4.5, 29 Oct 2026): the
// salesperson records the payment, finance checks the bank statement, picks
// the bank the money landed in (the default bank first) and confirms. Only
// then is the money received: the receipt goes formal, the payment posts and
// the project limit counts it. Waiting for confirmation lists the drafts.
//
// Opens on THIS MONTH (owner 2026-09-16: or 我如何查看 amount 是对的): every
// receipt whose payment day falls in it, oldest first, a total under the
// list, and the month's CHECK above it — the customer payments that arrived
// against the receipts, the difference, and every row behind a difference (a
// payment with no receipt, a receipt whose amount is not its payment's, a
// receipt whose payment is gone). "Any month" is the newest 100, as before.
// ----------------------------------------------------------------------------
import { useEffect, useMemo, useState } from 'react';
import { isMonthOrEmpty, oneOf, useListMemory } from '../../hooks/useListMemory';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { fmtSen, fmtDateOrDash } from '../../vendor/shared/format';
import { PageHeader } from '../../components/Layout';
import { PAYMENT_METHOD_CODES, PAYMENT_METHOD_DEFAULT_LABELS } from '../../vendor/scm/lib/payment-methods';
import { humaniseStatusKey } from '../../vendor/scm/lib/status-pill';
import { DataTable, type Column } from '../../components/DataTable';
import { generateReceiptPdf, type ReceiptPdfData } from '../../vendor/scm/lib/receipt-pdf';
import { PrintPreviewModal } from '../../components/scm/PrintPreviewModal';
import { Modal } from '../../vendor/scm/components/Modal';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { DocAttachments } from '../../components/doc-attachments/DocAttachments';
import { useAuth } from '../../auth/AuthContext';
import { useChooseBank } from '../../conts/ClaimsParts';
import { useChoice } from '../../vendor/scm/components/ChoiceDialog';
import { receiptStatusWords } from '../../conts/customerMoneyWords';
import { SetItNow } from '../../conts/SetItNow';
import { userErrorText } from '../../lib/error-sentences';
import { issuedText, type IssuedInvoice } from '../../lib/renovation/autoBill';
import { RENO_TOUCHED_KEYS } from '../../lib/renovation/api';
import { FINANCE_TODO_KEY } from '../../conts/financeTodoQueries';

type ReceiptRow = ReceiptPdfData & {
  id: number;
  payment_source: string;
  payment_id: string;
  channel_account_code: string | null;
  created_at: string;
  /** The instalment invoice a renovation receipt is for (migration 0358); null = the order alone. */
  sales_invoice_id?: string | null;
  invoice_no?: string | null;
};

/** A renovation payment ahead of its invoice (spec 7.6): the next instalment, at the amount the bill route expects. */
type BillNext = { soDocNo: string; instalmentId: string; seq: number; label: string; amountSen: number; receivedSen: number; billedSen: number };
/** What the confirm answers: the receipt number, what posted (or why not), and the renovation instalments the system
    invoiced because this money completed them. `invoicesFollow`: that was not finished yet when it answered. */
type ConfirmResult = {
  ok: boolean; orNumber: string; already?: boolean; posting?: { status: string; jeNo?: string; reason?: string }; billNext?: BillNext;
  invoices?: IssuedInvoice[]; invoicesFollow?: boolean;
};
type BillAnswer = { kind: string; invoiceNumber?: string; amountSen: number; posting?: { status: string; reason?: string } };
type ConfirmBanks = { defaultCode: string; banks: Array<{ code: string; name: string }> };

/** The confirm's answer in one sentence for the dialog. */
export const confirmedSentence = (r: ConfirmResult): string => {
  const p = r.posting;
  const posted = !p ? ''
    : p.status === 'posted' || p.status === 'already_posted' ? ` Posted to the ledger as ${p.jeNo ?? 'a journal entry'}.`
    : ` Not posted yet (${p.reason ?? p.status.replace(/_/g, ' ')}) — the Self-check card lists it.`;
  const follows = r.invoicesFollow ? 'The system is still checking which instalments this completes: any invoice it issues shows on the order in a minute.' : '';
  return [`Receipt ${r.orNumber} issued.${posted}`, issuedText(r.invoices ?? []), follows].filter(Boolean).join(' ');
};

export type ReceiptsCheck = {
  month: string;
  payments: { count: number; totalSen: number };
  receipts: { count: number; totalSen: number };
  diffSen: number;
  missing: Array<{ source: string; paymentId: string; docNo: string | null; paidAt: string; method: string; amountSen: number }>;
  mismatched: Array<{ orNumber: string; source: string; paymentId: string; docNo: string | null; paidAt: string; receiptSen: number; paymentSen: number }>;
  orphans: Array<{ orNumber: string; docNo: string | null; paidAt: string; amountSen: number }>;
};

/** Today's month in Malaysia, the way the payment rows are dated. */
export const mytMonth = (): string => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7);
/** "2026-06" → "06/2026". */
export const monthWord = (m: string): string => (/^\d{4}-\d{2}$/.test(m) ? `${m.slice(5)}/${m.slice(0, 4)}` : m);

const methodLabel = (m: string | null): string => {
  const code = PAYMENT_METHOD_CODES.find((c) => c === m);
  return code ? PAYMENT_METHOD_DEFAULT_LABELS[code] : m ? humaniseStatusKey(m) : '—';
};
const soft: React.CSSProperties = { fontSize: 'var(--fs-13)', color: 'var(--text-soft, #8a8578)' };
const good = 'var(--c-secondary-a, #2F5D4F)';
const bad = 'var(--c-festive-b, #B8331F)';
const btn = (primary?: boolean, disabled?: boolean): React.CSSProperties => ({
  padding: '4px 10px',
  border: '1px solid var(--c-line, rgba(34,31,32,0.2))',
  borderRadius: 'var(--radius-sm, 6px)',
  background: primary ? 'var(--c-ink)' : 'var(--c-cream)',
  color: primary ? 'var(--c-cream)' : 'var(--c-ink)',
  fontSize: 'var(--fs-13)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  opacity: disabled ? 0.5 : 1,
});

export const OfficialReceipts = () => {
  const qc = useQueryClient();
  const { can } = useAuth();
  /* Confirming money is finance's (SOP 4.2): the salesperson records, finance checks the bank. */
  const canConfirm = can('scm.payment_voucher.post');
  const chooseBank = useChooseBank();
  const choose = useChoice();
  const notify = useNotify();
  /* ?status=DRAFT (Finance's To do: payments to confirm) opens on the drafts of any month. */
  const [searchParams, setSearchParams] = useSearchParams();
  /* ?receipt=<id>&month= (a receipt's link on the bank reconciliation): that receipt alone, whatever the list showed
     last, and the list's own filters stay as they were left. */
  const onlyId = /^\d+$/.test(searchParams.get('receipt') ?? '') ? Number(searchParams.get('receipt')) : null;
  const askedDrafts = searchParams.get('status') === 'DRAFT';
  const [listStatus, setStatus] = useListMemory<'' | 'DRAFT' | 'FORMAL'>('official-receipts', 'status', askedDrafts ? 'DRAFT' : '', oneOf('', 'DRAFT', 'FORMAL'));
  /* '' = any month: the newest 100 receipts. */
  const [listMonth, setMonth] = useListMemory<string>('official-receipts', 'month', askedDrafts ? '' : mytMonth(), isMonthOrEmpty);
  /* The To do link opens on the drafts of any month, whatever the list showed last. */
  useEffect(() => { if (askedDrafts) { setStatus('DRAFT'); setMonth(''); } }, [askedDrafts, setStatus, setMonth]);
  const askedMonth = searchParams.get('month') ?? '';
  const status = onlyId === null ? listStatus : '';
  const month = onlyId === null ? listMonth : isMonthOrEmpty(askedMonth) ? askedMonth : '';
  const [filesFor, setFilesFor] = useState<ReceiptRow | null>(null);
  /* Print opens the app's one Print preview, as every other document does (owner, 3 Nov 2026). */
  const [printFor, setPrintFor] = useState<ReceiptRow | null>(null);
  const listPath = `/accounting/receipts${[status ? `status=${status}` : '', month ? `month=${month}` : ''].filter(Boolean).map((p, i) => (i === 0 ? `?${p}` : `&${p}`)).join('')}`;
  const q = useQuery({
    queryKey: ['official-receipts', status, month],
    queryFn: () => authedFetch<{ receipts: ReceiptRow[] }>(listPath),
    staleTime: 15_000,
  });
  const check = useQuery({
    queryKey: ['official-receipts-check', month],
    queryFn: () => authedFetch<ReceiptsCheck>(`/accounting/receipts/check?month=${encodeURIComponent(month)}`),
    enabled: Boolean(month) && onlyId === null,
    staleTime: 15_000,
  });
  const banks = useQuery({
    queryKey: ['official-receipts-banks'],
    queryFn: () => authedFetch<ConfirmBanks>('/accounting/receipts/banks'),
    enabled: canConfirm,
    staleTime: 60_000,
  });
  const formalise = useMutation({
    mutationFn: (v: { id: number; accountCode: string }) =>
      authedFetch<ConfirmResult>(`/accounting/receipts/${v.id}/formalise`, { method: 'POST', body: JSON.stringify({ accountCode: v.accountCode }) }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['official-receipts'] });
      void qc.invalidateQueries({ queryKey: ['official-receipts-check'] });
      if (r.invoices?.length || r.invoicesFollow) {
        for (const k of RENO_TOUCHED_KEYS) void qc.invalidateQueries({ queryKey: [k] });
        void qc.invalidateQueries({ queryKey: FINANCE_TODO_KEY });
      }
      /* Only to someone who may also bill (the bill route's permission). */
      if (r.billNext && can('scm.renovation.bill')) void offerNextInstalment(r, r.billNext);
      else void notify({ title: 'Payment confirmed', body: confirmedSentence(r) });
    },
  });
  /* More confirmed than invoiced on a renovation contract: bill the next instalment now (the renovation bill route,
     at the amount offered — it refuses if a VO moved it meanwhile), or later from the contract. */
  const offerNextInstalment = async (r: ConfirmResult, b: BillNext) => {
    const pick = await choose({
      title: 'Payment confirmed',
      body: `${confirmedSentence(r)} ${b.soDocNo} has ${fmtSen(b.receivedSen)} confirmed against ${fmtSen(b.billedSen)} invoiced. Bill ${b.label} (instalment ${b.seq}) for ${fmtSen(b.amountSen)}?`,
      options: [{ value: 'now', label: 'Bill the next instalment now' }, { value: 'later', label: 'Later' }],
      cancelLabel: 'Close',
    });
    if (pick !== 'now') return;
    try {
      const bill = await authedFetch<BillAnswer>(
        `/renovation/sales-orders/${encodeURIComponent(b.soDocNo)}/instalments/${encodeURIComponent(b.instalmentId)}/bill`,
        { method: 'POST', body: JSON.stringify({ expectedAmountSen: b.amountSen }) },
      );
      void qc.invalidateQueries({ queryKey: ['reno'] });
      const posted = !bill.posting || bill.posting.status === 'posted' || bill.posting.status === 'already_posted' ? '' : ` Its journal is not posted yet (${bill.posting.reason ?? bill.posting.status}).`;
      void notify({ title: 'Instalment billed', body: `Sales invoice ${bill.invoiceNumber ?? ''} issued for ${fmtSen(bill.amountSen)}.${posted}` });
    } catch (e) {
      void notify({ title: 'Not billed', body: userErrorText((e as { message?: string } | null)?.message, 'The instalment was not billed. Bill it from the contract.') });
    }
  };
  /* Which bank did the money land in? The default bank first. */
  const confirmReceived = async (r: ReceiptRow) => {
    const list: ConfirmBanks | undefined = banks.data ?? await qc.fetchQuery({ queryKey: ['official-receipts-banks'], queryFn: () => authedFetch<ConfirmBanks>('/accounting/receipts/banks') });
    if (!list) return;
    const ordered = [...list.banks].sort((a, b) => Number(b.code === list.defaultCode) - Number(a.code === list.defaultCode))
      .map((b) => (b.code === list.defaultCode ? { ...b, name: `${b.name} (default)` } : b));
    const code = await chooseBank(ordered, `${fmtSen(r.amount_sen)} on ${r.doc_no ?? r.or_number} — received in which bank?`);
    if (!code) return;
    formalise.mutate({ id: r.id, accountCode: code });
  };
  const rows = useMemo(() => (q.data?.receipts ?? []).filter((r) => onlyId === null || r.id === onlyId), [q.data, onlyId]);
  /* The rows on screen after the table's own funnels: the total adds up THOSE. */
  const [shown, setShown] = useState<ReceiptRow[]>([]);
  const totalSen = shown.reduce((s, r) => s + Number(r.amount_sen), 0);
  const columns = useMemo<Column<ReceiptRow>[]>(() => [
    /* A receipt waiting for finance has no number yet; the draft code it carries (TC-DraftOR-...) is not one (W6-10). */
    { key: 'or', label: 'OR No', render: (r) => (r.status === 'FORMAL' ? <b>{r.or_number}</b> : <span className="text-ink-muted">Not issued yet</span>), getValue: (r) => r.or_number },
    {
      key: 'status', label: 'Status',
      /* The words Money received uses for the same payment (conts/customerMoneyWords.ts). */
      render: (r) => <span style={{ color: r.status === 'FORMAL' ? 'var(--c-good, #2f5d4f)' : undefined }}>{receiptStatusWords(r.status)}</span>,
      getValue: (r) => receiptStatusWords(r.status),
    },
    { key: 'paid', label: 'Paid', render: (r) => fmtDateOrDash(r.paid_at), getValue: (r) => r.paid_at, exportFormat: 'date' },
    { key: 'document', label: 'Document', render: (r) => r.doc_no ?? '—', getValue: (r) => r.doc_no ?? '' },
    { key: 'invoice', label: 'Invoice', render: (r) => r.invoice_no ?? '—', getValue: (r) => r.invoice_no ?? '' },
    { key: 'customer', label: 'Customer', render: (r) => r.customer_name ?? '—', getValue: (r) => r.customer_name ?? '' },
    { key: 'method', label: 'Method', render: (r) => methodLabel(r.method), getValue: (r) => r.method ?? '' },
    {
      key: 'amount', label: 'Amount', align: 'right', render: (r) => fmtSen(r.amount_sen),
      getValue: (r) => Number(r.amount_sen), exportValue: (r) => Number(r.amount_sen) / 100, exportFormat: 'money',
    },
    {
      key: 'actions', label: '', exportLabel: 'Actions', disableFilter: true,
      render: (r) => (
        <span style={{ whiteSpace: 'nowrap' }}>
          <button type="button" style={btn()} onClick={() => setPrintFor(r)}>Print</button>{' '}
          <button type="button" style={btn()} onClick={() => setFilesFor(r)}>Files</button>{' '}
          {r.status !== 'FORMAL' && canConfirm && (
            <button type="button" style={btn(true, formalise.isPending)} disabled={formalise.isPending}
              onClick={() => { void confirmReceived(r); }}>
              Confirm received
            </button>
          )}
        </span>
      ),
    },
  ], [formalise, canConfirm, banks.data]);
  const c = check.data;
  const clean = c != null && c.diffSen === 0 && c.missing.length === 0 && c.mismatched.length === 0 && c.orphans.length === 0;

  return (
    <div className="space-y-3">
      {printFor && (
        <PrintPreviewModal open onClose={() => setPrintFor(null)} docTitle="Official Receipt" docNo={printFor.or_number}
          rows={[
            { label: 'Customer', value: printFor.customer_name ?? '-' },
            { label: 'Document', value: printFor.doc_no ?? '-' },
            ...(printFor.invoice_no ? [{ label: 'Invoice', value: printFor.invoice_no }] : []),
            { label: 'Paid', value: fmtDateOrDash(printFor.paid_at) },
            { label: 'Amount', value: fmtSen(printFor.amount_sen) },
          ]}
          onViewPdf={() => generateReceiptPdf(printFor, { action: 'preview' })}
          onPrint={async () => { await generateReceiptPdf(printFor, { action: 'print' }); setPrintFor(null); }}
          onDownload={async () => { await generateReceiptPdf(printFor, { action: 'save' }); setPrintFor(null); }} />
      )}
      <PageHeader eyebrow="Finance" title="Official receipts" />
      {onlyId !== null && (
        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap', fontSize: 'var(--fs-13)' }}>
          <span>Showing one receipt{rows[0] ? <>: <b>{rows[0].or_number}</b></> : ''}</span>
          <button type="button" className="max-sm:min-h-11" style={btn()} onClick={() => setSearchParams({}, { replace: true })}>Show all receipts</button>
        </div>
      )}
      {onlyId === null && <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
        {([['', 'All'], ['DRAFT', 'Waiting for finance to confirm'], ['FORMAL', 'Confirmed']] as const).map(([v, label]) => (
          <button key={v || 'all'} type="button" className="max-sm:min-h-11" style={btn(status === v)} onClick={() => setStatus(v)}>{label}</button>
        ))}
        <input type="month" value={month} aria-label="Receipts month" onChange={(e) => setMonth(e.target.value)} className="max-sm:min-h-11"
          style={{ fontSize: 'var(--fs-13)', padding: '4px 10px', border: '1px solid var(--input-border-soft)', borderRadius: 'var(--radius-sm, 6px)', background: 'var(--input-bg-muted)', color: 'var(--input-fg)' }} />
        {month
          ? <button type="button" className="max-sm:min-h-11" style={btn()} onClick={() => setMonth('')}>Any month</button>
          : <button type="button" className="max-sm:min-h-11" style={btn()} onClick={() => setMonth(mytMonth())}>This month</button>}
        <span style={soft}>Cash and transfers: finance checks the bank statement, then Confirm received. Card payments are confirmed by merchant reconciliation.</span>
      </div>}

      {month && onlyId === null && (
        <section aria-label="Receipts check" data-testid="receipts-check"
          style={{ padding: '10px 14px', border: `1px solid ${check.isError ? bad : clean ? good : c ? bad : 'var(--c-line, rgba(34,31,32,0.18))'}`, borderRadius: 10, fontSize: 'var(--fs-13)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {check.isLoading && <span style={soft}>Checking {monthWord(month)}…</span>}
          {check.isError && <span style={{ color: bad }}>The check for {monthWord(month)} did not load.</span>}
          {c && (
            <>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'baseline' }}>
                <b>{monthWord(month)}</b>
                <span>Customer payments {fmtSen(c.payments.totalSen)} ({c.payments.count})</span>
                <span>Receipts {fmtSen(c.receipts.totalSen)} ({c.receipts.count})</span>
                <span style={{ fontWeight: 700, color: clean ? good : bad }}>Difference {fmtSen(c.diffSen)}</span>
                {clean && <span style={{ color: good }}>Every payment of the month has its receipt, for its own amount.</span>}
              </div>
              {c.missing.length > 0 && (
                <div>
                  <b style={{ color: bad }}>Payments without a receipt ({c.missing.length})</b>
                  <ul style={{ margin: '2px 0 0 18px', padding: 0 }}>
                    {c.missing.map((p) => <li key={`${p.source}:${p.paymentId}`}>{fmtDateOrDash(p.paidAt)} · {p.docNo ?? p.paymentId} · {p.method} · {fmtSen(p.amountSen)}</li>)}
                  </ul>
                </div>
              )}
              {c.mismatched.length > 0 && (
                <div>
                  <b style={{ color: bad }}>Receipts whose amount is not the payment's ({c.mismatched.length})</b>
                  <ul style={{ margin: '2px 0 0 18px', padding: 0 }}>
                    {c.mismatched.map((m) => <li key={m.orNumber}>{m.orNumber} · {m.docNo ?? m.paymentId} · receipt {fmtSen(m.receiptSen)} · payment {fmtSen(m.paymentSen)}</li>)}
                  </ul>
                </div>
              )}
              {c.orphans.length > 0 && (
                <div>
                  <b style={{ color: bad }}>Receipts whose payment is gone ({c.orphans.length})</b>
                  <ul style={{ margin: '2px 0 0 18px', padding: 0 }}>
                    {c.orphans.map((o) => <li key={o.orNumber}>{o.orNumber} · {o.docNo ?? '—'} · {fmtDateOrDash(o.paidAt)} · {fmtSen(o.amountSen)}</li>)}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {formalise.isError && (
        <div role="alert" style={{ fontSize: 'var(--fs-13)', color: 'var(--c-danger, #a33)' }}>
          {String(userErrorText((formalise.error as { message?: string } | null)?.message, 'The receipt was not confirmed.'))}{' '}
          <SetItNow err={formalise.error} />
        </div>
      )}
      <DataTable<ReceiptRow>
        /* One receipt asked for: the list's kept funnels must not hide it. */
        key={onlyId === null ? 'list' : 'one'}
        persistFilters={onlyId === null}
        tableId="official-receipts"
        exportName="official-receipts"
        exportXlsx
        columns={columns}
        rows={q.data ? rows : null}
        loading={q.isLoading}
        error={q.isError ? 'The receipts did not load.' : null}
        emptyLabel={onlyId !== null ? 'This receipt was not found. It may have been removed with its payment.' : month ? `No receipts for ${monthWord(month)}.` : 'No receipts yet — one is born with every customer payment recorded from now on.'}
        getRowKey={(r) => r.id}
        onFilteredRowsChange={setShown}
      />
      {filesFor && (
        <Modal title={`Files — ${filesFor.or_number || `Draft receipt ${filesFor.id}`}`} onClose={() => setFilesFor(null)} width="min(720px, 100%)" ariaLabel="Receipt files">
          <DocAttachments docType="official_receipt" docId={String(filesFor.id)} canEdit bare />
        </Modal>
      )}
      {shown.length > 0 && (
        <div data-testid="receipts-total"
          style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', borderTop: '2px solid var(--c-ink, #221f20)', fontWeight: 700, fontSize: 'var(--fs-13)' }}>
          <span>{shown.length} receipt{shown.length === 1 ? '' : 's'}{month ? ` in ${monthWord(month)}` : ''}{status ? ` (${status === 'FORMAL' ? 'confirmed' : 'waiting for finance to confirm'})` : ''}</span>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtSen(totalSen)}</span>
        </div>
      )}
    </div>
  );
};
