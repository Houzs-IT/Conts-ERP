import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Link2 } from 'lucide-react';
import { useMatchBankGroup, type BankLine, type LedgerEntry } from './bank-queries';
import { ICON, fmt, btn, softText, danger, good, refusalText } from './settlement-ui';
import { dropReturnPicks, peekReturnPicks, rememberReturnPicks } from '../../lib/returnScroll';

export type ReconcilePick = {
  pickedLines: number[];
  pickedEntries: string[];
  toggleLine: (id: number) => void;
  toggleEntry: (jeNo: string) => void;
  clear: () => void;
  keepForReturn: () => void;
};

const Ctx = createContext<ReconcilePick | null>(null);
export const ReconcilePickContext = Ctx;

export const useReconcilePick = (): ReconcilePick => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useReconcilePick must be used within <ReconcilePickProvider>');
  return v;
};

export const byDateThenLine = <T extends { booked_on: string; line_no: number }>(lines: T[]): T[] =>
  [...lines].sort((a, b) => String(a.booked_on).localeCompare(String(b.booked_on)) || a.line_no - b.line_no);

export const ReconcilePickProvider = ({ lines, entries, ready = true, children }: { lines: BankLine[]; entries: LedgerEntry[]; ready?: boolean; children: React.ReactNode }) => {
  const [ticked, setTicked] = useState<number[]>(() => peekReturnPicks()?.lines ?? []);
  const [tickedEntries, setTickedEntries] = useState<string[]>(() => peekReturnPicks()?.entries ?? []);
  useEffect(() => { dropReturnPicks(); }, []);
  const listedLines = useMemo(() => new Set(lines.map((l) => l.id)), [lines]);
  const listedEntries = useMemo(() => new Set(entries.map((e) => e.jeNo)), [entries]);
  const pickedLines = useMemo(() => ticked.filter((id) => listedLines.has(id)), [ticked, listedLines]);
  const pickedEntries = useMemo(() => tickedEntries.filter((je) => listedEntries.has(je)), [tickedEntries, listedEntries]);
  useEffect(() => {
    if (!ready) return;
    setTicked((was) => (was.every((id) => listedLines.has(id)) ? was : was.filter((id) => listedLines.has(id))));
    setTickedEntries((was) => (was.every((je) => listedEntries.has(je)) ? was : was.filter((je) => listedEntries.has(je))));
  }, [ready, listedLines, listedEntries]);
  const value = useMemo<ReconcilePick>(() => ({
    pickedLines,
    pickedEntries,
    toggleLine: (id) => setTicked((was) => (was.includes(id) ? was.filter((x) => x !== id) : [...was, id])),
    toggleEntry: (je) => setTickedEntries((was) => (was.includes(je) ? was.filter((x) => x !== je) : [...was, je])),
    clear: () => { setTicked([]); setTickedEntries([]); },
    keepForReturn: () => rememberReturnPicks({ lines: pickedLines, entries: pickedEntries }),
  }), [pickedLines, pickedEntries]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <MatchBar lines={lines} entries={entries} />
    </Ctx.Provider>
  );
};

const MatchBar = ({ lines, entries }: { lines: BankLine[]; entries: LedgerEntry[] }) => {
  const pick = useReconcilePick();
  const group = useMatchBankGroup();
  const ticks = `${pick.pickedLines.join(',')}|${pick.pickedEntries.join(',')}`;
  const [sentWith, setSentWith] = useState<string | null>(null);
  if (pick.pickedLines.length === 0 && pick.pickedEntries.length === 0) return null;

  const chosenLines = lines.filter((l) => pick.pickedLines.includes(l.id));
  const chosenEntries = entries.filter((e) => pick.pickedEntries.includes(e.jeNo));
  const linesSen = chosenLines.reduce((s, l) => s + l.amount_sen, 0);
  const entriesSen = chosenEntries.reduce((s, e) => s + (e.debitSen - e.creditSen), 0);
  const oneSide = chosenLines.length <= 1 || chosenEntries.length <= 1;
  const agrees = chosenLines.length > 0 && chosenEntries.length > 0 && linesSen === entriesSen && oneSide;
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : (word === 'entry' ? 'ies' : 's')}`.replace('entryies', 'entries');

  return (
    <div role="region" aria-label="Match the ticked movements and entries" className="pr-4 lg:pr-36"
      style={{
        position: 'sticky', bottom: 0, zIndex: 20, marginTop: 'var(--space-3)',
        display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap',
        paddingTop: 'var(--space-2)', paddingBottom: 'var(--space-2)', paddingLeft: 'var(--space-4)', background: 'var(--c-paper, var(--hz-c-surface))',
        borderTop: '2px solid var(--c-ink, #221f20)', boxShadow: '0 -4px 12px rgba(0,0,0,0.08)', fontSize: 'var(--fs-13)',
      }}>
      <span>
        <b>{n(chosenLines.length, 'movement')}</b> · {fmt(linesSen)}
        {' — '}
        <b>{n(chosenEntries.length, 'entry')}</b> · {fmt(entriesSen)}
      </span>
      <span style={{ color: agrees ? good : danger }}>
        {chosenLines.length === 0 && 'Tick the movement(s) above.'}
        {chosenLines.length > 0 && chosenEntries.length === 0 && 'Tick the entry (or entries) below.'}
        {chosenLines.length > 0 && chosenEntries.length > 0 && linesSen !== entriesSen && `${fmt(linesSen - entriesSen)} out — the totals must agree.`}
        {!oneSide && ' Several movements to several entries is two matches; do one side at a time.'}
        {agrees && 'The totals agree.'}
      </span>
      <span style={{ flex: 1 }} />
      <button type="button" style={btn(true, !agrees || group.isPending)} disabled={!agrees || group.isPending}
        onClick={() => {
          setSentWith(ticks);
          group.mutate({ lineIds: pick.pickedLines, jeNos: pick.pickedEntries }, { onSuccess: () => pick.clear() });
        }}>
        <Link2 {...ICON} /> {group.isPending ? 'Matching…' : 'These are that entry'}
      </button>
      <button type="button" style={{ ...btn(), padding: '2px 8px' }} onClick={pick.clear}>Clear</button>
      {group.isError && sentWith === ticks && <span style={{ ...softText, color: danger, width: '100%' }}>{refusalText(group.error, 'That was not accepted.')}</span>}
    </div>
  );
};
