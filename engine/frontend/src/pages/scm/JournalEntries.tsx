// ----------------------------------------------------------------------------
// JournalEntries — the Journal page grouped per entry, the AutoCount way
// (owner 2026-09-14, from his screenshots: the journal list, 660 rows, should
// group the lines under their entry — date / entry / references / description
// once, then the account lines; docs/bugs/0935). Every entry of the period is
// a group: its header row carries the date, the number, the journal, Ref. 1
// and Ref. 2 (the GL page's own references, acc/journal-refs), the narration,
// the totals and the status; beneath it one row per line — the account (code
// over name), the party, the note, debit or credit. Tapping the header opens
// the entry's card (Post / Reverse / Copy / Edit); "New manual journal" opens
// the draft form. Reversed entries and their contras are listed and marked —
// the journal keeps the record (docs/bugs/0923); the GL page leaves them out.
//
// The filters live in the URL (/scm/accounting?tab=je&from=…&to=…&source=…
// &journal=…&unit=…&project=…) so a period can be handed on as a link; the search box filters
// what is loaded.
// ----------------------------------------------------------------------------

import { useEffect, useMemo, useRef, useState } from 'react';
import { isString, useListMemory } from '../../hooks/useListMemory';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@2990s/design-system';
import { Download } from 'lucide-react';
import { ProjectPicker, UnitPicker } from '../../conts/Pickers';
import { DateField } from '../../vendor/scm/components/DateField';
import { useAccounts } from '../../vendor/scm/lib/accounting-queries';
import { fetchAllJournalEntriesGrouped, useJournalEntriesGrouped, useJournalEntriesGroupedPaged, type JournalEntryGrouped, type JournalGroupedFilters, type JournalLineLite } from './accounting-phase1-queries';
import { fmtLedger, fmtSide, journalLabel, type LedgerJournal } from '../../vendor/scm/lib/ledger-queries';
import { triggerDownload } from '../../vendor/scm/lib/fabric-csv';
import { fmtDate } from '../../vendor/shared/format';
import { SearchScopeHint } from '../../components/SearchScopeHint';
import { ListPager } from '../../components/ListPager';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useDebouncedSearchTerm } from '../../hooks/useServerSearch';
import { PayrollJournal, UploadPayrollButton } from '../../conts/UploadPayroll';
import type { PayrollRead } from '../../conts/payrollFile';
import { NewJournalForm, JeDetailCard, AccountCell, jeStatus, btnStyle, type DraftSeed, type EditSeed } from './JournalEntryCards';
import styles from './Suppliers.module.css';

/* The five journals, AutoCount's own vocabulary — the chips and the label. */
export const JOURNALS: readonly LedgerJournal[] = ['SALES', 'PURCHASE', 'BANK', 'CASH', 'GENERAL'];
const isJournal = (j: string): j is LedgerJournal => (JOURNALS as readonly string[]).includes(j);
/** The journal's word for a class the server stamped; the class itself when it is not one of the five. */
export const journalWord = (j: string): string => (isJournal(j) ? journalLabel(j) : j);

const SOURCES: ReadonlyArray<[string, string]> = [
  ['SI', 'SI — Sales Invoice'], ['SI_REVERSAL', 'SI Reversal'], ['PI', 'PI — Purchase Invoice'], ['PI_REVERSAL', 'PI Reversal'],
  ['PV', 'PV — Payment Voucher'], ['PV_REVERSAL', 'PV Reversal'], ['MANUAL', 'Manual'], ['MANUAL_REVERSAL', 'Manual Reversal'],
];

const card: React.CSSProperties = {
  padding: 0,
  background: 'var(--c-cream)',
  border: '1px solid var(--c-line, rgba(34,31,32,0.12))',
  borderRadius: 'var(--radius-md)',
  overflowX: 'auto',
};
const soft: React.CSSProperties = { fontSize: 'var(--fs-13)', color: 'var(--text-soft, #8a8578)' };
const th: React.CSSProperties = { padding: '6px 8px', fontSize: 'var(--fs-11)', fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--fg-muted)', borderBottom: '1px solid var(--border-weak, #e3e1da)', whiteSpace: 'nowrap', textAlign: 'left' };
const td: React.CSSProperties = { padding: '4px 8px', verticalAlign: 'top', borderBottom: '1px solid var(--c-line, rgba(34,31,32,0.06))' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const head: React.CSSProperties = { ...td, background: 'var(--c-cream-2, rgba(34,31,32,0.03))', fontWeight: 600, cursor: 'pointer' };

/* The page's title stays pinned over what scrolls (PageHeader measures where it ends and publishes it). */
const pinnedTitleEnds = (): number => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--page-header-offset')) || 0;
const belowPinnedTitle: React.CSSProperties = { scrollMarginTop: 'calc(var(--page-header-offset, 0px) + 12px)' };

const myt = (): string => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const monthStart = (): string => `${myt().slice(0, 7)}-01`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type JournalPageParams = JournalGroupedFilters & { journal: string };

/** The page's filters as the URL carries them — one reader for the page and for a test. */
export const journalParamsFromSearch = (params: URLSearchParams): JournalPageParams => {
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const journal = (params.get('journal') ?? '').toUpperCase();
  return {
    from: DATE.test(from) ? from : monthStart(),
    to: DATE.test(to) ? to : myt(),
    sourceType: params.get('source') ?? '',
    journal: isJournal(journal) ? journal : '',
    unit: params.get('unit') ?? '',
    project: /^\d+$/.test(params.get('project') ?? '') ? Number(params.get('project')) : null,
  };
};

/** A contra — the entry that undid another — is named by its source type. */
export const isContra = (r: Pick<JournalEntryGrouped, 'source_type'>): boolean => /_REVERSAL$/.test(r.source_type);

/** A line's unit and project, by name; empty when it has neither. */
export const unitProject = (l: JournalLineLite): string => [l.unit, l.project].filter(Boolean).join(' · ');

/** With a unit or a project picked, only its lines of an entry are listed: a month's entry has a line for every unit.
    `hiddenLines`: how many are not. */
export type ShownEntry = JournalEntryGrouped & { hiddenLines?: number };
export const onlyTheLinesOf = (rows: JournalEntryGrouped[], unit: string | undefined, project: number | null | undefined): ShownEntry[] => {
  if (!unit && project == null) return rows;
  return rows.flatMap((r) => {
    const lines = r.lines.filter((l) => (!unit || l.unit_id === unit) && (project == null || l.project_id === project));
    return lines.length > 0 ? [{ ...r, lines, hiddenLines: r.lines.length - lines.length }] : [];
  });
};

/** What the search box reads of an entry: its head, its references, its accounts. */
const haystack = (r: JournalEntryGrouped, nameOf: (code: string) => string): string =>
  [r.je_no, r.entry_date, r.source_type, r.doc ?? '', r.doc2 ?? '', r.narration ?? '', r.who ?? '', journalWord(r.journal_class), jeStatus(r),
    ...r.lines.flatMap((l) => [l.account_code, nameOf(l.account_code), l.party_name ?? '', l.notes ?? '', unitProject(l)])]
    .join(' ').toLowerCase();

export const filterEntries = (rows: JournalEntryGrouped[], journal: string, search: string, nameOf: (code: string) => string): JournalEntryGrouped[] => {
  const inJournal = journal ? rows.filter((r) => r.journal_class === journal) : rows;
  const term = search.trim().toLowerCase();
  return term ? inJournal.filter((r) => haystack(r, nameOf).includes(term)) : inJournal;
};

/** The page's columns — ONE home for the screen and the CSV, where the unit and the project go with the line's cells. */
export const JOURNAL_COLUMNS = ['Date', 'Entry', 'Journal', 'Ref. 1', 'Ref. 2', 'Description', 'Unit / project', 'Debit', 'Credit', 'Status'] as const;

const csvCell = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** The journal as a flat CSV: one row per line, the entry's head repeated in
    front of it, the line's account, party and note behind. */
export function journalCsv(rows: JournalEntryGrouped[], nameOf: (code: string) => string): string {
  const out: string[][] = [[...JOURNAL_COLUMNS.filter((c) => c !== 'Unit / project'), 'Account', 'Account name', 'Party', 'Note', 'Unit', 'Project', 'Line debit', 'Line credit']];
  for (const r of rows) {
    const headCells = [fmtDate(r.entry_date), r.je_no, journalWord(r.journal_class), r.doc ?? '', r.doc2 ?? '', r.narration ?? '', fmtLedger(r.total_debit_sen), fmtLedger(r.total_credit_sen), isContra(r) ? `${jeStatus(r)} contra` : jeStatus(r)];
    if (r.lines.length === 0) { out.push([...headCells, '', '', '', '', '', '', '', '']); continue; }
    for (const l of r.lines) out.push([...headCells, l.account_code, nameOf(l.account_code), l.party_name ?? '', l.notes ?? '', l.unit ?? '', l.project ?? '', fmtSide(l.debit_sen), fmtSide(l.credit_sen)]);
  }
  return out.map((row) => row.map(csvCell).join(',')).join('\n');
}

const Group = ({ r, nameOf, onOpen }: { r: ShownEntry; nameOf: (code: string) => string; onOpen: () => void }) => (
  <tbody data-je={r.je_no} data-reversal={r.reversed ? 'reversed' : isContra(r) ? 'contra' : undefined}
    style={r.reversed || isContra(r) ? { color: 'var(--text-soft, #8a8578)' } : undefined}>
    <tr onClick={onOpen} role="button" aria-label={`Open ${r.je_no}`}>
      <td style={{ ...head, whiteSpace: 'nowrap' }}>{fmtDate(r.entry_date)}</td>
      <td style={head}><span className={styles.codeChip}>{r.je_no}</span></td>
      <td style={head}>{journalWord(r.journal_class)}</td>
      <td style={head}>{r.doc ?? '—'}</td>
      <td style={head}>{r.doc2 ?? '—'}</td>
      <td style={{ ...head, fontWeight: 500 }}>
        {r.narration ?? r.who ?? '—'}
        {r.who && r.narration && r.who !== r.narration && <span style={soft}> · {r.who}</span>}
      </td>
      <td style={head} />
      <td style={{ ...head, ...num }}>{fmtLedger(r.total_debit_sen)}</td>
      <td style={{ ...head, ...num }}>{fmtLedger(r.total_credit_sen)}</td>
      <td style={head}>
        <span className={`${styles.statusPill} ${r.posted ? styles.statusActive : styles.statusInactive}`}>{jeStatus(r)}</span>
        {isContra(r) && <span className={styles.codeChip} style={{ marginLeft: 6 }}>contra</span>}
      </td>
    </tr>
    {r.lines.map((l) => (
      <tr key={l.line_no} data-line={l.line_no}>
        <td style={td} />
        <td style={td} colSpan={2}><AccountCell code={l.account_code} name={nameOf(l.account_code)} /></td>
        <td style={td} colSpan={2}>{l.party_name ?? ''}</td>
        <td style={td}>{l.notes ?? ''}</td>
        <td style={td} data-col="unit-project">{unitProject(l) || '—'}</td>
        <td style={num}>{fmtSide(l.debit_sen)}</td>
        <td style={num}>{fmtSide(l.credit_sen)}</td>
        <td style={td} />
      </tr>
    ))}
    {(r.hiddenLines ?? 0) > 0 && (
      <tr>
        <td style={td} />
        <td style={{ ...td, ...soft }} colSpan={JOURNAL_COLUMNS.length - 1}>
          {r.hiddenLines} other line{r.hiddenLines === 1 ? '' : 's'} not shown. Click the entry to see all of it.
        </td>
      </tr>
    )}
  </tbody>
);

export const JournalTab = () => {
  const [params, setParams] = useSearchParams();
  const p = useMemo(() => journalParamsFromSearch(params), [params]);
  const accounts = useAccounts();
  const nameOf = useMemo(() => {
    const m = new Map((accounts.data?.accounts ?? []).map((a) => [a.account_code, a.account_name]));
    return (code: string) => m.get(code) ?? '';
  }, [accounts.data]);

  /* Every filter change is written to the URL — the page has no state of its own but the search box. */
  const update = (patch: Partial<JournalPageParams>) => {
    const next = { ...p, ...patch };
    setPageIndex(0);
    const q = new URLSearchParams(params);
    q.set('tab', 'je');
    q.delete('entry');
    q.set('from', next.from);
    q.set('to', next.to);
    if (next.sourceType) q.set('source', next.sourceType); else q.delete('source');
    if (next.journal) q.set('journal', next.journal); else q.delete('journal');
    if (next.unit) q.set('unit', next.unit); else q.delete('unit');
    if (next.project != null) q.set('project', String(next.project)); else q.delete('project');
    setParams(q, { replace: true });
  };

  const rangeOk = p.from <= p.to;
  /* ?entry=JE-… : a link to one entry. It is searched for by its number, and its card opens once it has loaded. */
  const askedEntry = params.get('entry') ?? '';
  const [search, setSearch] = useListMemory('journal-entries', 'search', askedEntry, isString);
  useEffect(() => { if (askedEntry) setSearch(askedEntry); }, [askedEntry, setSearch]);
  const { requestTerm } = useDebouncedSearchTerm(search);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useLocalStorage<number>('scm:perpage:journal-entries', 50);
  /* The journal class is derived from each entry's lines (cash vs bank leg), so a journal chip cannot be a query:
     with one picked the page reads the period whole, as before, and filters it here. */
  const isServerPaged = p.journal === '';
  const filters: JournalGroupedFilters = { from: p.from, to: p.to, sourceType: p.sourceType, unit: p.unit, project: p.project };
  const pagedQuery = useJournalEntriesGroupedPaged({ ...filters, page: pageIndex, pageSize, q: requestTerm }, rangeOk && isServerPaged);
  const wholeQuery = useJournalEntriesGrouped(filters, rangeOk && !isServerPaged);
  const q = isServerPaged ? pagedQuery : wholeQuery;
  const rows = useMemo(() => onlyTheLinesOf(q.data?.journalEntries ?? [], p.unit, p.project), [q.data, p.unit, p.project]);
  const visible = useMemo(() => (isServerPaged ? rows : filterEntries(rows, p.journal, search, nameOf)), [isServerPaged, rows, p.journal, search, nameOf]);
  const totalEntries = pagedQuery.data?.total ?? 0;
  const [isExporting, setIsExporting] = useState(false);
  const handleExport = async () => {
    const fileName = `journal-${p.from}-to-${p.to}.csv`;
    if (!isServerPaged) { triggerDownload(fileName, '﻿' + journalCsv(visible, nameOf)); return; }
    setIsExporting(true);
    try {
      const everyEntry = await fetchAllJournalEntriesGrouped({ ...filters, q: requestTerm });
      triggerDownload(fileName, '﻿' + journalCsv(onlyTheLinesOf(everyEntry, p.unit, p.project), nameOf));
    } finally {
      setIsExporting(false);
    }
  };

  const [selectedId, setSelectedId] = useState<string | null>(null);
  /* The card opens above the list. Asked for from further down (an entry of the list, a long form just saved), it is
     brought into view, below the page's pinned title: the card's first row holds Post. */
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opened = cardRef.current;
    if (selectedId && opened && opened.getBoundingClientRect().top < pinnedTitleEnds()) opened.scrollIntoView({ block: 'start' });
  }, [selectedId]);
  const [creating, setCreating] = useState(false);
  const [toOpen, setToOpen] = useState(askedEntry);
  useEffect(() => {
    if (!askedEntry) return;
    setSearch(askedEntry);
    setToOpen(askedEntry);
    setPageIndex(0);
  }, [askedEntry]);
  const askedId = toOpen ? rows.find((r) => r.je_no === toOpen)?.id ?? null : null;
  useEffect(() => {
    if (!askedId) return;
    setSelectedId(askedId);
    setToOpen('');
  }, [askedId]);
  /* A copy of an opened manual journal: the seed the draft form opens with,
     and a fresh key so a second Copy starts a fresh form (docs/bugs/0920).
     An EDIT carries the entry as well — the form then saves to it (docs/bugs/0932). */
  const [seed, setSeed] = useState<{ key: number; draft: DraftSeed; editing?: EditSeed } | null>(null);
  /* Conts: the payroll files somebody chose; they open the same form, filled (conts/UploadPayroll). */
  const [payroll, setPayroll] = useState<{ key: number; read: PayrollRead } | null>(null);
  /* What was saved opens, with Post on it: the list shows this month, and a draft is often of an earlier one (the
     month's salaries are entered the month after). */
  const openSaved = (entryId: string) => { setCreating(false); setSeed(null); setPayroll(null); setSelectedId(entryId); };

  return (
    <div className="space-y-3">
      <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={btnStyle(true)} onClick={() => { setCreating((v) => !v); setSelectedId(null); setSeed(null); setPayroll(null); }}>
          {creating ? 'Close journal form' : 'New manual journal'}
        </button>
        <UploadPayrollButton onRead={(read) => { setPayroll({ key: Date.now(), read }); setCreating(false); setSelectedId(null); setSeed(null); }} />
        <span style={soft}>From</span><DateField value={p.from} onChange={(v) => update({ from: v })} aria-label="Journal from" />
        <span style={soft}>To</span><DateField value={p.to} onChange={(v) => update({ to: v })} aria-label="Journal to" />
        <select value={p.sourceType ?? ''} onChange={(e) => update({ sourceType: e.target.value })} className={styles.searchInput} style={{ maxWidth: 220 }} aria-label="Source">
          <option value="">All sources</option>
          {SOURCES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
        <span style={{ minWidth: 200 }}><UnitPicker value={p.unit || null} onChange={(id) => update({ unit: id ?? '' })} ariaLabel="Journal unit" placeholder="All units" inputClass={styles.searchInput} /></span>
        <span style={{ minWidth: 220 }}><ProjectPicker value={p.project ?? null} onChange={(id) => update({ project: id })} ariaLabel="Journal project" placeholder="All projects" inputClass={styles.searchInput} /></span>
        <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
          <input value={search} onChange={(e) => { setSearch(e.target.value); setPageIndex(0); }} className={styles.searchInput} style={{ maxWidth: 260 }}
            placeholder={isServerPaged ? 'Search entry, source, doc, description…' : 'Filter loaded entries…'} aria-label="Search entries" />
          {isServerPaged
            ? <SearchScopeHint scope="server" searching={pagedQuery.isFetching} countPending={pagedQuery.isPlaceholderData} resultCount={totalEntries} term={search} />
            : <SearchScopeHint scope="loaded" loadedLimit={500} resultCount={visible.length} term={search} />}
        </span>
        <Button variant="ghost" size="sm" disabled={visible.length === 0 || isExporting}
          onClick={() => { void handleExport(); }}>
          <Download size={16} strokeWidth={1.75} /> {isExporting ? 'Exporting…' : 'Export'}
        </Button>
      </div>
      <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={btnStyle(p.journal === '')} onClick={() => update({ journal: '' })}>All journals</button>
        {JOURNALS.map((jc) => (
          <button key={jc} type="button" style={btnStyle(p.journal === jc)} onClick={() => update({ journal: p.journal === jc ? '' : jc })}>
            {journalLabel(jc)}
          </button>
        ))}
        <span style={soft}>
          {pagedQuery.data && isServerPaged ? `${totalEntries} entr${totalEntries === 1 ? 'y' : 'ies'} in the period` : ''}
          {wholeQuery.data && !isServerPaged ? `${visible.length} of ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} in the period` : ''}
          {!isServerPaged && rows.length >= 500 ? ' — the first 500 loaded; narrow the period for the rest' : ''}
        </span>
      </div>

      {creating && <NewJournalForm key={seed?.key ?? 0} initial={seed?.draft ?? null} editing={seed?.editing ?? null} onDone={openSaved} />}
      {payroll && <PayrollJournal key={payroll.key} read={payroll.read} onClose={() => setPayroll(null)} onSaved={openSaved} />}
      {selectedId && (
        <div ref={cardRef} style={belowPinnedTitle}>
          <JeDetailCard id={selectedId} onClose={() => setSelectedId(null)}
            onCopy={(draft) => { setSeed({ key: Date.now(), draft }); setCreating(true); setSelectedId(null); setPayroll(null); }}
            onEdit={(editing) => { setSeed({ key: Date.now(), draft: editing, editing }); setCreating(true); setSelectedId(null); setPayroll(null); }} />
        </div>
      )}

      {!rangeOk && <div style={{ fontSize: 'var(--fs-13)', color: 'var(--c-danger, #a33)' }}>From is later than To — adjust the dates.</div>}
      {rangeOk && q.isLoading && <div style={soft}>Loading the journal…</div>}
      {rangeOk && q.isError && <div style={{ fontSize: 'var(--fs-13)', color: 'var(--c-danger, #a33)' }}>The journal did not load — adjust the filters to try again.</div>}
      {q.data && rows.length === 0 && <div style={soft}>No entries in the period.</div>}
      {q.data && rows.length > 0 && visible.length === 0 && <div style={soft}>No entry matches.</div>}
      {visible.length > 0 && (
        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-13)' }}>
            <thead>
              <tr>
                {JOURNAL_COLUMNS.map((c) => (
                  <th key={c} style={c === 'Debit' || c === 'Credit' ? { ...th, textAlign: 'right' } : th}>{c}</th>
                ))}
              </tr>
            </thead>
            {visible.map((r) => <Group key={r.id} r={r} nameOf={nameOf} onOpen={() => { setSelectedId(r.id); setCreating(false); }} />)}
          </table>
        </div>
      )}
      {isServerPaged && totalEntries > 0 && (
        <ListPager page={pageIndex} pageSize={pageSize} total={totalEntries} onPageChange={setPageIndex}
          onPageSizeChange={(size) => { setPageSize(size); setPageIndex(0); }} />
      )}
    </div>
  );
};
