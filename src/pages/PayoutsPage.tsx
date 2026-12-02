import { useMemo, useState } from 'react';
import { Modal } from '../components/Modal';
import { Card } from '../components/Card';
import { StatusBadge } from '../components/StatusBadge';
import { SectionHead, PayoutBadge, payoutDestination, payoutStatus, type PayoutRow } from './owners/OwnerMoney';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { ConfirmDialog, type ConfirmSpec } from '../components/ConfirmDialog';
import { HistoryDrawer } from '../components/RecordHistory';
import { useToast } from '../components/Toast';
import { Select } from '../components/Select';
import { MoneyText, moneyString } from '../components/MoneyText';
import { TableSkeleton } from '../components/DataState';
import { DataTable, type Column } from '../components/DataTable';
import { useApi } from '../lib/useApi';
import { useSession } from '../lib/session';
import { api, errorMessage } from '../lib/api';
import { downloadTable, type ExportColumn } from '../lib/export';
import { runEach, skippedNote } from '../lib/bulk';
import { refreshNavCounts } from '../lib/navBadges';
import { monthLabel, plural, count, personName } from '../lib/format';
import { cx } from '../lib/design-tokens';
import { PAYOUT, bankName } from '../lib/vocabulary';
import type { PayoutState } from '../lib/types';
import { useUrlState, SearchBox, FilterSelect } from './finance/listKit';
import ApprovalBanner from '../components/ApprovalBanner';
import { isStaged, stagedToast, useApprovalsOn, type Approval, type Staged } from '../lib/approvals';
import { statusLabel } from '../lib/status';
import { StatRow, StatTile } from '../components/Metric';
import { ChoiceChips } from '../components/ChoiceChips';
import { useBanks } from '../lib/banks';

/** How the bank file splits an owner's payout into transfers, chosen at each download (chew, 13 Nov 2026;
 *  functions/api/payouts/export.ts). Every transfer goes to one account, so each grouping also splits by account. */
type Grouping = 'building' | 'owner' | 'unit';
const GROUPINGS: { value: Grouping; label: string; help: string }[] = [
  { value: 'building', label: 'Building', help: "An owner's units in the same building, paid to the same account, are one transfer. As before." },
  { value: 'owner', label: 'Owner', help: "All of an owner's units are one transfer, one for each bank account." },
  { value: 'unit', label: 'Unit', help: 'Each unit is its own transfer.' },
];

type Payout = PayoutRow;
interface Payload {
  data: Payout[]; generatedAt: string;
  total?: number; page?: number; pageSize?: number; counts?: Record<PayoutState, number>; outstanding?: number; periods?: string[];
}
const PAGE_SIZE = 100;
const SIZES = [50, 100, 200, 500];
export interface BankRow {
  units: string; ownerName: string; bankName: string | null; accountNumber: string; amount: number; payouts: number;
  /** The unit split could not be made, so the row is not safe to transfer without a look. `note` says why. */
  checkByHand: boolean; note?: string;
}
const BANK_COLS: ExportColumn[] = [
  { label: 'Units', kind: 'text' }, { label: 'Owner name', kind: 'text' }, { label: 'Bank', kind: 'text' },
  { label: 'Account number', kind: 'text' }, { label: 'Amount', kind: 'money' },
];

const FALLBACK: Payload = {
  generatedAt: '2026-09-20T02:00:00Z',
  data: [
    { id: 'PAY-1003-02', ownerName: 'Tan Boon Huat', amount: 209500, state: 'failed', method: 'IBG', bankName: 'RHBB', bankLast4: '5518', paidAt: null, failureReason: 'Account name does not match the registered owner. Confirm details with the owner.' },
    { id: 'PAY-1003-01', ownerName: 'Nur Aisyah', amount: 525600, state: 'pending', method: 'DuitNow', bankName: 'MBBB', bankLast4: '2275', paidAt: null, failureReason: null },
    { id: 'PAY-1003-03', ownerName: 'Ong Sok Cheng', amount: 441000, state: 'processing', method: 'IBG', bankName: 'PBBB', bankLast4: '0945', paidAt: null, failureReason: null },
    { id: 'PAY-0903-01', ownerName: 'Lim Chee Keong', amount: 648200, state: 'paid', method: 'IBG', bankName: 'MBBB', bankLast4: '4417', paidAt: '2026-09-03', failureReason: null },
  ],
};

/** Attention-first: failed rises to the top, paid settles to the bottom. */
const GROUP_ORDER: PayoutState[] = ['failed', 'pending', 'processing', 'paid', 'cancelled'];
const RANK: Record<PayoutState, number> = { failed: 0, pending: 1, processing: 2, paid: 3, cancelled: 4 };
type Filter = 'all' | PayoutState;

const destination = payoutDestination;

/** `embedded`: shown as the Owners list's Payouts tab (owner, 11 Oct 2026), under the Owners title. */
export default function PayoutsPage({ embedded = false }: { embedded?: boolean }) {
  const url = useUrlState();
  const { user } = useSession();
  const canAct = !!user && user.role !== 'owner';
  useBanks(canAct); // the banks' names as kept on Owners > Banks, for the list and the Excel
  const filter: Filter = (GROUP_ORDER as string[]).includes(url.get('state')) ? url.get('state') as PayoutState : 'all';
  const setFilter = (f: Filter) => url.set({ state: f === 'all' ? null : f, page: null });
  // The header and the run button speak for every payout, not for the search or month being looked at.
  const overall = useApi<Payload>('/payouts?pageSize=1');
  // No month in the address opens on the newest statement month, so the list and the bank Excel start on one
  // month (owner, 22 Oct 2026); "all" is the explicit pick of every month.
  const periodParam = url.get('period'), q = url.get('q');
  const period = periodParam === 'all' ? '' : periodParam || (overall.data?.periods?.[0] ?? '');
  const waitForMonth = !periodParam && !overall.data && overall.loading;
  const page = Math.max(1, Number(url.get('page')) || 1);
  const size = SIZES.includes(Number(url.get('size'))) ? Number(url.get('size')) : PAGE_SIZE;
  const query = new URLSearchParams({ pageSize: String(size), ...(filter !== 'all' ? { state: filter } : {}), ...(period ? { period } : {}), ...(q ? { q } : {}), ...(page > 1 ? { page: String(page) } : {}) });
  const { data, loading, error, reload } = useApi<Payload>(waitForMonth ? null : `/payouts?${query}`, FALLBACK);
  const runs = useApi<{ data: Approval[] }>('/approvals?entity=payouts');
  const toast = useToast();

  const [confirm, setConfirm] = useState<{ payout: Payout; kind: 'retry' | 'paid' } | null>(null);
  const [bulkPaid, setBulkPaid] = useState<{ rows: Payout[]; clear: () => void } | null>(null);
  // Export asks how to group the transfers first; `only` holds the ticked payouts, if any.
  const [exportAsk, setExportAsk] = useState<{ only?: Payout[] } | null>(null);
  const [grouping, setGrouping] = useState<Grouping>('building');
  const [exporting, setExporting] = useState(false);
  const [historyOf, setHistoryOf] = useState<Payout | null>(null);
  const historyButton = (r: Payout) => (
    <button type="button" onClick={() => setHistoryOf(r)} aria-label={`History of the payout to ${personName(r.ownerName)}`} title="History"
      className="w-8 h-8 flex-none grid place-items-center rounded-control border border-solid border-line bg-card text-muted-ink cursor-pointer hover:bg-muted hover:text-ink">
      <Icon name="History" size="sm" />
    </button>
  );
  const [busy, setBusy] = useState(false);
  const [runOpen, setRunOpen] = useState(false);

  const allRows = useMemo(() => data?.data ?? [], [data]);

  // Counts and the outstanding amount come from the server, so they cover every payout, not just this page.
  const counts = useMemo(() => {
    if (data?.counts) return data.counts;
    const c: Record<PayoutState, number> = { failed: 0, pending: 0, processing: 0, paid: 0, cancelled: 0 };
    allRows.forEach(r => { c[r.state] += 1; });
    return c;
  }, [allRows, data]);
  const allCount = GROUP_ORDER.reduce((n, st) => n + counts[st], 0);

  const failed = allRows.filter(r => r.state === 'failed');
  const sum = overall.data?.counts && overall.data.outstanding !== undefined ? { counts: overall.data.counts, due: overall.data.outstanding } : null;

  // The server already answers in attention order (failed, pending, processing, paid); the sample data does not.
  const visible = useMemo(() => {
    const rows = filter === 'all' ? allRows : allRows.filter(r => r.state === filter);
    return [...rows].sort((a, b) => RANK[a.state] - RANK[b.state]);
  }, [allRows, filter]);
  const total = data?.total ?? visible.length;
  const filtered = filter !== 'all' || !!periodParam || !!q;

  // The row changes only after the server has accepted the change.
  async function transition(p: Payout, kind: 'retry' | 'paid') {
    const next: PayoutState = kind === 'retry' ? 'processing' : 'paid';
    setBusy(true);
    try {
      await api.patch('/payouts', { id: p.id, state: next });
      setConfirm(null);
      reload(); overall.reload(); void refreshNavCounts();
      toast(kind === 'retry'
        ? { tone: 'success', title: 'Payout back to processing.', body: `${personName(p.ownerName)}: make the transfer at the bank, then mark it paid.` }
        : { tone: 'success', title: 'Recorded as paid.', body: `${personName(p.ownerName)}: ${moneyString(p.amount, 'exact')} recorded as transferred.` });
    } catch (e) {
      toast({ tone: 'critical', title: 'Payout was not updated.', body: errorMessage(e, 'Try again in a moment.') });
    } finally { setBusy(false); }
  }

  // One PATCH per payout, so each keeps its own role check, audit line and owner email.
  async function markAllPaid() {
    if (!bulkPaid) return;
    const rows = bulkPaid.rows;
    setBusy(true);
    const { ok, failed: left } = await runEach(rows, p => api.patch('/payouts', { id: p.id, state: 'paid' }), p => personName(p.ownerName));
    setBusy(false);
    bulkPaid.clear();
    setBulkPaid(null);
    reload(); overall.reload(); void refreshNavCounts();
    toast({
      tone: left.length ? 'warning' : 'success',
      title: ok ? `${plural(ok, 'payout')} recorded as paid.` : 'No payout was updated.',
      body: left.length ? skippedNote(left) : 'The owners were told by email and their statements moved to Paid.',
    });
  }

  /** Export: a month (or ticked payouts) is needed first, then the grouping is asked (chew, 13 Nov 2026). */
  async function askExport(only?: Payout[]) {
    if (!only && !period) {
      toast({ tone: 'warning', title: 'Pick a statement month first.', body: 'Or tick the payouts to export. All months together would add up payouts already made.' });
      return;
    }
    setGrouping('building');
    setExportAsk({ only });
  }

  /** Download keeps the dialog open and busy until the file is made, so a second click cannot make a second file
   *  (review M2). A failure leaves it open to try again. */
  async function download() {
    if (!exportAsk || exporting) return;
    setExporting(true);
    try {
      await exportBank(exportAsk.only, grouping);
      setExportAsk(null);
    } catch (e) {
      toast({ tone: 'critical', title: 'The file could not be made.', body: errorMessage(e, 'Try again in a moment.') });
    } finally {
      setExporting(false);
    }
  }

  /** The bank sheet: one row per transfer, the payouts under the filter added up by the chosen grouping, with the full
   *  account number, for making the transfers (owner, 22 Oct 2026). Its own endpoint, because the list only ever carries
   *  the last four digits and every export is audited. */
  async function exportBank(only: Payout[] | undefined, group: Grouping) {
    const params: Record<string, string> = { ...(only ? { ids: only.map(r => r.id).join(',') } : { ...(filter !== 'all' ? { state: filter } : {}), ...(period ? { period } : {}), ...(q ? { q } : {}) }), group };
    const { data: list, capped, payouts } = await api.get<{ data: BankRow[]; capped: boolean; payouts?: number }>(`/payouts/export?${new URLSearchParams(params)}`);
    // The extra column appears only when a row needs it, so an ordinary file is unchanged.
    const byHand = list.filter(r => r.checkByHand).length;
    downloadTable('xlsx', 'payouts', 'Payouts', byHand ? [...BANK_COLS, { label: 'Check by hand', kind: 'text' }] : BANK_COLS,
      list.map(r => [r.units, personName(r.ownerName), bankName(r.bankName) ?? '', r.accountNumber, r.amount, ...(byHand ? [r.checkByHand ? r.note ?? 'Check this row by hand.' : ''] : [])]));
    const safe = capped ? 'Only the first 5,000 fit in one file. Narrow the filters to get the rest.' : 'Full account numbers are in this file. Keep it safe and delete it once the transfers are made.';
    toast({ tone: capped || byHand ? 'warning' : 'success', title: `Excel file ready: ${plural(list.length, 'transfer')}, ${plural(payouts ?? list.reduce((n, r) => n + r.payouts, 0), 'payout')}.`,
      body: byHand ? `${plural(byHand, 'row')} ${byHand === 1 ? 'needs' : 'need'} checking by hand before you transfer. ${safe}` : safe });
  }

  const columns = useMemo<Column<Payout>[]>(() => [
    { key: 'owner', label: 'Owner', value: r => personName(r.ownerName), hideable: false, width: 220,
      render: r => <span className="font-medium block truncate" title={r.ownerName}>{personName(r.ownerName)}</span>,
      sub: r => <span className="font-mono text-caption">{r.ref ?? r.id}{r.period ? ` · ${monthLabel(r.period)}` : ''}</span> },
    { key: 'ref', label: 'Reference', type: 'ref', value: r => r.ref ?? r.id, hidden: true, width: 140 },
    { key: 'period', label: 'Statement month', value: r => r.period ?? null, text: r => (r.period ? monthLabel(r.period) : ''), hidden: true, width: 130 },
    { key: 'method', label: 'Method', value: r => r.method, width: 110 },
    { key: 'destination', label: 'Destination', value: r => destination(r), width: 170 },
    { key: 'amount', label: 'Amount', type: 'money', value: r => r.amount, width: 130,
      render: r => <MoneyText sen={r.amount} mode="exact" strong className="text-copy" /> },
    { key: 'status', label: 'Status', type: 'status', value: r => r.state, entity: 'payout', text: r => payoutStatus(r), width: 170,
      render: r => <PayoutBadge p={r} /> },
    { key: 'failure', label: 'Failure reason', value: r => r.failureReason, hidden: true, width: 220 },
    { key: 'action', label: 'Action', width: 170, align: 'right', noExport: true, sortable: false, filter: false,
      render: r => (
        <span className="flex justify-end items-center gap-2" onClick={e => e.stopPropagation()}>
          {r.state === 'failed' && <Button size="sm" variant="primary" onClick={() => setConfirm({ payout: r, kind: 'retry' })}>Try again</Button>}
          {r.state === 'processing' && <Button size="sm" variant="secondary" onClick={() => setConfirm({ payout: r, kind: 'paid' })}>Mark paid</Button>}
          {r.state === 'pending' && <span className="text-caption text-muted-ink">In the next run</span>}
          {r.state === 'paid' && <span className="text-caption text-faint">Settled</span>}
          {historyButton(r)}
        </span>
      ) },
  ], []); // eslint-disable-line react-hooks/exhaustive-deps

  const spec: ConfirmSpec | null = bulkPaid
    ? {
        title: `Mark ${plural(bulkPaid.rows.length, 'payout')} as paid?`,
        body: 'Only once the bank confirms each transfer left the account. Each owner statement moves to Paid and each owner is told by email.',
        meta: `${moneyString(bulkPaid.rows.reduce((n, r) => n + r.amount, 0), 'exact')} in all · processing payouts only`,
        confirmLabel: 'Mark paid', busyLabel: 'Saving...',
        onConfirm: markAllPaid,
      }
    : !confirm ? null
    : confirm.kind === 'retry'
      ? {
          title: `Try ${moneyString(confirm.payout.amount, 'exact')} to ${personName(confirm.payout.ownerName)} again?`,
          body: 'Confirm the bank details were corrected first. This moves the payout back to Processing; it does not send money. Make the transfer at the bank, then mark it paid.',
          meta: `${destination(confirm.payout)} · ${confirm.payout.method}`,
          danger: true, confirmLabel: 'Move to processing', busyLabel: 'Saving...',
          onConfirm: () => transition(confirm.payout, 'retry'),
        }
      : {
          title: `Mark ${moneyString(confirm.payout.amount, 'exact')} to ${personName(confirm.payout.ownerName)} as paid?`,
          body: 'Only once the bank confirms the transfer left the account. The owner statement moves to Paid and the owner is told by email.',
          meta: `${destination(confirm.payout)} · ${confirm.payout.method}`,
          danger: true, confirmLabel: 'Mark paid', busyLabel: 'Saving...',
          onConfirm: () => transition(confirm.payout, 'paid'),
        };

  return (
    <>
      <SectionHead embedded={embedded}
        title="Owner payouts"
        sub={sum ? `${moneyString(sum.due, 'exact')} not yet paid · ${plural(sum.counts.pending, 'payout')} waiting for a run · ${sum.counts.failed} failed` : ' '}
        primary={<Button size="sm" variant="primary" icon={<Icon name="PlayCircle" size="sm" />} onClick={() => setRunOpen(true)}
          disabled={!sum || sum.counts.pending === 0} disabledReason="No owner payouts are waiting. They appear here when owner statements are sent.">Start payout run</Button>}
      />

      <StatRow cols={3}>
        <StatTile className="col-span-2 sm:col-span-1" label="Not yet paid" value={sum ? moneyString(sum.due, 'exact') : overall.loading ? undefined : '—'} hero />
        <StatTile label="Waiting for a run" value={sum ? count(sum.counts.pending) : overall.loading ? undefined : '—'} />
        <StatTile label={statusLabel('payout', 'failed')} value={sum ? count(sum.counts.failed) : overall.loading ? undefined : '—'} tone={sum?.counts.failed ? 'critical' : undefined} />
      </StatRow>

      <ApprovalBanner items={runs.data?.data ?? []} onChanged={() => { runs.reload(); reload(); overall.reload(); void refreshNavCounts(); }} />

      {/* Failed payouts are surfaced first, with the reason and the fix. */}
      {(filter === 'all' || filter === 'failed') && failed.map(p => (
        <Card key={p.id} style={{ borderColor: 'var(--color-critical-line)' }}>
          <div className="px-5 py-[15px] flex items-center gap-4 flex-wrap">
            <div className="flex flex-col gap-1 flex-1 min-w-[220px]">
              <div className="flex items-center gap-[9px]">
                <span className="text-copy font-semibold">{personName(p.ownerName)}</span>
                <StatusBadge tone={PAYOUT.failed.tone} label={PAYOUT.failed.label} />
              </div>
              <span className="text-meta text-muted-ink text-pretty">{p.failureReason}</span>
              <span className="text-caption text-faint">{`${destination(p)} · ${p.method}`}</span>
            </div>
            <MoneyText sen={p.amount} mode="exact" strong className="text-heading" />
            <Button size="sm" variant="primary" onClick={() => setConfirm({ payout: p, kind: 'retry' })}>Try again</Button>
          </div>
        </Card>
      ))}

      <DataTable<Payout>
        id="payouts" columns={columns} rows={data ? visible : null} rowKey={r => r.id}
        loading={loading} error={error} onRetry={reload}
        server={{ total, page: data?.page ?? page, pageSize: data?.pageSize ?? size, sizes: SIZES, defaultPageSize: PAGE_SIZE }}
        viewParams={['state', 'period', 'q']} filtered={filtered} onClearFilters={() => url.set({ state: null, period: null, q: null, page: null })}
        noun={['payout', 'payouts']} exportName="payouts"
        onExport={{ hint: 'Units, owner, bank, full account number and amount in RM, for the bank transfers.', run: askExport }}
        empty={{ icon: 'Banknote', title: 'No owner payouts yet', body: 'An owner payout is created for each owner statement when it is sent. Send statements from the Statements tab, then start a payout run here.' }}
        selectable={canAct ? (r => r.state === 'processing') : false}
        bulkActions={canAct ? ((picked, clear) => (
          <Button size="sm" variant="primary" icon={<Icon name="CheckCircle2" size="sm" />} onClick={() => setBulkPaid({ rows: picked, clear })}>Mark paid</Button>
        )) : undefined}
        toolbar={<>
          <SearchBox className="flex-[2_1_240px]" label="Search payouts" placeholder="Search owner" value={q} onChange={v => url.set({ q: v || null, page: null })} />
          <FilterSelect className="flex-[1_1_180px]" label="Statement month" all="All statement months" value={period} onChange={v => url.set({ period: v || 'all', page: null })}
            options={(data?.periods ?? []).map(p => ({ value: p, label: monthLabel(p) }))} />
          <Select label="Filter by status" value={filter} onChange={v => setFilter(v as Filter)} className="flex-[1_1_180px]"
            options={[{ value: 'all', label: data ? `All statuses · ${allCount}` : 'All statuses' }, ...GROUP_ORDER.map(s => ({ value: s, label: data ? `${statusLabel('payout', s)} · ${counts[s]}` : statusLabel('payout', s) }))]} />
        </>}
        renderCard={r => (
          <span className="flex items-start gap-3 text-ink">
            <span className="flex flex-col gap-[3px] min-w-0 flex-1">
              <span className="text-copy font-medium truncate">{personName(r.ownerName)}</span>
              <span className="text-meta text-muted-ink truncate">{destination(r)} · {r.method}</span>
              <span className="text-meta text-muted-ink">{r.period ? `${monthLabel(r.period)} statement` : ''}</span>
              {r.state === 'processing' && <Button size="sm" variant="secondary" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={e => { e.stopPropagation(); setConfirm({ payout: r, kind: 'paid' }); }}>Mark paid</Button>}
            </span>
            <span className="flex flex-col items-end gap-[5px] shrink-0">
              <MoneyText sen={r.amount} mode="exact" strong className="text-copy" />
              <PayoutBadge p={r} size="sm" />
              <span onClick={e => e.stopPropagation()}>{historyButton(r)}</span>
            </span>
          </span>
        )}
        footer={
          <div className="flex items-center justify-between gap-3 flex-wrap px-[22px] max-md:px-4 py-3 [border-top:1px_solid_var(--color-line-soft)] text-meta text-muted-ink">
            <span>{data ? `${count(total)} of ${count(allCount)} payouts` : ''}</span>
            <span>Only the last four digits of any account are shown. Nothing here sends money: transfers are made at the bank.</span>
          </div>
        }
      />

      <ConfirmDialog spec={spec} busy={busy} onClose={() => { if (!busy) { setConfirm(null); setBulkPaid(null); } }} />
      <HistoryDrawer onClose={() => setHistoryOf(null)}
        target={historyOf && { entity: 'payouts', id: historyOf.id, title: `Payout to ${personName(historyOf.ownerName)}`, sub: `${moneyString(historyOf.amount, 'exact')}${historyOf.period ? ` · ${monthLabel(historyOf.period)} statement` : ''}` }} />
      {exportAsk && (
        <Modal title="Download the bank transfer file" sub="One row is one transfer, with the full account number." onClose={() => { if (!exporting) setExportAsk(null); }} dirty={false} busy={exporting}
          footer={<>
            <Button variant="secondary" disabled={exporting} disabledReason="The file is being made." onClick={() => setExportAsk(null)}>Cancel</Button>
            <Button variant="primary" loading={exporting} icon={<Icon name="Download" size="sm" />} onClick={() => void download()}>Download</Button>
          </>}>
          <ChoiceChips<Grouping> label="One transfer per" value={grouping} onChange={setGrouping}
            options={GROUPINGS.map(g => ({ value: g.value, label: g.label }))} help={GROUPINGS.find(g => g.value === grouping)?.help} />
        </Modal>
      )}
      {runOpen && <RunDialog onClose={() => setRunOpen(false)} onDone={() => { setRunOpen(false); reload(); overall.reload(); runs.reload(); void refreshNavCounts(); }} />}
    </>
  );
}

/**
 * Start payout run: pick the pending payouts that are being transferred now. They move to In progress
 * (Processing). The bank transfer itself happens in the bank's own system; each payout is then marked
 * paid. Payouts with no bank account cannot join and say so.
 */
function RunDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data, loading, error } = useApi<Payload>('/payouts?state=pending&pageSize=500');
  const rows = useMemo(() => data?.data ?? [], [data]);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const approvalsOn = useApprovalsOn();
  const can = (p: Payout) => !!p.bankLast4;
  const chosen = rows.filter(p => can(p) && !off[p.id]);
  const total = chosen.reduce((n, p) => n + p.amount, 0);

  async function start() {
    setBusy(true);
    try {
      type Started = { run: string; started: number; total: number; skipped: { id: string; reason: string }[] };
      const res = await api.post<(Staged & { run: string; queued: number; total: number; skipped: { id: string; reason: string }[] }) | Started>('/payouts/run', { payoutIds: chosen.map(p => p.id), reason: reason.trim() || undefined });
      // With approvals on, the run waits for a second person and the payouts move only when it is approved.
      if (!isStaged(res)) {
        toast(res.skipped.length
          ? { tone: 'warning', title: `${plural(res.started, 'payout')} in run ${res.run}, ${res.skipped.length} not.`, body: res.skipped[0].reason }
          : { tone: 'success', title: `Payout run ${res.run} started.`, body: `${plural(res.started, 'payout')}, ${moneyString(res.total, 'exact')}. Make the transfers at the bank, then mark each one paid.` });
        onDone();
        return;
      }
      toast(res.skipped.length
        ? { tone: 'warning', title: `Run ${res.run} sent for approval with ${plural(res.queued, 'payout')}; ${res.skipped.length} left out.`, body: res.skipped[0].reason }
        : { ...stagedToast(res), title: `Run ${res.run} sent for approval: ${plural(res.queued, 'payout')}, ${moneyString(res.total, 'exact')}.` });
      onDone();
    } catch (e) {
      toast({ tone: 'critical', title: 'The run was not started.', body: errorMessage(e, 'Try again in a moment.') });
    } finally { setBusy(false); }
  }

  return (
    <Modal title="Start payout run" onClose={onClose} busy={busy} width={560} body="flush" dirty={false}
      sub={<>{approvalsOn ? 'The run is sent for approval first: once someone else approves it, the ticked payouts move to ' : 'The ticked payouts move to '}<strong className="text-ink font-semibold">Processing</strong>. That records that you are making these transfers; it does not send money. Make each transfer in the bank's own system, then mark it paid here.</>}
      footer={<>
          <span className="mr-auto text-meta text-muted-ink">{plural(chosen.length, 'payout')} · <MoneyText sen={total} mode="exact" strong className="text-ink" /></span>
            <Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button size="sm" variant="primary" loading={busy} onClick={start} disabled={chosen.length === 0} disabledReason="Tick at least one payout with a bank account.">{approvalsOn ? 'Send run for approval' : 'Start payout run'}</Button>
      </>}>
      <div className="[border-top:1px_solid_var(--color-line-soft)]">
          {loading && !data ? <TableSkeleton rows={4} cols={3} />
            : error ? <div className="p-5 text-copy text-danger">{error}</div>
            : rows.length === 0 ? <div className="p-5 text-copy text-muted-ink">No payouts are waiting.</div>
            : rows.map(p => (
              <label key={p.id} className={cx('flex items-center gap-3 px-[22px] py-[10px] [border-bottom:1px_solid_var(--color-line-soft)]', can(p) ? 'cursor-pointer' : 'cursor-not-allowed opacity-70')}>
                <input type="checkbox" disabled={!can(p) || busy} checked={can(p) && !off[p.id]} onChange={() => setOff(o => ({ ...o, [p.id]: !o[p.id] }))} className="w-4 h-4 accent-black" />
                <span className="flex flex-col min-w-0 flex-1">
                  <span className="text-copy font-medium truncate">{personName(p.ownerName)}</span>
                  <span className="text-meta text-muted-ink truncate">{can(p) ? destination(p) : 'No bank account on file. Add it on the owner profile first.'}{p.period ? ` · ${monthLabel(p.period)}` : ''}</span>
                </span>
                <MoneyText sen={p.amount} mode="exact" className="text-copy" />
              </label>
            ))}
      </div>
        {approvalsOn && <div className="px-[22px] pt-3 pb-1 [border-top:1px_solid_var(--color-line)] flex flex-col gap-[6px]">
          <label htmlFor="run-reason" className="text-meta font-medium text-muted-ink">Note for the approver (optional)</label>
          <input id="run-reason" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="e.g. September 2026 owner payouts"
            className="block w-full box-border h-9 px-3 border border-solid border-line rounded-control outline-none bg-card text-ink font-sans text-copy" />
        </div>}
    </Modal>
  );
}
