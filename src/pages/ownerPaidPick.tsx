import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../components/Button';
import type { ConfirmSpec } from '../components/ConfirmDialog';
import { DateField } from '../components/inputs';
import { Select } from '../components/Select';
import { useToast } from '../components/Toast';
import { api, notifyFailure } from '../lib/api';
import { date, dateShort, plural, rm, todayMyt } from '../lib/format';
import { paidNotice, unpaidLines, vouchersOf, vouchersToMake, type OwedUnit, type OwnersInBooks, type OwnersPaid } from '../lib/ownersInBooks';
import { engineAddress } from '../lib/scmEngine';
import type { PickUnit, TickPick } from './bulkPaymentPick';

/** Paid on the Unit report (chew, 21 Dec 2026: several units may be paid at once, in one voucher; the voucher is made when
 *  the money has gone, not before). Tick the units that were paid, say the day and the bank, and press Paid: the books get
 *  one payment voucher with a line for each unit, in the ledger at once (POST /api/statements/owner-payments). Shares and
 *  rents are two suppliers there, so ticking both makes two. What is paid is the amount in the books, which is the final
 *  statement's. A unit is paid once: its box is greyed out from then on, with the voucher's number beside it. */
export function usePaidPick({ month, units, books, linesOf, problem, ask, reload }: {
  month: string; units: PickUnit[]; books: OwnersInBooks | null; linesOf: (unitId: string) => OwedUnit[]; problem: (unitId: string) => string | null;
  ask: (spec: Omit<ConfirmSpec, 'onConfirm'>) => Promise<string | null>; reload: () => void;
}): TickPick & { start: (ids: Iterable<string>) => void } {
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [paidOn, setPaidOn] = useState('');
  const [chosen, setBank] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const banks = books?.banks ?? [];
  const bank = banks.find(b => b.code === chosen) ?? banks.find(b => b.isDefault) ?? banks[0];
  const ready = (unitId: string) => !!books && !problem(unitId);
  const picked = units.filter(u => ticked.has(u.unitId) && ready(u.unitId));
  const lines = picked.flatMap(u => unpaidLines(linesOf(u.unitId)));
  const make = vouchersToMake(lines, books?.kinds ?? []);
  const first = `${month}-01`, today = todayMyt();
  const dayOk = /^\d{4}-\d{2}-\d{2}$/.test(paidOn) && paidOn >= first && paidOn <= today;

  const start = (ids: Iterable<string>) => { setTicked(new Set(ids)); setPaidOn(todayMyt()); setPicking(true); };
  const stop = () => { setPicking(false); setTicked(new Set()); };
  const toggle = (ids: string[], on: boolean) => setTicked(s => {
    const n = new Set(s);
    for (const id of ids) if (!on) n.delete(id); else if (ready(id)) n.add(id);
    return n;
  });

  async function pay() {
    if (!bank || !lines.length || !dayOk) return;
    const two = make.length > 1;
    const yes = await ask({
      title: `Record ${plural(picked.length, 'unit')} as paid?`,
      body: <>
        {make.map(v => <span key={v.kind} className="block tabular-nums">{v.what}: {plural(v.units, 'unit')}, <b className="text-ink">{rm(v.sen)}</b></span>)}
        <span className="block mt-2">Paid on {date(paidOn)} from {bank.name}, in {two ? 'two vouchers, as shares and rents are two suppliers' : 'one voucher'}. {books?.may.approve
          ? `${two ? 'They go' : 'It goes'} into the ledger at once.` : `You cannot approve vouchers, so ${two ? 'they wait' : 'it waits'} for someone who can.`}</span>
      </>,
      confirmLabel: 'Paid',
    });
    if (yes === null) return;
    setBusy(true);
    try {
      const r = await api.post<OwnersPaid>('/statements/owner-payments', { month, paidOn, bank: bank.code,
        units: lines.map(l => ({ kind: l.kind, statementId: l.statementId, unitId: l.unitId, amountSen: l.sen })) });
      const { ok, ...notice } = paidNotice(r, paidOn);
      toast({ tone: ok ? 'success' : 'warning', ...notice });
      stop();
    } catch (e) { notifyFailure(e); } finally { setBusy(false); reload(); }
  }

  const bar = picking ? (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-solid border-line bg-card px-4 py-2.5">
      <span className="text-copy tabular-nums">
        <b>{plural(picked.length, 'unit')}</b> ticked · <b>{rm(make.reduce((n, v) => n + v.sen, 0))}</b>
        <span className="text-muted-ink">{make.length > 1 ? ' · two vouchers, as shares and rents are two suppliers' : ' · tick the units you have paid'}</span>
      </span>
      <span className="ml-auto flex flex-wrap items-center gap-x-2 gap-y-2">
        <span className="flex items-center gap-x-2">
          <span className="text-meta text-muted-ink">Paid on</span>
          <span className="w-[150px] [&_input]:h-9!"><DateField aria-label="Payment date" value={paidOn} onChange={setPaidOn} min={first} max={today} required disabled={busy} /></span>
        </span>
        <span className="flex items-center gap-x-2">
          <span className="text-meta text-muted-ink">from</span>
          <Select label="Bank it was paid from" className="w-[210px]" value={bank?.code ?? ''} onChange={setBank} disabled={busy} options={banks.map(b => ({ value: b.code, label: b.name }))} />
        </span>
        <span className="flex items-center gap-x-2">
          <Button variant="ghost" size="sm" onClick={stop} disabled={busy} disabledReason="The payment is being recorded.">Cancel</Button>
          <Button variant="primary" size="sm" onClick={() => void pay()} loading={busy} disabled={!lines.length || !dayOk || !bank}
            disabledReason={!lines.length ? 'Tick the units you have paid first.' : !dayOk ? 'Choose the day it was paid, today or earlier.' : 'No bank account is set up to pay from.'}>Paid</Button>
        </span>
      </span>
    </div>
  ) : null;

  return { picking, start, stop, ticked, toggle, problem, ready, loaded: !!books, bar };
}

/** The Paid column: the day and the voucher that paid the unit, or that it is not paid yet. */
export function PaidCell({ lines }: { lines: readonly OwedUnit[] }) {
  if (!lines.length) return <span className="text-meta text-muted-ink">—</span>;
  const by = vouchersOf(lines), left = unpaidLines(lines);
  return (
    <span className="flex flex-col gap-1 leading-tight">
      {by.map(v => (
        <span key={v.no} className="flex flex-col">
          <span className={v.posted ? 'font-semibold text-success' : 'text-warning'}>{v.posted ? `Paid ${dateShort(v.on)}` : 'Waits to be approved'}</span>
          <Link className="text-meta text-ink underline" to={engineAddress('/finance/payment-vouchers', `/scm/payment-vouchers/${v.no}`)} onClick={e => e.stopPropagation()}>{v.no}</Link>
        </span>
      ))}
      {left.length > 0 && <span className="text-meta text-muted-ink">{by.length ? `${rm(left.reduce((n, l) => n + (l.sen ?? l.dueSen ?? 0), 0))} not paid` : 'Not paid'}</span>}
    </span>
  );
}
