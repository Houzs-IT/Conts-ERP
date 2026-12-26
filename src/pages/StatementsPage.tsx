import { useMemo, useState } from 'react';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Select } from '../components/Select';
import { EmptyState } from '../components/States';
import { StaleBanner } from '../components/DataState';
import { DataTable, type Column } from '../components/DataTable';
import { useApi } from '../lib/useApi';
import { useToast } from '../components/Toast';
import { api, ApiFailure, errorMessage } from '../lib/api';
import { fetchAllPages } from '../lib/export';
import { rm, todayMyt, monthLabel, plural, personName } from '../lib/format';
import { TONE, cx } from '../lib/design-tokens';
import type { StatementState } from '../lib/types';
import { useUrlState, SearchBox, shiftMonth } from './finance/listKit';
import { FilterBar } from '../components/FilterBar';
import { useSession } from '../lib/session';
import { mayWork } from '../lib/areaAccess';
import { statusLabel } from '../lib/status';
import { Eyebrow, Figure, StatRow, StatTile } from '../components/Metric';
import { AdjustDialog, SectionHead } from './owners/OwnerMoney';
import { go } from '../lib/go';
import { notYetSent, signedRm, statementLine } from '../lib/statementCounts';
import { TERMS } from '../lib/statementTerms';

interface Statement {
  id: string; period?: string; ownerName: string; unitsLabel: string; state: StatementState;
  grossBookingValue: number; managementFee: number; expensesTotal: number; netPayout: number;
  /** Owner Adjustments, signed: what turns a payout of RM 1,395.00 into RM 0.00. */
  adjustmentsTotal?: number;
}
interface PeriodSummary { period: string; count: number; net: number; provisional: number; finalised: number; sent: number; paid: number }
interface Payload {
  data: Statement[]; summary: { notSent: number }; generatedAt: string; period?: string | null;
  filtersApplied: Record<string, string>; total?: number; page?: number; pageSize?: number;
  totals?: { gross: number; fee: number; expenses: number; adjustments?: number; net: number };
  periods?: PeriodSummary[];
}

const BASE_PERIOD = '2026-08';

const FALLBACK: Payload = {
  generatedAt: '2026-09-16T06:06:00Z', filtersApplied: { period: BASE_PERIOD, building: 'all' }, period: BASE_PERIOD,
  summary: { notSent: 2 }, total: 3, pageSize: 200,
  data: [
    { id: 's1', period: BASE_PERIOD, ownerName: 'Lim Chee Keong', unitsLabel: 'Vista Jaya One #A-12-03', grossBookingValue: 926000, managementFee: 231500, expensesTotal: 46300, netPayout: 648200, state: 'paid' },
    { id: 's4', period: BASE_PERIOD, ownerName: 'Nur Aisyah', unitsLabel: 'The Establishment #A-21-02', grossBookingValue: 769000, managementFee: 192200, expensesTotal: 51200, netPayout: 525600, state: 'finalised' },
    { id: 's6', period: BASE_PERIOD, ownerName: 'Goh Family Trust', unitsLabel: '3 units · Sunway Velocity', grossBookingValue: 2134000, managementFee: 533500, expensesTotal: 89400, netPayout: 1511100, state: 'provisional' },
  ],
};

const periodLabel = (p: string) => monthLabel(p);
const PAGE_SIZE = 200;
const SIZES = [50, 100, 200, 500];
const STATE_ORDER: StatementState[] = ['provisional', 'finalised', 'sent', 'paid'];

/** `embedded`: shown as the Owners list's Statements tab (owner, 11 Oct 2026), under the Owners title, not as a page of its own. */
export default function StatementsPage({ embedded = false }: { embedded?: boolean }) {
  const url = useUrlState();
  const thisMonth = todayMyt().slice(0, 7);
  const pickedPeriod = /^\d{4}-\d{2}$/.test(url.get('period')) ? url.get('period') : '';
  const stateFilter = (STATE_ORDER as string[]).includes(url.get('state')) ? url.get('state') as StatementState : '';
  const q = url.get('q');
  const page = Math.max(1, Number(url.get('page')) || 1);
  const size = SIZES.includes(Number(url.get('size'))) ? Number(url.get('size')) : PAGE_SIZE;
  const query = new URLSearchParams({ pageSize: String(size), ...(pickedPeriod ? { period: pickedPeriod } : {}), ...(stateFilter ? { state: stateFilter } : {}), ...(q ? { q } : {}), ...(page > 1 ? { page: String(page) } : {}) });
  const { data, loading, error, reload } = useApi<Payload>(`/statements?${query}`, FALLBACK);
  const toast = useToast();
  // Make final is a power given one by one (owner statement close part 3); the server checks it too.
  const mayMakeFinal = mayWork(useSession().user, 'makeFinal');

  const [edits, setEdits] = useState<Record<string, Partial<Statement>>>({});
  const [sendTargets, setSendTargets] = useState<{ rows: Statement[]; clear: () => void } | null>(null);
  const [genOpen, setGenOpen] = useState(false);
  const [genInitial, setGenInitial] = useState(shiftMonth(thisMonth, -1));
  const [adjustTarget, setAdjustTarget] = useState<Statement | null>(null);
  const [busy, setBusy] = useState(false);

  // The server opens on the latest period that has statements; the URL holds a period only once one is picked.
  const viewPeriod = pickedPeriod || data?.period || shiftMonth(thisMonth, -1);
  const setViewPeriod = (p: string) => url.set({ period: p, page: null });
  const periodRows = data?.periods ?? [];
  const current = periodRows.find(p => p.period === viewPeriod);

  const rows = useMemo(
    () => (data?.data ?? []).map(r => ({ ...r, ...edits[r.id], period: r.period ?? viewPeriod })).filter(r => r.period === viewPeriod),
    [data, edits, viewPeriod],
  );
  // Every month that has statements, plus the last three and the current one.
  const PERIODS = useMemo(() => {
    const set = new Set<string>(periodRows.map(p => p.period));
    for (let i = -3; i <= 0; i++) set.add(shiftMonth(thisMonth, i));
    set.add(viewPeriod);
    return [...set].sort();
  }, [periodRows, thisMonth, viewPeriod]);
  const lockedPeriods = useMemo(() => new Set(periodRows.filter(p => p.sent + p.paid > 0).map(p => p.period)), [periodRows]);

  const notSent = current ? notYetSent(current) : rows.filter(r => r.state === 'provisional' || r.state === 'finalised').length;
  const totals = data?.totals ?? {
    gross: rows.reduce((n, r) => n + r.grossBookingValue, 0), fee: rows.reduce((n, r) => n + r.managementFee, 0),
    expenses: rows.reduce((n, r) => n + r.expensesTotal, 0), adjustments: rows.reduce((n, r) => n + (r.adjustmentsTotal ?? 0), 0),
    net: rows.reduce((n, r) => n + r.netPayout, 0),
  };
  const total = data?.total ?? rows.length;
  const filtered = !!(stateFilter || q);

  function openGenerate(initial: string) {
    setGenInitial(initial);
    setGenOpen(true);
  }

  async function runGenerate(period: string) {
    setBusy(true);
    try {
      const res = await api.post<{ count: number; skipped: number }>('/statements/generate', { period, ownerIds: [] });
      setEdits({});
      url.set({ period, page: null, state: null });
      setGenOpen(false);
      reload();
      toast({
        tone: res.count ? 'success' : 'info',
        title: res.count ? `Statements generated for ${res.count} ${res.count === 1 ? 'owner' : 'owners'}. Review before sending.` : 'Nothing to generate for that month.',
        body: res.skipped ? `${res.skipped} already final and left as they are.` : undefined,
      });
    } catch (e) {
      const locked = e instanceof ApiFailure && e.status === 409;
      toast({ tone: locked ? 'warning' : 'critical', title: locked ? 'That period is locked.' : 'Statements were not generated.', body: errorMessage(e, 'Try again in a moment.') });
    } finally { setBusy(false); }
  }

  async function runFinalise(picked: Statement[], clear: () => void) {
    const ids = picked.filter(r => r.state === 'provisional').map(t => t.id);
    if (!ids.length) return;
    setBusy(true);
    try {
      const res = await api.post<{ finalised: number; failed: { id: string; reason: string }[] }>('/statements/finalise', { statementIds: ids });
      setEdits({}); clear(); reload();
      toast(res.failed.length
        // vocab-ok: res.finalised is a response field, the text reads marked final
        ? { tone: 'warning', title: `${res.finalised} marked final, ${res.failed.length} not.`, body: res.failed[0].reason }
        : { tone: 'success', title: `${res.finalised} ${res.finalised === 1 ? 'statement' : 'statements'} marked final.`, body: 'The figures are now frozen and ready to send.' });
    } catch (e) {
      toast({ tone: 'critical', title: 'Not marked final.', body: errorMessage(e, 'Try again in a moment.') });
    } finally { setBusy(false); }
  }

  async function runSend() {
    const targets = sendTargets?.rows ?? [];
    const ids = targets.map(t => t.id);
    if (!ids.length) { setSendTargets(null); return; }
    setBusy(true);
    try {
      const res = await api.post<{ sent: number; failed: { id: string; reason: string }[] }>('/statements/send', { statementIds: ids });
      const failed = res.failed ?? [];
      setEdits({}); reload();
      if (failed.length) {
        const failedIds = new Set(failed.map(f => f.id));
        const names = targets.filter(t => failedIds.has(t.id)).map(t => personName(t.ownerName));
        toast({ tone: 'warning', title: `${res.sent} sent, ${failed.length} not.`, body: `Not sent: ${names.join(', ')}.` });
      } else {
        toast({ tone: 'success', title: `${res.sent} ${res.sent === 1 ? 'statement' : 'statements'} sent.`, body: 'Owners were emailed and the statements are live on their portals.' });
      }
    } catch (e) {
      toast({ tone: 'critical', title: 'Statements were not sent.', body: errorMessage(e, 'Try again in a moment.') });
    } finally {
      setBusy(false);
      sendTargets?.clear();
      setSendTargets(null);
    }
  }

  // Manual adjustment — a labelled +/- line on a still-editable statement. The net
  // moves by exactly the amount; gross, fee and expenses are untouched (server rebalances).
  async function runAdjust(target: Statement, label: string, amountSen: number) {
    setBusy(true);
    try {
      const res = await api.post<{ netPayout: number; adjustmentsTotal: number }>(`/statements/${encodeURIComponent(target.id)}/adjust`, { label, amount: amountSen });
      setEdits(e => ({ ...e, [target.id]: { ...e[target.id], netPayout: res.netPayout, adjustmentsTotal: res.adjustmentsTotal } }));
      setAdjustTarget(null);
      reload();
      toast({ tone: 'success', title: 'Adjustment recorded.', body: `${personName(target.ownerName)} — Net Payout to Owner is now ${rm(res.netPayout)}.` });
    } catch (e) {
      const locked = e instanceof ApiFailure && e.status === 409;
      toast({ tone: locked ? 'warning' : 'critical', title: locked ? 'This statement is locked.' : 'Adjustment was not recorded.', body: errorMessage(e, 'Try again in a moment.') });
    } finally { setBusy(false); }
  }

  /** Every statement under the period, status and search, for the table's Export. The endpoint pages at up to 500. */
  async function fetchAll(onProgress: (got: number, of: number) => void) {
    const r = await fetchAllPages<Statement>(async (pg, sz) => {
      const p = await api.get<Payload>(`/statements?${new URLSearchParams({ period: viewPeriod, pageSize: String(sz), page: String(pg), ...(stateFilter ? { state: stateFilter } : {}), ...(q ? { q } : {}) })}`);
      return { rows: p.data.map(x => ({ ...x, ...edits[x.id], period: x.period ?? viewPeriod })), total: p.total ?? p.data.length };
    }, { size: 500, onProgress });
    return r.rows;
  }

  function openRow(r: Statement) { go(`/owners/statements/${encodeURIComponent(r.id)}`); }

  const columns = useMemo<Column<Statement>[]>(() => [
    { key: 'owner', label: 'Owner', value: r => personName(r.ownerName), hideable: false, width: 240, sub: r => r.unitsLabel,
      render: r => <span className="font-medium block truncate" title={r.ownerName}>{personName(r.ownerName)}</span> },
    { key: 'units', label: 'Units', value: r => r.unitsLabel, hidden: true, width: 220 },
    { key: 'period', label: 'Period', value: r => r.period ?? null, text: r => (r.period ? periodLabel(r.period) : ''), hidden: true, width: 110 },
    { key: 'gross', label: 'Gross Income', type: 'money', value: r => r.grossBookingValue, width: 140,
      render: r => <span className="tabular-nums whitespace-nowrap">{rm(r.grossBookingValue)}</span> },
    { key: 'fee', label: 'To Operator', type: 'money', value: r => r.managementFee, width: 120,
      render: r => <span className="tabular-nums whitespace-nowrap text-muted-ink">&minus; {rm(r.managementFee)}</span> },
    { key: 'expenses', label: 'Deductions', type: 'money', value: r => r.expensesTotal, width: 120,
      render: r => <span className="tabular-nums whitespace-nowrap text-muted-ink">&minus; {rm(r.expensesTotal)}</span> },
    { key: 'adjustments', label: TERMS.adjustments, type: 'money', value: r => r.adjustmentsTotal ?? 0, width: 140,
      render: r => <span className="tabular-nums whitespace-nowrap text-muted-ink">{r.adjustmentsTotal ? signedRm(r.adjustmentsTotal) : '—'}</span> },
    { key: 'net', label: 'Net Payout to Owner', type: 'money', value: r => r.netPayout, width: 130,
      render: r => <span className={cx('tabular-nums whitespace-nowrap font-semibold', r.netPayout < 0 ? TONE.critical.text : '')}>{rm(r.netPayout)}</span> },
    { key: 'status', label: 'Status', type: 'status', value: r => r.state, width: 120,
      entity: 'statement' },
    { key: 'actions', label: '', width: 84, align: 'right', noExport: true, sortable: false, filter: false, hideable: false,
      render: s => (
        <span className="flex justify-end gap-[6px]" onClick={e => e.stopPropagation()}>
          {(s.state === 'provisional' || s.state === 'finalised') && (
            <button onClick={() => setAdjustTarget(s)} aria-label={`Adjust statement for ${personName(s.ownerName)}`} title="Add an adjustment"
              className="grid place-items-center w-[30px] h-[30px] rounded-control bg-transparent border border-solid border-line text-muted-ink cursor-pointer">
              <Icon name="Pencil" size="sm" />
            </button>
          )}
          <button onClick={() => { go(`/finance/statements/${encodeURIComponent(s.id)}/report`); }}
            aria-label={`Owner Income Report for ${personName(s.ownerName)}`} title="Owner Income Report (PDF)"
            className="grid place-items-center w-[30px] h-[30px] rounded-control bg-transparent border border-solid border-line text-muted-ink cursor-pointer">
            <Icon name="FileText" size="sm" />
          </button>
        </span>
      ) },
  ], []);

  const periodHasNone = !!data && !current && !filtered;

  return (
    <>
      <SectionHead embedded={embedded}
        title="Owner statements"
        sub={data ? `${periodLabel(viewPeriod)} period · ${plural(current?.count ?? 0, 'statement')} · ${notSent} not yet sent` : `${periodLabel(viewPeriod)} period`}
        right={
          <div className="flex gap-[9px] flex-wrap items-center">
            <div className="flex items-center h-9 rounded-control border border-solid border-line bg-card">
              <button aria-label="Previous period" onClick={() => setViewPeriod(shiftMonth(viewPeriod, -1))} className="h-full w-8 grid place-items-center cursor-pointer bg-transparent border-none text-muted-ink"><Icon name="ChevronLeft" size="sm" /></button>
              <label className="relative h-full">
                <span className="absolute w-px h-px overflow-hidden [clip:rect(0_0_0_0)]">Statement period</span>
                <select value={viewPeriod} onChange={e => setViewPeriod(e.target.value)}
                  className="h-full appearance-none bg-transparent border-none outline-none font-sans text-[13px] font-medium text-ink cursor-pointer px-1 tabular-nums [text-align-last:center]">
                  {[...PERIODS].reverse().map(p => {
                    const s = periodRows.find(x => x.period === p);
                    return <option key={p} value={p}>{periodLabel(p)}{s ? ` · ${s.count}` : ''}</option>;
                  })}
                </select>
              </label>
              <button aria-label="Next period" onClick={() => setViewPeriod(shiftMonth(viewPeriod, 1))} className="h-full w-8 grid place-items-center cursor-pointer bg-transparent border-none text-muted-ink"><Icon name="ChevronRight" size="sm" /></button>
            </div>
            <Button size="sm" variant="primary" icon={<Icon name="Plus" size="sm" />} onClick={() => openGenerate(lockedPeriods.has(shiftMonth(thisMonth, -1)) ? thisMonth : shiftMonth(thisMonth, -1))}>Generate statements</Button>
          </div>
        }
      />

      {!periodHasNone && (
        <StatRow cols={4}>
          <StatTile className="col-span-2 sm:col-span-1" label="Net Payout to Owner" value={data ? rm(totals.net) : undefined} hint={`${plural(total, 'owner')} · ${notSent} not yet sent`} hero />
          <StatTile label="Gross income" value={data ? rm(totals.gross) : undefined} />
          <StatTile label="To operator" value={data ? `− ${rm(totals.fee)}` : undefined} />
          <StatTile label="Deductions" value={data ? `− ${rm(totals.expenses)}` : undefined} />
        </StatRow>
      )}

      {error && periodHasNone && <StaleBanner message={`Showing the last figures we have. ${error}`} onRetry={reload} />}

      {periodHasNone ? (
        <EmptyState
          title={`No statements for ${periodLabel(viewPeriod)} yet.`}
          body="Generate the period to draw every settled reservation, fee and documented expense into draft owner statements."
          action={{ label: 'Generate statements', onClick: () => openGenerate(viewPeriod) }}
        />
      ) : (
        <DataTable<Statement>
          id="statements" columns={columns} rows={data ? rows : null} rowKey={r => r.id}
          loading={loading} error={error} onRetry={reload} onRowClick={openRow}
          server={{ total, page: data?.page ?? page, pageSize: data?.pageSize ?? size, sizes: SIZES, defaultPageSize: PAGE_SIZE, fetchAll }}
          viewParams={['state', 'q']} filtered={filtered} onClearFilters={() => url.set({ state: null, q: null, page: null })}
          noun={['statement', 'statements']} exportName={`owner-statements-${viewPeriod}`} selectionKey={viewPeriod}
          empty={{ title: `No statements for ${periodLabel(viewPeriod)}.` }}
          selectable={r => r.state === 'provisional' || r.state === 'finalised'}
          bulkActions={(picked, clear) => {
            const provisional = picked.filter(r => r.state === 'provisional').length;
            const finalised = picked.filter(r => r.state === 'finalised');
            return <>
              {provisional > 0 && mayMakeFinal && <Button size="sm" variant="secondary" loading={busy} onClick={() => runFinalise(picked, clear)}>Mark {provisional} final</Button>}
              {finalised.length > 0 && <Button size="sm" variant="primary" onClick={() => setSendTargets({ rows: finalised, clear })}>Send {plural(finalised.length, 'statement')}</Button>}
            </>;
          }}
          header={
            <div className="py-3 px-[22px] max-md:px-4 [border-bottom:1px_solid_var(--color-line)]">
              <FilterBar<StatementState | ''> label="Statement state" value={stateFilter} onChange={k => url.set({ state: k && k !== stateFilter ? k : null, page: null })}
                views={[
                  { key: '', label: 'All', count: current?.count },
                  ...STATE_ORDER.map(st => ({ key: st, label: statusLabel('statement', st), count: current ? current[st] : undefined })),
                ]} />
            </div>
          }
          toolbar={<SearchBox className="flex-[1_1_260px] max-w-[420px]" label="Search statements" placeholder="Search owner or unit" value={q} onChange={v => url.set({ q: v || null, page: null })} />}
          renderCard={s => (
            <span className="flex items-start gap-3 text-ink">
              <span className="flex flex-col gap-[3px] min-w-0 flex-1">
                <span className="text-[13px] font-medium truncate">{personName(s.ownerName)}</span>
                <span className="text-[12px] text-muted-ink truncate">{s.unitsLabel}</span>
                <span className="text-[12px] text-muted-ink tabular-nums">{statementLine(s)}</span>
              </span>
              <span className="flex flex-col items-end gap-[5px] shrink-0">
                <span className="text-[13px] font-semibold tabular-nums">{rm(s.netPayout)}</span>
                <StatusBadge entity="statement" value={s.state} size="sm" />
              </span>
            </span>
          )}
          footer={rows.length > 0 && (
            <div className="px-[22px] max-md:px-4 pt-4 pb-3 [border-top:1px_solid_var(--color-line)] flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3 flex-wrap">
                <span className="text-copy font-semibold">Total · {plural(total, 'owner')}{filtered ? ' · filtered' : ''}</span>
                <span className="text-meta text-muted-ink">Every deduction carries a category, date and amount.</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-x-4 gap-y-3">
                <Sum label="Gross Income" value={rm(totals.gross)} />
                <Sum label="To Operator" value={rm(totals.fee)} minus />
                <Sum label="Deductions" value={rm(totals.expenses)} minus />
                <Sum label={TERMS.adjustments} value={rm(Math.abs(totals.adjustments ?? 0))} minus={(totals.adjustments ?? 0) < 0} plus={(totals.adjustments ?? 0) > 0} />
                <Sum label="Net Payout to Owner" value={rm(totals.net)} strong />
              </div>
            </div>
          )}
        />
      )}

      {genOpen && (
        <GenerateDialog
          initialPeriod={genInitial}
          periods={PERIODS}
          lockedPeriods={lockedPeriods}
          onClose={() => setGenOpen(false)}
          onGenerate={runGenerate}
        />
      )}

      {adjustTarget && (
        <AdjustDialog
          target={adjustTarget}
          busy={busy}
          onClose={() => { if (!busy) setAdjustTarget(null); }}
          onSubmit={(label, sen) => runAdjust(adjustTarget, label, sen)}
        />
      )}

      <ConfirmDialog
        busy={busy}
        onClose={() => { if (!busy) setSendTargets(null); }}
        spec={!sendTargets ? null : {
          title: `Send ${plural(sendTargets.rows.length, 'statement')} to owners?`,
          body: 'Owners receive an email and portal notification with the PDF. Sent statements cannot be edited, only superseded by an adjustment.',
          meta: `${rm(sendTargets.rows.reduce((sum, r) => sum + r.netPayout, 0))} total · final statements only`,
          confirmLabel: 'Send', busyLabel: 'Sending…', onConfirm: runSend,
        }}
      />
    </>
  );
}

/** One figure in the totals strip: deductions keep their minus sign (owner adjustments their own sign), the net reads strongest. */
function Sum({ label, value, minus, plus, strong }: { label: string; value: string; minus?: boolean; plus?: boolean; strong?: boolean }) {
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <Eyebrow>{label}</Eyebrow>
      <span className={cx('inline-flex items-baseline gap-1 text-[15px] tracking-[-0.015em] text-ink', strong ? 'font-semibold' : 'font-medium')}>
        {minus && <span className="text-muted-ink">&minus;</span>}{plus && <span className="text-muted-ink">+</span>}<Figure value={value} />
      </span>
    </div>
  );
}

/** Form dialog — pick the period, then draw provisional statements. Local to this page. */
function GenerateDialog({ initialPeriod, periods, lockedPeriods, onClose, onGenerate }: {
  initialPeriod: string; periods: string[]; lockedPeriods: Set<string>;
  onClose: () => void; onGenerate: (period: string) => Promise<void> | void;
}) {
  const firstOpen = lockedPeriods.has(initialPeriod)
    ? (periods.find(p => !lockedPeriods.has(p)) ?? initialPeriod)
    : initialPeriod;
  const [period, setPeriod] = useState(firstOpen);
  const [busy, setBusy] = useState(false);
  const locked = lockedPeriods.has(period);


  async function confirm() {
    if (locked) return;
    setBusy(true);
    await onGenerate(period);
    setBusy(false);
  }

  return (
    <Modal title="Generate statements" onClose={onClose} busy={busy} width={440}
      sub="Builds each owner's month by the owner workbook's rules: reservations split by night into the month, cleaning, bills and other deductions, the contract split, then Owner Adjustments. Owner statements land as Draft and must be reviewed before sending."
      footer={<>
          <Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button size="sm" variant="primary" loading={busy} disabled={locked} disabledReason="This period has already been sent." onClick={confirm}>
            Generate
          </Button>
      </>}>
          <Select label="Period" showLabel size="md" value={period} onChange={setPeriod} disabled={busy}
            options={periods.map(p => ({ value: p, label: `${periodLabel(p)}${lockedPeriods.has(p) ? ' — already sent' : ''}`, disabled: lockedPeriods.has(p) }))} />
          <div className={`py-[9px] px-[11px] rounded-control bg-page border border-solid border-line text-[12px] ${locked ? TONE.critical.text : 'text-muted-ink'}`}>
            {locked ? 'This period has already been sent and cannot be regenerated.' : 'A period that has already been sent cannot be regenerated.'}
          </div>
    </Modal>
  );
}
