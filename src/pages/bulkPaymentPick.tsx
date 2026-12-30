import { useMemo, useState, type ReactNode } from 'react';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { api, errorMessage } from '../lib/api';
import { saveBlob } from '../lib/export';
import { plural, rm } from '../lib/format';
import { FILE_LIMIT_SEN, bulkFileName, bulkLine, bulkRow, fileTotal, splitFiles, type BulkLine, type PayGroup } from '../lib/bulkPayment';
import { fillSheet } from '../lib/xlsFill';
import templateUrl from '../assets/bulk-payment-template.xls?url';

/** Export Bulk Payment on the Monthly unit report (chew, 8 Dec 2026): the button puts a tick box beside each unit,
 *  the bar above the table counts what is ticked, and Download writes the bank's own Bulk Invoice file
 *  (src/assets/bulk-payment-template.xls, the bank's file with its rows cleared) with one P line per ticked unit.
 *  Bank details come from each unit's owner profile (GET /api/portfolio/bank-details), loaded once when ticking starts;
 *  a unit that cannot be paid from the file (no bank details, a bank DuitNow has no code for, no payout) has its box
 *  greyed out with the reason beside it, and so has one already paid, or paid by a voucher of its own (`paidOff`). One
 *  file pays RM 50,000 at most (chew, 8 Dec 2026): more is split over several files (splitFiles), each listed under the
 *  bar, and Download saves them all.
 *  Paid (ownerPaidPick.tsx) ticks the units with the same boxes. */
export interface PickUnit { unitId: string; code: string; group: PayGroup; payout: number }
interface Bank { unitId: string; bank: string | null; accountNumber: string | null; holder: string | null }
/** Units being ticked beside the table, for the bank file or as paid. `problem`: why one cannot be, or null. */
export interface TickPick {
  picking: boolean; ticked: ReadonlySet<string>; toggle: (ids: string[], on: boolean) => void; stop: () => void;
  problem: (unitId: string) => string | null; ready: (unitId: string) => boolean; loaded: boolean; bar: ReactNode;
}

export function useBulkPick(month: string, units: PickUnit[], paidOff: (unitId: string) => string | null): TickPick & { start: () => Promise<void> } {
  const [picking, setPicking] = useState(false);
  const [banks, setBanks] = useState<Record<string, Bank> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const lines = useMemo(() => {
    const m = new Map<string, BulkLine>();
    if (!banks) return m;
    for (const u of units) {
      const b = banks[u.unitId];
      m.set(u.unitId, bulkLine({ unitId: u.unitId, code: u.code, group: u.group, payoutSen: u.payout, bank: b?.bank ?? null, accountNumber: b?.accountNumber ?? null, holder: b?.holder ?? null }, month));
    }
    return m;
  }, [banks, units, month]);

  /** Why a unit cannot be ticked, or null. While the bank details load, only the reasons known without them. */
  const problem = (unitId: string): string | null => {
    const paid = paidOff(unitId);
    if (paid) return paid;
    const l = lines.get(unitId);
    if (l) return l.problems.length ? l.problems.join('. ') : null;
    const u = units.find(x => x.unitId === unitId);
    if (!u) return null;
    return u.group === 'NONE' ? 'No contract, so no owner payout' : u.payout > 0 ? null : 'Owner payout is not above zero';
  };
  const ready = (unitId: string) => !!banks && !problem(unitId);
  // In the report's order, whatever order they were ticked in.
  const picked = units.filter(u => ticked.has(u.unitId) && ready(u.unitId)).map(u => lines.get(u.unitId)!);
  const total = fileTotal(picked);
  // One file pays RM 50,000 at most: more is split over several files.
  const files = useMemo(() => splitFiles(picked), [picked.map(l => l.unitId).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  async function start() {
    setPicking(true); setTicked(new Set()); setError(null);
    const ids = units.filter(u => u.group !== 'NONE').map(u => u.unitId);
    if (!ids.length) { setBanks({}); return; }
    setBanks(null);
    try {
      const r = await api.get<{ data: Bank[] }>('/portfolio/bank-details', { ids: ids.join(','), month });
      setBanks(Object.fromEntries(r.data.map(b => [b.unitId, b])));
    } catch (e) { setError(errorMessage(e, 'The bank details could not load.')); }
  }
  const stop = () => { setPicking(false); setTicked(new Set()); setBanks(null); setError(null); };
  const toggle = (ids: string[], on: boolean) => setTicked(s => {
    const n = new Set(s);
    for (const id of ids) if (!on) n.delete(id); else if (ready(id)) n.add(id);
    return n;
  });

  /** Save one file, or every file when `only` is left out (a moment apart, so the browser keeps each). */
  async function download(only?: number) {
    setBusy(true); setError(null);
    try {
      const [X, tpl] = await Promise.all([import('xlsx'), fetch(templateUrl).then(r => { if (!r.ok) throw new Error('The bank template could not load.'); return r.arrayBuffer(); })]);
      for (let i = 0; i < files.length; i++) {
        if (only !== undefined && i !== only) continue;
        const cfb = X.CFB.read(new Uint8Array(tpl), { type: 'array' });
        const entry = X.CFB.find(cfb, 'Workbook');
        if (!entry) throw new Error('The bank template is not an Excel 97-2003 file.');
        entry.content = fillSheet(Uint8Array.from(entry.content), { sheet: 'Data', firstRow: 2, rows: files[i].map(bulkRow) });
        const out: Uint8Array = X.CFB.write(cfb, { type: 'array' });
        saveBlob(out as BlobPart, bulkFileName(month, i + 1, files.length), 'application/vnd.ms-excel');
        if (only === undefined && i < files.length - 1) await new Promise(r => setTimeout(r, 400));
      }
    } catch (e) { setError(errorMessage(e, 'The file could not be made.')); }
    finally { setBusy(false); }
  }

  const bar = picking ? (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-solid border-line bg-card px-4 py-2.5">
      <span className="text-copy tabular-nums">
        <b>{plural(picked.length, 'unit')}</b> ticked · <b>{rm(total)}</b>
        {files.length > 1
          ? <span className="text-muted-ink"> · over {rm(FILE_LIMIT_SEN)}, so split into {files.length} files of {rm(FILE_LIMIT_SEN)} at most</span>
          : <span className="text-muted-ink">{!banks && !error ? ' · loading bank details…' : ` · tick the units to put in the bulk payment file (${rm(FILE_LIMIT_SEN)} a file at most)`}</span>}
      </span>
      {error && <span className="text-copy text-danger">{error}</span>}
      <span className="ml-auto flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={stop}>Cancel</Button>
        <Button variant="primary" size="sm" icon={<Icon name="Download" size="sm" />} onClick={() => void download()} loading={busy}
          disabled={!picked.length} disabledReason="Tick at least one unit first.">{files.length > 1 ? `Download ${files.length} files` : `Download ${bulkFileName(month)}`}</Button>
      </span>
      {files.length > 1 && (
        // Each file on its own too, in case the browser kept only the first of several downloads.
        <ul className="m-0 p-0 list-none w-full flex flex-wrap gap-x-5 gap-y-1 text-meta tabular-nums">
          {files.map((f, i) => (
            <li key={i} className="flex items-center gap-1.5">
              <button type="button" className="p-0 border-0 bg-transparent font-sans text-meta font-semibold text-ink underline cursor-pointer disabled:cursor-wait" disabled={busy}
                onClick={() => void download(i)}>{bulkFileName(month, i + 1, files.length)}</button>
              <span className="text-muted-ink">{plural(f.length, 'unit')} · {rm(fileTotal(f))}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  ) : null;

  return { picking, start, stop, ticked, toggle, problem, ready, loaded: !!banks, bar };
}

/** The tick box beside a unit, or beside a group's or the table's heading for every unit under it. */
export function PickBox({ ids, pick, label }: { ids: string[]; pick: TickPick; label: string }) {
  const can = ids.filter(pick.ready);
  const on = can.length > 0 && can.every(id => pick.ticked.has(id));
  const some = can.some(id => pick.ticked.has(id));
  const why = ids.length === 1 ? pick.problem(ids[0]) : null;
  return (
    <input type="checkbox" aria-label={label} title={why ?? (!pick.loaded ? 'Loading…' : undefined)}
      className="m-0 h-4 w-4 shrink-0 cursor-pointer accent-[var(--color-ink)] disabled:cursor-not-allowed"
      checked={on} disabled={!can.length} ref={el => { if (el) el.indeterminate = some && !on; }}
      onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
      onChange={() => pick.toggle(can, !on)} />
  );
}
