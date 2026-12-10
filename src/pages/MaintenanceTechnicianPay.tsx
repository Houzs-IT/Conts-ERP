import { useMemo, useState } from 'react';
import { DataTable, type Column } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { StaleBanner } from '../components/DataState';
import { Skeleton } from '../components/States';
import { StatusBadge } from '../components/StatusBadge';
import { useApi } from '../lib/useApi';
import { rm, monthLabel, plural, buildingName, date as fmtDate } from '../lib/format';
import { cx } from '../lib/design-tokens';
import { INPUT, mytDay } from '../components/ops/OpsUi';
import type { PayStatus } from '../lib/technicianPay';

/* ---------- the API's shape (functions/api/maintenance/technician-pay.ts) ---------- */

interface PayLine {
  key: string; technicianId: string; type: 'job' | 'check'; day: string; issueId: string; issueIds: string[];
  title: string; unitNumber: string | null; propertyName: string | null; kindName: string | null;
  pay: number | null; status: PayStatus; splitWith: string | null; splitWithName: string | null; helped: boolean;
  outsourced: number; problems: number;
}
interface PayTechnician { technicianId: string; name: string; active: boolean; jobs: number; checks: number; pay: number; noPrice: number; noKind: number }
interface Payload { month: string; ready: boolean; technicians: PayTechnician[]; lines: PayLine[] }

/** This month and the eleven before it, newest first (YYYY-MM). */
const lastMonths = (n: number) => Array.from({ length: n }, (_, k) => {
  const d = new Date(`${mytDay(0).slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - k);
  return d.toISOString().slice(0, 7);
});

const place = (l: Pick<PayLine, 'unitNumber' | 'propertyName'>) => `${l.unitNumber ?? 'Building'} · ${buildingName(l.propertyName ?? '')}`;

/** What a line is, in a few words: the share of a job done with someone, the contractor jobs a check sent to the office,
 *  or the problems a Check stands for. */
function lineNote(l: PayLine): string | null {
  if (l.type === 'check') return `${plural(l.problems, 'problem')} handed to the office`;
  const notes = [
    l.splitWithName ? (l.helped ? `Helped ${l.splitWithName}: half the pay` : `With ${l.splitWithName}: half the pay`) : null,
    l.outsourced ? `${plural(l.outsourced, 'job')} sent for a contractor` : null,
  ].filter(Boolean);
  return notes.length ? notes.join(' · ') : null;
}

/** Why a line's pay is not known. */
const UNKNOWN: Record<Exclude<PayStatus, 'paid'>, string> = { no_price: 'No pay set', no_kind: 'No job picked' };

/** The pay, or why it is not known yet. */
const payFace = (l: PayLine) => (l.status === 'paid' ? rm(l.pay ?? 0) : <StatusBadge tone="warning">{UNKNOWN[l.status]}</StatusBadge>);

/** A line on a phone: the job and its pay, then the day and unit, then the note when there is one. */
function LineCard({ l }: { l: PayLine }) {
  const note = lineNote(l);
  return (
    <span className="flex flex-col gap-[3px] min-w-0">
      <span className="flex items-start justify-between gap-2">
        <span className="text-copy font-semibold min-w-0 overflow-hidden">{l.kindName ?? l.title}</span>
        <span className="text-copy font-medium tabular-nums whitespace-nowrap">{payFace(l)}</span>
      </span>
      <span className="text-meta text-muted-ink min-w-0">{fmtDate(l.day)} · {place(l)}</span>
      {note && <span className="text-meta text-muted-ink min-w-0">{note}</span>}
    </span>
  );
}

/** Maintenance > Technician pay (stage 6 of the task flow; chew, 9-10 Dec 2026): what each technician earns in a month from
 *  the jobs they finished, at the job list's technician pay on the day they finished, a helper's job split in two, and one
 *  Check item for each unit and day they handed problems to the office. The office's view only: the technicians never see
 *  it, and it is not payroll. A technician opens to their jobs; a job opens in the Maintenance list, where the office picks
 *  what a finished job was when it has no job from the list yet. */
export function MaintenanceTechnicianPay({ onOpenJob }: { onOpenJob: (id: string) => void }) {
  const [month, setMonth] = useState(() => mytDay(0).slice(0, 7));
  const { data, error, loading, reload } = useApi<Payload>(`/maintenance/technician-pay?month=${month}`);
  const [openId, setOpenId] = useState<string | null>(null);
  const technicians = data?.technicians ?? [];
  const total = technicians.reduce((s, t) => s + t.pay, 0);
  const noPrice = technicians.reduce((s, t) => s + t.noPrice, 0);
  const noKind = technicians.reduce((s, t) => s + t.noKind, 0);
  const open = technicians.find(t => t.technicianId === openId) ?? null;

  const columns = useMemo<Column<PayTechnician>[]>(() => [
    { key: 'name', label: 'Technician', value: t => t.name, hideable: false, width: 240, render: t => <span className="font-semibold">{t.name}</span>,
      sub: t => (t.active ? null : 'No longer active') },
    { key: 'jobs', label: 'Jobs finished', type: 'number', value: t => t.jobs, width: 140, render: t => plural(t.jobs, 'job') },
    { key: 'checks', label: 'Checks', type: 'number', value: t => t.checks, width: 130, render: t => plural(t.checks, 'Check'),
      title: 'Units and days with problems handed to the office: one Check item each.' },
    { key: 'status', label: 'Status', type: 'status', width: 220, value: t => (t.noKind ? 'no_kind' : t.noPrice ? 'no_price' : 'paid'),
      status: t => (t.noKind ? { label: `${t.noKind} with no job picked`, tone: 'warning' } : t.noPrice ? { label: `${t.noPrice} with no pay set`, tone: 'warning' } : { label: 'All priced', tone: 'success' }) },
    { key: 'pay', label: 'Pay', type: 'money', value: t => t.pay, width: 140, title: 'The pay of the jobs whose pay is known.' },
  ], []);

  if (data && !data.ready) {
    return (
      <section className="bg-card rounded-card border border-solid border-line-soft p-4 sm:p-5 max-w-[760px] text-meta text-muted-ink">
        Technician pay arrives with the database updates of the job list and the phone's Done (migrations 0459, 0461 and 0465), not all applied yet.
      </section>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-meta text-muted-ink max-w-[900px]">
        What each technician earns from the jobs they finished in the month, at the technician pay on the job list on the day they finished. A job done with a
        helper is split between the two. Problems handed to the office pay one Check item for each unit and day. Only the office sees this; it is not payroll.
      </p>
      {(noKind > 0 || noPrice > 0) && (
        <div className="flex flex-col gap-1 text-meta text-warning">
          {noKind > 0 && <span>{plural(noKind, 'finished job has', 'finished jobs have')} no job picked from the job list, so it is not paid yet: open the technician, then the job, and pick what it was.</span>}
          {noPrice > 0 && <span>{plural(noPrice, 'job has', 'jobs have')} no technician pay on the job list for its day: management sets it on Job list.</span>}
        </div>
      )}
      {error && <StaleBanner message={error} onRetry={reload} />}
      {!data && loading ? <Skeleton height={240} /> : (
        <DataTable<PayTechnician>
          id="maintenance.technician-pay" urlPrefix="tp." columns={columns} rows={technicians} rowKey={t => t.technicianId}
          pageSize={0} noun={['technician', 'technicians']} exportName={`technician-pay-${month}`}
          onRowClick={t => setOpenId(t.technicianId)}
          toolbar={<div className="flex items-center gap-3 flex-wrap">
            <label className="flex items-center gap-2 text-meta text-muted-ink">Month
              <select className={cx(INPUT, 'h-9 w-auto')} value={month} onChange={e => { setMonth(e.target.value); setOpenId(null); }}>
                {lastMonths(12).map(m => <option key={m} value={m}>{monthLabel(`${m}-01`)}</option>)}
              </select>
            </label>
            {data && <span className="text-copy text-muted-ink">{rm(total)} for {plural(technicians.length, 'technician')}</span>}
          </div>}
          empty={{ title: `No technician finished a job in ${monthLabel(`${month}-01`)}.`, icon: 'Wrench' }}
        />
      )}
      {open && data && <TechnicianMonth technician={open} month={month} lines={data.lines.filter(l => l.technicianId === open.technicianId)}
        onClose={() => setOpenId(null)} onOpenJob={id => { setOpenId(null); onOpenJob(id); }} />}
    </div>
  );
}

/** One technician's month: every job and Check, one line each; a line opens its job. */
function TechnicianMonth({ technician, month, lines, onClose, onOpenJob }: {
  technician: PayTechnician; month: string; lines: PayLine[]; onClose: () => void; onOpenJob: (id: string) => void;
}) {
  const columns = useMemo<Column<PayLine>[]>(() => [
    { key: 'day', label: 'Day', type: 'date', value: l => l.day, width: 120, title: 'The day the job was finished, or the day the problems were handed over.' },
    { key: 'unit', label: 'Unit', value: place, width: 170 },
    { key: 'job', label: 'Job', value: l => l.kindName ?? '', width: 220, render: l => <span className="font-semibold">{l.kindName ?? 'No job picked'}</span>,
      sub: l => (l.type === 'check' || l.title !== l.kindName ? l.title : null) },
    { key: 'note', label: 'Note', value: l => lineNote(l) ?? '', width: 200 },
    { key: 'pay', label: 'Pay', type: 'money', value: l => l.pay, width: 140, render: payFace },
  ], []);
  return (
    <Modal title={technician.name} eyebrow="Technician pay" sub={`${monthLabel(`${month}-01`)} · ${rm(technician.pay)}`} size="lg" body="flush" onClose={onClose}>
      <DataTable<PayLine>
        id="maintenance.technician-pay.lines" urlPrefix="tpl." columns={columns} rows={lines} rowKey={l => l.key}
        pageSize={0} noun={['line', 'lines']} exportName={`technician-pay-${month}-${technician.name}`} noViews
        onRowClick={l => onOpenJob(l.issueId)} renderCard={l => <LineCard l={l} />}
        toolbar={<span className="text-copy text-muted-ink">{plural(technician.jobs, 'job')}{technician.checks ? ` · ${plural(technician.checks, 'Check')}` : ''} · open a line to see its job</span>}
        empty={{ title: 'Nothing this month.' }}
      />
    </Modal>
  );
}
