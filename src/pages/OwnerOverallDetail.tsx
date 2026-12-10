import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../lib/design-tokens';
import { amount, percent, plural, buildingName, personName, dateShort, rm } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { Segmented } from '../components/Metric';
import { CloseButton } from '../components/CloseButton';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { overallTotals, occupancyLabel, reportWords, stayCalc, movedText, movedCalc, GROUP_NAME, OWNER_BASE_NAME, type OverallFigures, type ReportGroup, type ReportItem, type ReportItems } from '../lib/ownerOverall';
import type { Stage } from '../lib/lockStages';
import { StayMoveDialog } from './StayMoveDialog';

/** The overall owner report's unit drawer: L1 breakdown, L2 full detail. Every figure comes from
 *  ownerOverall.ts; this file only lays them out. */

export type Level = 1 | 2;
export interface ReportRow extends OverallFigures {
  unitId: string; ownerId?: string; code: string; building: string; ownerName: string; group: ReportGroup; contractCode: string | null;
  lateItems?: { label: string; amount: number }[];
  /** What is in each amount (each stay, charge and owner adjustment), opened from its line; null on an older answer. */
  items?: ReportItems | null;
  /** The categories that list the unit, who locked each and when, its Airbnb reservations still to confirm (Revenue
   *  waits for them) and what is in each amount (Unit report locks). */
  steps?: Stage[]; locks?: Partial<Record<Stage, { by: string; at: string }>>; toConfirm?: number; hints?: Partial<Record<Stage, string>>;
  /** One unit under two listings shown as one row (src/lib/listingFold.ts): every listing's unit and code, main first.
   *  A lock on the row locks them all. Absent on a row of one listing. */
  unitIds?: string[]; listings?: string[];
}

/** "2 listings" on a row that stands for two listings of one unit, beside its building; empty on a row of one. */
export const listingsNote = (r: Pick<ReportRow, 'listings'>): string => ((r.listings?.length ?? 0) > 1 ? `${r.listings!.length} listings` : '');

export const LEVELS: { key: `${Level}`; label: string }[] = [
  { key: '1', label: 'L1 Breakdown' }, { key: '2', label: 'L2 Full detail' },
];

/** 1,234.56 with a real minus sign; `cents: false` gives 1,235. */
export const money = (sen: number, cents = true) => (sen < 0 ? `−${amount(-sen, { cents })}` : amount(sen, { cents }));
export const signed = (sen: number, cents = true) => (sen < 0 ? `−${amount(-sen, { cents })}` : `+${amount(sen, { cents })}`);

export function GainLoss({ sen, size = 'sm', cents = true }: { sen: number; size?: 'sm' | 'md'; cents?: boolean }) {
  return (
    <StatusBadge size={size} tone={sen < 0 ? 'critical' : 'success'}
      label={<span className="inline-flex items-center gap-0.5 tabular-nums whitespace-nowrap">
        {sen < 0 ? <Icon name="ArrowDown" size="sm" style={{ width: 12, height: 12 }} /> : <Icon name="ArrowUp" size="sm" style={{ width: 12, height: 12 }} />}
        {signed(sen, cents)}
      </span>} />
  );
}

export function unitStatus(r: OverallFigures): { label: string; tone: 'success' | 'critical' | 'neutral' } {
  // A long-term let has no nights (days 0): it is let, not vacant.
  if (r.nights === 0 && r.days > 0) return { label: 'Vacant', tone: 'neutral' };
  return r.gainLoss < 0 ? { label: 'Losing', tone: 'critical' } : { label: 'Gaining', tone: 'success' };
}

function Line({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="text-muted-ink">{label}{note && <span className="ml-1.5 text-meta text-faint">{note}</span>}</span>
      <span className={cx('tabular-nums whitespace-nowrap', tone ?? 'text-ink')}>{value}</span>
    </div>
  );
}

/** The head of a line that opens to list what is in it (chew, 3 Dec 2026: open a line to see all its income or
 *  deductions): the label, how many there are and the amount. A line with nothing to list stays plain. */
function OpenHead({ label, note, count, value, tone, open, onToggle }: {
  label: string; note?: string; count?: string; value: string; tone?: string; open: boolean; onToggle?: () => void;
}) {
  const body = (
    <>
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <span className="text-muted-ink group-hover:text-ink">{label}</span>
        {note && <span className="text-meta text-faint">{note}</span>}
        {onToggle && count && <span className="text-meta text-faint">{count}</span>}
        {onToggle && <Icon name={open ? 'ChevronUp' : 'ChevronDown'} size="sm" color="var(--color-faint)" />}
      </span>
      <span className={cx('tabular-nums whitespace-nowrap', tone ?? 'text-ink')}>{value}</span>
    </>
  );
  return onToggle
    ? <button type="button" aria-expanded={open} onClick={onToggle}
        className="group flex w-full items-baseline justify-between gap-3 bg-transparent border-none p-0 cursor-pointer text-left font-sans text-copy">{body}</button>
    : <div className="flex items-baseline justify-between gap-3">{body}</div>;
}

/** What is in an amount, each with its day (a stay's check-in to check-out), as the row adds them up. A stay the month
 *  cuts says under it what its part is worked out from ("RM 414.57 × 1/3 nights"); a stay whose guest moved to another
 *  unit, where they moved and this unit's share ("Moved to C-20-08 on 10/11 · RM 1,943.04 × 4/12 nights = RM 647.68").
 *  `onOpen`: a stay opens on double-click (or Enter) to move its income to the unit its guest moved to (chew, 8 Dec 2026). */
function ItemList({ items, signedAmounts, onOpen }: { items: ReportItem[]; signedAmounts?: boolean; onOpen?: (x: ReportItem) => void }) {
  return (
    <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 py-0 pr-0 pl-3 text-meta [border-left:2px_solid_var(--color-line-soft)]">
      {items.map((x, i) => {
        const open = onOpen && x.stayId ? () => onOpen(x) : undefined;
        return (
          <li key={i} className={cx('flex items-baseline justify-between gap-3', open && '-mx-1 cursor-pointer select-none rounded-[4px] px-1 hover:bg-muted focus-visible:bg-muted')}
            {...(open ? { tabIndex: 0, title: 'Double-click if the guest moved to another unit', onDoubleClick: open, onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter') open(); } } : {})}>
            <span className="min-w-0 text-muted-ink">
              {x.on && <span className="tabular-nums text-faint">{x.to ? `${dateShort(x.on)} – ${dateShort(x.to)}` : dateShort(x.on)} · </span>}
              {x.label}{x.note && <span className="text-faint"> · {x.note}</span>}
              {x.moved && <span className="block tabular-nums text-warning">{movedText(x.moved, dateShort)} · {movedCalc(x.moved, rm)}</span>}
              {!!x.pieces?.length && <span className="block tabular-nums text-faint">{stayCalc(x.pieces, rm)}</span>}
            </span>
            <span className="tabular-nums whitespace-nowrap text-ink">{signedAmounts ? signed(x.amount) : money(x.amount)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** "5 stays", "1 clean": how many are in a line; nothing for a line that is one sum (misc). */
const countOf = (items: ReportItem[], noun: string) => (noun && items.length ? plural(items.length, noun) : undefined);

interface Deduction { key: string; label: string; value: number; items: ReportItem[]; noun: string }

function Section({ title, level, children }: { title: string; level: Level; children: ReactNode }) {
  return (
    <section className="px-5 py-4 [border-top:1px_solid_var(--color-line-soft)]">
      <h3 className="mb-2 flex items-center gap-2 text-caption font-semibold uppercase tracking-[0.09em] text-muted-ink">
        {title}<span className="ml-auto rounded-[4px] bg-muted px-1.5 text-caption tracking-normal text-faint">L{level}</span>
      </h3>
      {children}
    </section>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-control border border-solid border-line-soft bg-page px-3 py-2 min-w-0">
      <div className="text-caption font-semibold uppercase tracking-[0.09em] text-muted-ink">{label}</div>
      <div className={cx('text-copy font-semibold tabular-nums truncate', tone ?? 'text-ink')}>{value}</div>
    </div>
  );
}

const avg = (rows: ReportRow[], pick: (r: ReportRow) => number) => (rows.length ? rows.reduce((n, r) => n + pick(r), 0) / rows.length : 0);

export function OwnerOverallDetail({ row, all, level, onLevel, onClose, onStep, position, total, mayMove, onChanged }: {
  row: ReportRow; all: ReportRow[]; level: Level; onLevel: (l: Level) => void; onClose: () => void;
  onStep: (by: -1 | 1) => void; position: number; total: number;
  /** Whether this person may move a stay's income to another unit (who may lock Revenue), and what to do after. */
  mayMove?: boolean; onChanged?: () => void;
}) {
  const r = row, lt = r.contract === 'LT', st = unitStatus(r), w = reportWords(r.group);
  // The lines opened to list what is in them; they stay open from unit to unit (Previous, Next).
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) => () => setOpen(o => { const n = new Set(o); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  // The stay opened to move its income to another unit (Move to another unit).
  const [moving, setMoving] = useState<string | null>(null);
  const it = r.items;
  const bills = it ? [...it.electricity, ...it.water, ...it.internet, ...it.sewerage].sort((a, b) => (a.on ?? '').localeCompare(b.on ?? '')) : [];
  // Full detail splits utilities into its bills.
  const utilityItems: Deduction[] = level === 2
    ? [{ key: 'electricity', label: 'Electricity', value: r.electricity, items: it?.electricity ?? [], noun: 'bill' },
      { key: 'water', label: 'Water', value: r.water, items: it?.water ?? [], noun: 'bill' },
      { key: 'internet', label: 'Internet', value: r.internet, items: it?.internet ?? [], noun: 'bill' },
      { key: 'sewerage', label: 'Indah Water', value: r.sewerage, items: it?.sewerage ?? [], noun: 'bill' }]
    : [{ key: 'utilities', label: 'Utilities', value: r.utilities, items: bills, noun: 'bill' }];
  const deductionItems: Deduction[] = [{ key: 'cleaning', label: 'Cleaning', value: r.cleaning, items: it?.cleaning ?? [], noun: 'clean' }, ...utilityItems,
    { key: 'additional', label: 'Additional deduction', value: r.additional, items: it?.additional ?? [], noun: 'item' },
    { key: 'misc', label: 'Misc. charges', value: r.misc, items: it?.misc ?? [], noun: '' }];
  const biggest = Math.max(1, ...deductionItems.map(d => d.value));
  const income = it?.income ?? [];
  // The split bar: what the deductions took, what the owner is owed, and what is left (nothing when losing).
  const scale = Math.max(r.revenue, r.deductions + r.ownerBase + r.topUp, 1);
  const width = (v: number) => `${(Math.max(v, 0) / scale) * 100}%`;

  const peers = all.filter(x => x.group === r.group);
  const rank = [...peers].sort((a, b) => b.gainLoss - a.gainLoss).findIndex(x => x.unitId === r.unitId) + 1;
  const building = all.filter(x => x.building === r.building);
  const peerTotals = overallTotals(peers);
  const delta = (v: number, base: number, text: string) => (
    <span className={cx('tabular-nums text-meta', v - base < 0 ? 'text-danger' : 'text-success')}>{text}</span>
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      <header className="sticky top-0 z-[1] bg-card px-5 pt-4 pb-3 [border-bottom:1px_solid_var(--color-line)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-caption font-semibold uppercase tracking-[0.09em] text-muted-ink">{GROUP_NAME[r.group]}{r.contractCode && ` · ${r.contractCode}`}</div>
            <h2 id="owner-overall-unit" className="text-title font-semibold truncate">{r.code}</h2>
            <div className="text-meta text-muted-ink truncate">{buildingName(r.building)} · {personName(r.ownerName)}</div>
            {listingsNote(r) && <div className="text-meta text-muted-ink truncate" title={r.listings!.join(', ')}>One unit, {listingsNote(r)}: {r.listings!.join(', ')}</div>}
            <div className="mt-1.5"><StatusBadge size="sm" tone={st.tone} label={st.label} /></div>
          </div>
          <CloseButton onClick={onClose} />
        </div>
        <Segmented label="Detail level" className="mt-3" value={`${level}`} onChange={k => onLevel(Number(k) as Level)} options={LEVELS} />
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto text-copy">
        <div className="px-5 py-4">
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="text-caption font-semibold uppercase tracking-[0.09em] text-muted-ink">{w.result}</div>
              <div className="mt-1"><GainLoss sen={r.gainLoss} size="md" /></div>
            </div>
            <div className="text-right text-meta text-muted-ink">
              {r.days ? <>
                <div>{occupancyLabel(r.occupancy)} occupancy</div>
                <div><span className="tabular-nums text-ink">{r.nights}</span> of {r.days} nights booked</div>
              </> : <div>Let by the month</div>}
            </div>
          </div>
          <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-muted" role="img"
            aria-label={`Revenue ${money(r.revenue)}: deductions ${money(r.deductions)}, owner base ${money(r.ownerBase)}${r.topUp ? `, top-up ${money(r.topUp)}` : ''}, kept ${money(Math.max(r.gainLoss - r.late, 0))}`}>
            <span className="h-full bg-warning-line" style={{ width: width(r.deductions) }} />
            {/* A yearly-GRR top-up is the owner's too: drawn with the owner base, so the parts still make up the revenue. */}
            <span className="h-full bg-info-line" style={{ width: width(r.ownerBase + r.topUp) }} />
            {/* The month's own split of its revenue: a late change from an earlier month is listed below, not drawn here. */}
            <span className="h-full bg-success-line" style={{ width: width(r.gainLoss - r.late) }} />
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-meta text-muted-ink">
            <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-[2px] bg-warning-line" />Deductions</span>
            <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-[2px] bg-info-line" />{r.topUp ? 'Owner base + top-up' : 'Owner base'}</span>
            <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-[2px] bg-success-line" />Kept</span>
            {r.gainLoss < 0 && <span className="text-danger">Short by {money(-r.gainLoss)}</span>}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <Tile label="Revenue" value={r.revenue ? money(r.revenue) : '—'} />
            <Tile label="Deduction" value={money(r.deductions)} />
            <Tile label="Payout" value={money(r.payout)} />
          </div>
        </div>

        <Section title="Revenue and profitability" level={1}>
          <div className="py-1.5">
            <OpenHead label={w.income} count={countOf(income, income.every(x => x.to) ? 'stay' : 'item')} value={r.revenue ? money(r.revenue) : '—'}
              tone={r.revenue ? undefined : 'text-faint'} open={open.has('income')} onToggle={income.length ? toggle('income') : undefined} />
            {open.has('income') && income.length > 0 && <ItemList items={income} onOpen={mayMove ? x => setMoving(x.stayId ?? null) : undefined} />}
          </div>
          <Line label={w.net} value={money(r.gp)} tone={r.gp < 0 ? 'text-danger' : undefined} />
          {r.late !== 0 && (
            <div className="py-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-muted-ink">Late changes from locked months</span>
                <span className={cx('tabular-nums', r.late < 0 ? 'text-danger' : 'text-ink')}>{signed(r.late)}</span>
              </div>
              {(r.lateItems ?? []).map((x, i) => (
                <div key={`${i}-${x.label}`} className="mt-0.5 flex items-baseline justify-between gap-3 text-meta text-muted-ink">
                  <span>{x.label}</span><span className="tabular-nums">{signed(x.amount)}</span>
                </div>
              ))}
            </div>
          )}
          <Line label={w.result} value={signed(r.gainLoss)} tone={r.gainLoss < 0 ? 'text-danger' : 'text-success'} />
          {/* Gain / Loss split (part 3): the agent's part of the operator's share, and what the company keeps. */}
          {r.agent !== 0 && <Line label="Agent" value={money(r.agent)} note={`GP × ${r.agentPct ?? 0}%`} />}
          <Line label={w.company} value={signed(r.company)} tone={r.company < 0 ? 'text-danger' : 'text-success'} note={r.agent !== 0 ? `${w.result} less the agent` : undefined} />
        </Section>
        <Section title="Itemized deductions" level={1}>
          {deductionItems.map(d => (
            <div key={d.key} className="py-1.5">
              <OpenHead label={d.label} count={countOf(d.items, d.noun)} value={d.value ? money(d.value) : '—'} tone={d.value ? undefined : 'text-faint'}
                open={open.has(d.key)} onToggle={d.items.length ? toggle(d.key) : undefined} />
              <div className="mt-1 h-1 rounded-full bg-muted overflow-hidden"><span className="block h-full bg-warning-line" style={{ width: `${(d.value / biggest) * 100}%` }} /></div>
              {open.has(d.key) && d.items.length > 0 && <ItemList items={d.items} />}
            </div>
          ))}
          <div className="mt-2 flex items-baseline justify-between pt-2 font-semibold [border-top:1px_dashed_var(--color-line)]">
            <span>{w.deduction}</span><span className="tabular-nums">{money(r.deductions)}</span>
          </div>
        </Section>
        <Section title="Owner payout split" level={1}>
          <Line label="Owner %" value={lt ? '—' : `${r.ownerPct}%`} note={lt ? `not used on ${GROUP_NAME[r.group].toLowerCase()}` : 'of GP'} tone={lt ? 'text-faint' : undefined} />
          <Line label={OWNER_BASE_NAME[r.group]} value={r.ltGrr ? money(r.ltGrr) : '—'} tone={r.ltGrr ? undefined : 'text-faint'} />
          <Line label="O1" value={r.o1 ? money(r.o1) : '—'} note={lt ? undefined : 'GP × owner %'} tone={r.o1 ? undefined : 'text-faint'} />
          {(r.topUp !== 0 || r.grrTracker) && <Line label="Yearly GRR top-up" value={r.topUp ? money(r.topUp) : '—'} tone={r.topUp ? undefined : 'text-faint'}
            note={r.grrTracker ? `earned ${money(r.grrTracker.earned)} − received before ${money(r.grrTracker.before)} − O1` : undefined} />}
          <div className="py-1.5">
            <OpenHead label="O2" note="adjustments" count={countOf(it?.o2 ?? [], 'item')} value={r.o2 ? money(r.o2) : '—'}
              tone={r.o2 < 0 ? 'text-danger' : r.o2 ? undefined : 'text-faint'} open={open.has('o2')} onToggle={it?.o2.length ? toggle('o2') : undefined} />
            {open.has('o2') && !!it?.o2.length && <ItemList items={it.o2} signedAmounts />}
          </div>
          <div className="mt-2 flex items-baseline justify-between rounded-control bg-muted px-3 py-2 font-semibold">
            <span>Final owner payout</span><span className="tabular-nums text-heading">{money(r.payout)}</span>
          </div>
        </Section>

        {level === 2 && <>
          <Section title="How the numbers are worked out" level={2}>
            <Ledger rows={[
              ['', w.income, money(r.revenue)],
              ...deductionItems.map((d): LedgerRow => ['−', d.label, money(d.value)]),
              ['=', w.net, money(r.gp), true],
              ...(lt ? [] : [['×', `Owner share ${r.ownerPct}% gives O1`, money(r.o1)] as LedgerRow]),
              ['−', lt ? `Owner base = ${OWNER_BASE_NAME[r.group].toLowerCase()}` : r.o1 >= r.ltGrr ? `Owner base = O1 (GRR is ${money(r.ltGrr)})` : `Owner base = GRR (O1 is ${money(r.o1)})`, money(r.ownerBase)],
              ...(r.topUp ? [['−', 'GRR top-up (yearly guarantee tracker)', money(r.topUp)] as LedgerRow] : []),
              ...(r.late ? [['+', 'Late changes from locked months', signed(r.late)] as LedgerRow] : []),
              ['=', w.result, signed(r.gainLoss), true],
              ...(r.agent ? [['−', `Agent: GP × ${r.agentPct ?? 0}%`, money(r.agent)] as LedgerRow, ['=', w.company, signed(r.company), true] as LedgerRow] : []),
            ]} />
            <p className="mt-3 rounded-control px-3 py-2 text-meta text-muted-ink [border:1px_dashed_var(--color-line)]">
              Owner payout = owner base {money(r.ownerBase)}{r.topUp ? ` + top-up ${money(r.topUp)}` : ''} {r.o2 < 0 ? '−' : '+'} O2 {money(Math.abs(r.o2))} = <span className="font-semibold text-ink">{money(r.payout)}</span>.
              O2 is passed to the owner and does not change {w.result.toLowerCase()}.
            </p>
          </Section>
          {r.days > 0 && <Section title="Nights and unit economics" level={2}>
            <Line label="Nights booked" value={`${r.nights} / ${r.days}`} note={occupancyLabel(r.occupancy)} />
            <Line label="Revenue per booked night" value={r.nights ? money(r.revPerNight) : '—'} />
            <Line label="Cleaning per booked night" value={r.nights ? money(Math.round(r.cleaning / r.nights)) : '—'} />
            <Line label="Utilities per day" value={money(Math.round(r.utilities / r.days))} note={`all ${r.days} days`} />
            <Line label="Deductions / revenue" value={r.revenue ? percent((r.deductions / r.revenue) * 100) : '—'} />
          </Section>}
          <Section title="Compared with other units" level={2}>
            <p className="mb-1 text-meta text-muted-ink">Against the {plural(peers.length, `${GROUP_NAME[r.group].toLowerCase()} unit`)}</p>
            <Line label={`${w.result} rank`} value={`#${rank} of ${peers.length}`} />
            {r.days > 0 && <div className="flex items-baseline justify-between gap-3 py-1.5">
              <span className="text-muted-ink">Occupancy vs average<span className="ml-1.5 text-meta text-faint">{occupancyLabel(peerTotals.occupancy)}</span></span>
              {delta(r.occupancy, peerTotals.occupancy, `${r.occupancy - peerTotals.occupancy < 0 ? '−' : '+'}${Math.abs(r.occupancy - peerTotals.occupancy).toFixed(2)} pts`)}
            </div>}
            <div className="flex items-baseline justify-between gap-3 py-1.5">
              <span className="text-muted-ink">Revenue vs average<span className="ml-1.5 text-meta text-faint">{money(Math.round(avg(peers, x => x.revenue)))}</span></span>
              {delta(r.revenue, avg(peers, x => x.revenue), signed(Math.round(r.revenue - avg(peers, x => x.revenue))))}
            </div>
            <div className="flex items-baseline justify-between gap-3 py-1.5">
              <span className="text-muted-ink">{w.result} vs average<span className="ml-1.5 text-meta text-faint">{signed(Math.round(avg(peers, x => x.gainLoss)))}</span></span>
              {delta(r.gainLoss, avg(peers, x => x.gainLoss), signed(Math.round(r.gainLoss - avg(peers, x => x.gainLoss))))}
            </div>
            <Line label="Same building average" note={`${buildingName(r.building)} · ${plural(building.length, 'unit')}`}
              value={signed(Math.round(avg(building, x => x.gainLoss)))} tone={avg(building, x => x.gainLoss) < 0 ? 'text-danger' : 'text-success'} />
          </Section>
        </>}

        {level === 1 && (
          <div className="px-5 pb-5 pt-1">
            <Button variant="secondary" size="sm" className="w-full" onClick={() => onLevel(2)}>Show full detail (L2)</Button>
          </div>
        )}
      </div>

      {moving && <StayMoveDialog stayId={moving} onClose={() => setMoving(null)} onDone={() => { setMoving(null); onChanged?.(); }} />}
      <footer className="flex items-center justify-between gap-2 px-5 py-3 [border-top:1px_solid_var(--color-line)]">
        <Button variant="secondary" size="sm" icon={<Icon name="ArrowUp" size="sm" />} disabled={position <= 1} onClick={() => onStep(-1)}>Previous</Button>
        <span className="text-meta text-muted-ink tabular-nums">{position} / {total}</span>
        <Button variant="secondary" size="sm" icon={<Icon name="ArrowDown" size="sm" />} disabled={position >= total} onClick={() => onStep(1)}>Next</Button>
      </footer>
    </div>
  );
}

type LedgerRow = [op: string, label: string, value: string, strong?: boolean];
function Ledger({ rows }: { rows: LedgerRow[] }) {
  return (
    <div>
      {rows.map(([op, label, value, strong], i) => (
        <div key={i} className={cx('grid grid-cols-[1.25rem_1fr_auto] items-baseline gap-2 py-1', strong && 'mt-1 pt-2 font-semibold [border-top:1px_solid_var(--color-line)]')}>
          <span className="text-faint">{op}</span>
          <span className={strong ? 'text-ink' : 'text-muted-ink'}>{label}</span>
          <span className="tabular-nums">{value}</span>
        </div>
      ))}
    </div>
  );
}
