import { useMemo, useState } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { DateField } from '../components/inputs';
import { UnitPicker } from '../components/UnitPicker';
import { useToast } from '../components/Toast';
import { useApi } from '../lib/useApi';
import { useUnitRoster } from '../lib/useUnitRoster';
import { api, errorMessage } from '../lib/api';
import { dateShort, plural, rm } from '../lib/format';
import { moveSplit } from '../lib/ownerOverall';

/** A guest who moved to another unit part way through a reservation (chew, 8 Dec 2026): opened from the Unit report's
 *  drawer by double-clicking a reservation under its income. The reservation stays as HostPlatform has it; each unit's
 *  owner is credited with that unit's nights (GET, POST and DELETE /api/reservations/:id/unit-move). */

interface Move {
  movedOn: string; fromUnitId: string; toUnitId: string; fromCode: string; toCode: string; fromName: string; toName: string;
  note: string | null; by: string; at: string;
}
interface Answer {
  stay: {
    id: string; unitId: string; unitCode: string; unitName: string; checkIn: string; checkOut: string; nights: number;
    /** The channel's name (Airbnb, Booking.com). */
    guestName: string | null; channel: string; reference: string | null; amount: number;
  };
  move: Move | null;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

function SplitRow({ unit, from, to, nights, of, amount, total }: { unit: string; from: string; to: string; nights: number; of: number; amount: number; total: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="min-w-0">
        <span className="font-semibold text-ink">{unit}</span>
        <span className="block text-meta text-muted-ink tabular-nums">{dateShort(from)} – {dateShort(to)} · {rm(total)} × {nights}/{of} {of === 1 ? 'night' : 'nights'}</span>
      </span>
      <span className="tabular-nums whitespace-nowrap text-ink">{rm(amount)}</span>
    </div>
  );
}

export function StayMoveDialog({ stayId, onClose, onDone }: { stayId: string; onClose: () => void; onDone: () => void }) {
  const { data, error } = useApi<Answer>(`/reservations/${encodeURIComponent(stayId)}/unit-move`);
  const roster = useUnitRoster();
  const toast = useToast();
  const [toUnitId, setToUnitId] = useState('');
  const [movedOn, setMovedOn] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const s = data?.stay ?? null, move = data?.move ?? null;
  // Only rental units take guests; the reservation's own unit is the one the guest left.
  const units = useMemo(() => roster.filter(u => u.id !== s?.unitId && (u.purpose ?? 'rental') === 'rental'), [roster, s?.unitId]);
  const target = units.find(u => u.id === toUnitId);
  const first = s ? addDays(s.checkIn, 1) : '', last = s ? addDays(s.checkOut, -1) : '';
  const dayOk = !!s && !!movedOn && movedOn >= first && movedOn <= last;
  const canMove = !!s && s.nights >= 2 && dayOk && !!target && !busy;
  const dirty = !move && (!!toUnitId || !!movedOn || !!note);

  const send = async (how: 'move' | 'undo') => {
    setBusy(true); setProblem(null);
    try {
      const path = `/reservations/${encodeURIComponent(stayId)}/unit-move`;
      if (how === 'move') await api.post(path, { movedOn, toUnitId, note: note.trim() || undefined });
      else await api.del(path);
      toast(how === 'move'
        ? { tone: 'success', title: 'Income moved.', body: `Each unit now has its own nights from ${dateShort(movedOn)}.` }
        : { tone: 'success', title: 'Move undone.', body: 'The whole reservation is back on its own unit.' });
      onDone();
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const head = s && (
    <div className="rounded-control bg-muted px-3 py-2 text-meta text-muted-ink">
      <div className="text-copy font-semibold text-ink">{s.guestName || 'Guest'}</div>
      <div className="tabular-nums">{dateShort(s.checkIn)} – {dateShort(s.checkOut)} · {plural(s.nights, 'night')} · {s.channel}{s.reference ? ` · ${s.reference}` : ''}</div>
      <div>Made for {s.unitName} · income {rm(s.amount)}</div>
    </div>
  );

  let body;
  if (!data && error) body = <p className="m-0 text-copy text-danger">{error}</p>;
  else if (!s) body = <p className="m-0 text-copy text-muted-ink">Loading the reservation…</p>;
  else if (move) {
    const split = moveSplit(s.amount, s.checkIn, move.movedOn, s.checkOut);
    body = <>
      {head}
      <div>
        <div className="text-caption font-semibold uppercase tracking-[0.09em] text-muted-ink">Income by unit</div>
        <SplitRow unit={move.fromName} from={s.checkIn} to={move.movedOn} nights={split[0].nights} of={s.nights} amount={split[0].amount} total={s.amount} />
        <SplitRow unit={move.toName} from={move.movedOn} to={s.checkOut} nights={split[1].nights} of={s.nights} amount={split[1].amount} total={s.amount} />
      </div>
      <p className="m-0 text-meta text-muted-ink">Moved by {move.by} on {dateShort(move.at.slice(0, 10))}{move.note ? `: ${move.note}` : '.'}</p>
    </>;
  } else if (s.nights < 2) {
    body = <>{head}<p className="m-0 text-copy text-muted-ink">A one-night reservation cannot be split between two units.</p></>;
  } else {
    const split = dayOk ? moveSplit(s.amount, s.checkIn, movedOn, s.checkOut) : null;
    body = <>
      {head}
      <UnitPicker units={units} value={toUnitId} onChange={setToUnitId} label="Unit the guest moved to" autoFocus />
      <DateField label="First night in the new unit" value={movedOn} onChange={setMovedOn} min={first} max={last}
        help={`Between ${dateShort(first)} and ${dateShort(last)}: the guest spends at least one night in each unit.`} />
      <Field label="Note (optional)" value={note} onChange={e => setNote(e.target.value)} maxLength={500} placeholder="e.g. aircon broken, moved by the front desk" />
      {split && target && (
        <div>
          <div className="text-caption font-semibold uppercase tracking-[0.09em] text-muted-ink">Income by unit</div>
          <SplitRow unit={s.unitName} from={s.checkIn} to={movedOn} nights={split[0].nights} of={s.nights} amount={split[0].amount} total={s.amount} />
          <SplitRow unit={`${target.propertyName} ${target.unitNumber}`} from={movedOn} to={s.checkOut} nights={split[1].nights} of={s.nights} amount={split[1].amount} total={s.amount} />
          <p className="m-0 mt-1 text-meta text-faint">A month whose income is locked keeps its figures; the difference goes on the next open month as a late change.</p>
        </div>
      )}
    </>;
  }

  return (
    <Modal title={move ? 'Guest moved to another unit' : 'Move to another unit'} sub="Each owner is credited with their unit's nights, and the calendar shows the guest in each unit. Cleaning jobs and the Airbnb reconciliation do not change."
      onClose={onClose} busy={busy} dirty={dirty} onSubmit={() => { if (!move && canMove) void send('move'); }}
      footer={<>
        {problem && <span className="mr-auto text-meta text-danger">{problem}</span>}
        <Button size="sm" variant="secondary" type="button" onClick={onClose} disabled={busy} disabledReason="Working on it.">{move ? 'Close' : 'Cancel'}</Button>
        {move
          ? <Button size="sm" variant="danger" type="button" loading={busy} onClick={() => void send('undo')}>Undo move</Button>
          : <Button size="sm" variant="primary" type="submit" loading={busy} disabled={!canMove}
              disabledReason={!target ? 'Pick the unit the guest moved to.' : 'Pick the first night in the new unit.'}>Move income</Button>}
      </>}>
      {body}
    </Modal>
  );
}
