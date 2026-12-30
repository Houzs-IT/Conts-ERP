import { useMemo, useState } from 'react';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { FileDropRow } from '../../components/Attachments';
import { useToast } from '../../components/Toast';
import { useApi } from '../../lib/useApi';
import { api, errorMessage } from '../../lib/api';
import { plural } from '../../lib/format';
import { parseCsv, readXlsx } from '../../lib/sheets';
import {
  IMPORT_FIELDS, guessMapping, maskedCode, planImport, splitHeader,
  type ExistingAccess, type ImportField, type ImportUnit, type Mapping, type PlannedItem, type SkippedRow,
} from '../../lib/accessImport';
import { Labeled, Select } from './shared';

/** Fills in the access items a unit lacks from a StreamHost export. The file is read here in the browser: only the
 *  ticked items are sent, one by one through the same endpoint as "Add access", so each is checked and in History. */

interface PickedFile { name: string; header: string[]; rows: unknown[][]; firstRow: number }
interface SaveResult { saved: number; failed: { key: string; name: string; message: string }[] }

const NO_COLUMN = '';
const UNITS_PATH = '/units?pageSize=500';
const ACCESS_PATH = '/access-credentials';

async function readGrid(file: File): Promise<unknown[][]> {
  if (!/\.xlsx$/i.test(file.name)) return parseCsv(await file.text());
  const data = await file.arrayBuffer();
  const { names } = await readXlsx(data, []);
  const { sheets } = await readXlsx(data, names);
  const rows = names.map(name => sheets[name] ?? []).find(sheet => sheet.length > 1) ?? [];
  const grid: unknown[][] = [];
  for (const { row, cells } of rows) grid[row - 1] = cells;
  return Array.from(grid, cells => cells ?? []);
}

function groupByUnit(items: PlannedItem[]): PlannedItem[][] {
  const groups = new Map<string, PlannedItem[]>();
  for (const item of items) groups.set(item.unitId, [...(groups.get(item.unitId) ?? []), item]);
  return [...groups.values()].sort(([a], [b]) => a.buildingName.localeCompare(b.buildingName) || a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
}

export default function AccessImport({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const units = useApi<{ data: ImportUnit[] }>(UNITS_PATH);
  const access = useApi<{ data: ExistingAccess[] }>(ACCESS_PATH);
  const toast = useToast();
  const [file, setFile] = useState<PickedFile | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  /** Only what was changed by hand: the rest follows each item's own suggestion. */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<SaveResult | null>(null);

  const plan = useMemo(() => file && units.data && access.data && mapping.unit !== undefined
    ? planImport(file.rows, mapping, file.firstRow, units.data.data, access.data.data) : null,
  [file, mapping, units.data, access.data]);
  const isTicked = (item: PlannedItem) => ticks[item.key] ?? item.preselected;
  const chosen = plan?.items.filter(isTicked) ?? [];
  const groups = groupByUnit(plan?.items ?? []);
  const newUnits = groups.filter(([first]) => first.preselected);
  const partUnits = groups.filter(([first]) => !first.preselected);
  const loadError = units.error || access.error;

  async function pick(files: FileList) {
    const picked = files[0];
    if (!picked) return;
    setReadError(null); setResult(null); setTicks({}); setFile(null);
    try {
      const { header, rows, firstRow } = splitHeader(await readGrid(picked));
      if (rows.length === 0) { setReadError(`${picked.name} has no rows.`); return; }
      setFile({ name: picked.name, header, rows, firstRow });
      setMapping(guessMapping(header));
    } catch { setReadError(`${picked.name} could not be read. Choose the CSV or .xlsx file exactly as StreamHost exported it.`); }
  }

  function setColumn(field: ImportField, value: string) {
    setTicks({});
    setMapping(m => ({ ...m, [field]: value === NO_COLUMN ? undefined : Number(value) }));
  }
  const tick = (items: PlannedItem[], on: boolean) => setTicks(t => ({ ...t, ...Object.fromEntries(items.map(i => [i.key, on])) }));

  async function save() {
    if (!file || !units.data) return;
    setResult(null); setProgress({ done: 0, total: chosen.length });
    const outcome: SaveResult = { saved: 0, failed: [] };
    try {
      // Someone may have added a code since the page loaded, so check against what is recorded now.
      const now = await api.get<{ data: ExistingAccess[] }>(ACCESS_PATH);
      const stillNew = new Set(planImport(file.rows, mapping, file.firstRow, units.data.data, now.data).items.map(i => i.key));
      for (const [index, item] of chosen.entries()) {
        const name = `${item.buildingName} ${item.unitNumber}, ${item.what}`;
        if (!stillNew.has(item.key)) outcome.failed.push({ key: item.key, name, message: 'Someone added this in the meantime, so it was left as it is.' });
        else {
          try { await api.post(ACCESS_PATH, item.body); outcome.saved += 1; }
          catch (e) { outcome.failed.push({ key: item.key, name, message: errorMessage(e, 'Not saved. Try again.') }); }
        }
        setProgress({ done: index + 1, total: chosen.length });
      }
      // What failed stays ticked, so pressing the button again retries just that.
      setTicks(Object.fromEntries(outcome.failed.map(f => [f.key, true])));
      setResult(outcome);
      if (outcome.saved > 0) toast({ tone: 'success', title: `${plural(outcome.saved, 'access item')} added.`, body: 'Each one is in History; the codes are not.' });
      access.reload(); onSaved();
    } catch (e) { setReadError(errorMessage(e, 'Nothing was saved. Try again.')); }
    finally { setProgress(null); }
  }

  const busy = progress !== null;
  return (
    <Card>
      <div className="flex flex-col gap-4 p-5 max-md:p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1 min-w-0">
            <span className="text-copy font-semibold">Import access codes from a file</span>
            <span className="text-meta text-muted-ink">In StreamHost, open Buildings and press Export, then choose that file here. It only adds what a unit is missing and never changes a code that is already recorded. Do not open and save the file in Excel first, because Excel drops a 0 at the front of a code.</span>
          </div>
          <Button size="sm" variant="secondary" disabled={busy} onClick={onClose}>Close</Button>
        </div>

        <FileDropRow label="Choose the exported file" hint="CSV or .xlsx" chosen={file?.name} disabled={busy} accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onPick={files => void pick(files)} />
        {readError && <p role="alert" className="m-0 text-copy text-critical">{readError}</p>}
        {loadError && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-copy text-critical">
            Could not load the units and codes to compare with.
            <Button size="sm" variant="secondary" onClick={() => { units.reload(); access.reload(); }}>Try again</Button>
          </div>
        )}
        {file && !plan && !loadError && mapping.unit !== undefined && <p className="m-0 text-copy text-muted-ink">Comparing with the units…</p>}

        {file && (
          <details open={mapping.unit === undefined || Object.values(mapping).filter(c => c !== undefined).length < 5}>
            <summary className="cursor-pointer py-3 md:py-1.5 text-copy font-medium">Columns in the file</summary>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
              {IMPORT_FIELDS.map(({ field, label }) => (
                <Labeled key={field} label={field === 'unit' ? `${label} (required)` : label}>
                  <Select label={label} disabled={busy} value={mapping[field] === undefined ? NO_COLUMN : String(mapping[field])} onChange={value => setColumn(field, value)}
                    options={[{ value: NO_COLUMN, label: 'Not in the file' }, ...file.header.map((name, column) => ({ value: String(column), label: name || `Column ${column + 1}` }))]} />
                </Labeled>
              ))}
            </div>
          </details>
        )}
        {file && mapping.unit === undefined && <p className="m-0 text-copy">Choose which column has the unit.</p>}

        {plan && (
          <>
            <p className="m-0 text-copy">
              {plural(plan.unitsInFile, 'unit')} in the file match. {plan.items.length === 0 ? 'Nothing is missing for them.' : `${plural(plan.items.length, 'item')} can be added.`}
              {plan.alreadyRecorded > 0 && ` ${plural(plan.alreadyRecorded, 'item')} already recorded, left as they are.`}
            </p>
            <UnitList title="Units with nothing recorded" groups={newUnits} isTicked={isTicked} onTick={tick} disabled={busy} />
            <UnitList title="Units that already have some access" note="Not ticked: the missing item may have been left out on purpose. Tick what you want to add." groups={partUnits} isTicked={isTicked} onTick={tick} disabled={busy} />
            <SkippedList rows={plan.skipped} />
          </>
        )}

        {result && result.failed.length > 0 && (
          <div role="alert" className="flex flex-col gap-1 text-copy">
            <span className="font-semibold">{plural(result.failed.length, 'item')} not added</span>
            <ul className="m-0 pl-5">{result.failed.map(f => <li key={f.key}>{f.name}: {f.message}</li>)}</ul>
          </div>
        )}
        {plan && plan.items.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="primary" loading={busy} disabled={chosen.length === 0} disabledReason="Tick at least one item" onClick={() => void save()}>
              {`Add ${plural(chosen.length, 'item')} to ${plural(new Set(chosen.map(i => i.unitId)).size, 'unit')}`}
            </Button>
            {progress && <span role="status" className="text-meta text-muted-ink">{progress.done} of {progress.total} done. Keep this page open.</span>}
          </div>
        )}
      </div>
    </Card>
  );
}

function UnitList({ title, note, groups, isTicked, onTick, disabled }: {
  title: string; note?: string; groups: PlannedItem[][]; isTicked: (item: PlannedItem) => boolean; onTick: (items: PlannedItem[], on: boolean) => void; disabled: boolean;
}) {
  if (groups.length === 0) return null;
  const all = groups.flat();
  const everyTicked = all.every(isTicked);
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-copy font-semibold">{title} ({groups.length})</span>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onTick(all, !everyTicked)}>{everyTicked ? 'Untick all' : 'Tick all'}</Button>
      </div>
      {note && <span className="text-meta text-muted-ink">{note}</span>}
      <ul className="m-0 p-0 list-none rounded-control border border-solid border-line">
        {groups.map(items => (
          <li key={items[0].unitId} className="flex flex-col gap-1 py-2 px-3 [&+li]:[border-top:1px_solid_var(--color-line-soft)]">
            <span className="text-copy font-medium">{items[0].buildingName} {items[0].unitNumber}</span>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4">
              {items.map(item => (
                <label key={item.key} className="flex items-start gap-2 min-h-11 md:min-h-8 py-1 text-copy cursor-pointer">
                  <input type="checkbox" className="mt-1" checked={isTicked(item)} disabled={disabled} onChange={e => onTick([item], e.target.checked)} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {item.what} <span className="text-muted-ink">{maskedCode(item.secret)}</span>
                    {item.warning && <span className="block text-meta text-critical">{item.warning}</span>}
                  </span>
                </label>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SkippedList({ rows }: { rows: SkippedRow[] }) {
  if (rows.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer py-3 md:py-1.5 text-copy font-medium">Left out ({rows.length})</summary>
      <ul className="m-0 pl-5 text-copy">
        {rows.map((r, i) => <li key={i}>{r.unit}: {r.reason}{r.row > 0 && <span className="text-muted-ink"> Row {r.row}</span>}</li>)}
      </ul>
    </details>
  );
}
