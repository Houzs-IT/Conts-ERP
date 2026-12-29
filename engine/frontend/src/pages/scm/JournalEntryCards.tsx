// ----------------------------------------------------------------------------
// JournalEntryCards — a journal entry opened, and a manual journal drafted
// (moved out of Accounting.tsx on 2026-09-15, docs/bugs/0920, when the owner
// opened his June salary journal: manual journal 数字，account name 都没有，然后
// 没有办法 copy). Two things a person needs of an entry: to READ it — every
// line names its account by code on one line and by name on the next, the
// convention for everything that shows an account from here on (owner: code
// 一行，name 一行，接下来有显示资料的都是这样的) — and to COPY it: a manual journal
// keyed every month (salary, rent) opens the draft form with its lines
// already there, dated today, for the month's figures to be edited and the
// draft posted. Copy never posts; it drafts.
//
// And to EDIT it (owner 2026-09-15, on a posted one: 我无法 edit): the same
// form, opened on the entry's own date, lines and narration. Saving a posted
// entry reverses it on its own day and posts the corrected entry under a new
// number — one step, the server's (PUT /journal-entries/:id); a draft is
// rewritten in place. Unlike Copy, an edit keeps the party on each line.
// ----------------------------------------------------------------------------

import { todayMyt } from '../../vendor/scm/lib/dates';
import { useMemo, useState } from 'react';
import { DEPARTMENT_OPTIONS, type Department } from '../../conts/department';
import { nextLineSub, SubDepartmentSelect } from '../../conts/SubDepartmentSelect';
import { ProjectPicker, UnitPicker } from '../../conts/Pickers';
import {
  useJournalEntryDetail, useCreateJournalEntry, usePostJournalEntry, useAccounts, leafAccounts,
  type JournalEntry, type JournalEntryLine, type JeLineIn,
} from '../../vendor/scm/lib/accounting-queries';
import { useEditJournalEntry, useReverseJournalEntry } from './accounting-phase1-queries';
import { DocumentHistoryButton } from './DocumentHistoryDrawer';
import { journalBalanceWord, journalPostQuestion } from './journalPostText';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { useToastOptional } from '../../hooks/useToast';
import { fmtSen, fmtDateOrDash } from '../../vendor/shared/format';
import { byText } from '../../vendor/scm/lib/sort-options';
import { DateField } from '../../vendor/scm/components/DateField';
import { SearchCombo } from '../../vendor/scm/components/SearchCombo';
import { SaveBlockedIndicator } from '../../vendor/scm/components/SaveBlockedIndicator';
import type { SaveProblem } from '../../vendor/scm/lib/authed-fetch';
import { LineTableHead, useLineColumns, type LineColumn } from '../../vendor/scm/components/ResizableColumns';

/* The journal's lines as one table with one heading row (chew, 25 Nov 2026), each person's column order and widths kept
   on their account. Department, which every line needs before Save, sits before the line note so it is on screen in a
   laptop-wide frame (experience walk W6-13: it was off to the right and Save did nothing). */
const JE_LINE_COLS: readonly LineColumn[] = [
  { key: 'account', label: 'Account', width: 260 },
  { key: 'debit', label: 'Debit (RM)', width: 110, align: 'right' },
  { key: 'credit', label: 'Credit (RM)', width: 110, align: 'right' },
  { key: 'department', label: 'Department', width: 170 },
  { key: 'note', label: 'Line note', width: 200 },
  { key: 'project', label: 'Project', width: 180 },
  { key: 'unit', label: 'Unit', width: 150 },
];
const JE_ACTIONS_W = 150;
const jeTh: React.CSSProperties = {
  padding: '6px 8px', textAlign: 'left', fontSize: 'var(--fs-11)', fontWeight: 600, letterSpacing: '0.04em',
  textTransform: 'uppercase', color: 'var(--fg-muted)', borderBottom: '1px solid var(--border-weak, #e3e1da)', whiteSpace: 'nowrap',
};
const jeTd: React.CSSProperties = { padding: '5px 8px', verticalAlign: 'middle', borderBottom: '1px solid var(--border-weak, #e3e1da)' };
import styles from './Suppliers.module.css';
import { humaniseStatusKey } from '../../vendor/scm/lib/status-pill';

const fmt = (sen: number | null | undefined) => fmtSen(sen);

/* Small shared form styling for the phase-1 cards. */
export const cardStyle: React.CSSProperties = {
  padding: 'var(--space-4)',
  background: 'var(--c-cream)',
  border: '1px solid var(--c-line, rgba(34,31,32,0.12))',
  borderRadius: 'var(--radius-md)',
};
export const fieldStyle: React.CSSProperties = {
  padding: '6px 10px',
  border: '1px solid var(--c-line, rgba(34,31,32,0.2))',
  borderRadius: 'var(--radius-sm, 6px)',
  fontSize: 'var(--fs-13)',
  background: 'white',
};
export const btnStyle = (primary?: boolean): React.CSSProperties => ({
  padding: '6px 14px',
  border: '1px solid var(--c-ink)',
  borderRadius: 'var(--radius-md)',
  background: primary ? 'var(--c-ink)' : 'transparent',
  color: primary ? 'var(--c-cream)' : 'var(--c-ink)',
  fontSize: 'var(--fs-13)',
  fontWeight: 600,
  cursor: 'pointer',
});

/* JE status label — Reversed wins over Posted, then Draft. Words, not the stored flags in capitals (experience walk
   W6-15: the list read "POSTED" / "DRAFT"). */
export const jeStatus = (r: JournalEntry): string =>
  r.reversed ? 'Reversed' : r.posted ? 'Posted' : 'Draft';

/* Where an entry came from, in words (the detail card printed the stored source type, "MANUAL"). */
const SOURCE_WORD: Partial<Record<string, string>> = {
  SI: 'Sales invoice', PI: 'Purchase invoice', API: 'AP invoice', PV: 'Payment voucher', RCT: 'Receipt', MANUAL: 'Manual',
  /* Conts: what the books take from the Unit report and the bills by themselves (backend conts/). */
  OWB: 'Bill an owner paid for us', OWO: "Owners' O2", UTA: 'Utility bill', RNT: 'Rent in its month', OWM: 'Listing management',
  STM: 'Stays paid in another month',
};
export const jeSourceWord = (sourceType: string): string => {
  const source = sourceType.replace(/_REVERSAL$/, ''), word = SOURCE_WORD[source] ?? humaniseStatusKey(source);
  return source === sourceType ? word : `${word} reversal`;
};

/* RM string → integer sen; null when the input is not money. */
export const rmToSen = (raw: string): number | null => {
  const t = raw.trim();
  if (!t) return 0;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
};
/** Sen → the RM the form's boxes hold ("19206.98"); nothing for nothing. */
export const senToRm = (sen: number): string => (sen > 0 ? (sen / 100).toFixed(2) : '');

export type DraftLine = {
  accountCode: string; debit: string; credit: string; notes: string;
  /* Conts: the line's department (spec 3.5), required before saving; a copy and an edit carry it. */
  department: Department | '';
  /** Conts (SOP 1.1; chew 4 Nov 2026): the line's sub-department; it sets the department. */
  subDepartmentId?: string | null;
  /* Conts (chew 2 Nov 2026): the project or unit the line belongs to (a unit only on a Rental line). */
  projectId?: number | null; unitId?: string | null;
  /* Carried by an EDIT only — the form has no party boxes, and a copy drops
     the party on purpose; an edit must not lose it. */
  partyType?: string | null; partyCode?: string | null; partyName?: string | null;
};
const EMPTY_LINE: DraftLine = { accountCode: '', debit: '', credit: '', notes: '', department: '', projectId: null, unitId: null };
const departmentOf = (d: string | null | undefined): Department | '' => (DEPARTMENT_OPTIONS.some((o) => o.value === d) ? (d as Department) : '');
/** A line's project and unit, only when it has them (chew 2 Nov 2026). */
const tagsOf = (l: JournalEntryLine): Pick<DraftLine, 'projectId' | 'unitId'> => ({ ...(l.project_id != null ? { projectId: l.project_id } : {}), ...(l.unit_id ? { unitId: l.unit_id } : {}) });

/** What a copy carries into the draft form: the narration and the lines,
    never the date (a copy is a new month's) nor the party (the person on a
    salary line changes with the month, the account does not). */
export type DraftSeed = {
  narration: string; lines: DraftLine[];
  /** Conts: filled from the payroll file (conts/payrollJournal.ts), with that month's own date. */
  payroll?: { entryDate: string };
};

/** A saved line's sub-department, when it has one (SOP 1.1). */
const subOf = (l: JournalEntryLine): { subDepartmentId?: string } => {
  const s = (l as { sub_department_id?: string | null }).sub_department_id ?? null;
  return s ? { subDepartmentId: s } : {};
};

const lineList = (ns: number[]): string =>
  ns.length === 1 ? `line ${ns[0]}` : `lines ${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;

/** Every reason the draft cannot be saved yet, as the sentences shown beside Save. Empty = Save may be pressed. */
export function journalSaveProblems(lines: readonly DraftLine[], totals: { dr: number; cr: number; bad: boolean }): SaveProblem[] {
  const numbers = (pred: (l: DraftLine) => boolean) => lines.flatMap((l, i) => (pred(l) ? [i + 1] : []));
  const out: SaveProblem[] = [];
  const noAccount = numbers((l) => !l.accountCode && (!!l.debit || !!l.credit));
  if (noAccount.length > 0) out.push({ code: 'account_required', message: `Pick an account on ${lineList(noAccount)}.` });
  const noDepartment = numbers((l) => !!l.accountCode && !l.department);
  if (noDepartment.length > 0) out.push({ code: 'department_required', message: `Pick a department on ${lineList(noDepartment)}.` });
  if (totals.bad) out.push({ code: 'bad_amount', message: 'An amount is not a number, or a line has both a debit and a credit. Give each line one amount.' });
  else if (totals.dr === 0 && totals.cr === 0) out.push({ code: 'no_amount', message: 'Enter the debit and credit amounts.' });
  else if (totals.dr !== totals.cr) out.push({ code: 'not_balanced', message: `Debits (${fmt(totals.dr)}) and credits (${fmt(totals.cr)}) must be equal.` });
  return out;
}

export const seedFromEntry = (je: JournalEntry, lines: JournalEntryLine[]): DraftSeed => ({
  narration: je.narration ?? '',
  lines: lines.map((l) => ({ accountCode: l.account_code, debit: senToRm(l.debit_sen), credit: senToRm(l.credit_sen), notes: l.notes ?? '', department: departmentOf(l.department), ...subOf(l), ...tagsOf(l) })),
});

/** What an EDIT opens the form with: the entry itself (its number decides the
    title, its date the date box, posted decides what Save does) and its lines
    with their parties kept. */
export type EditSeed = DraftSeed & { id: string; jeNo: string; posted: boolean; entryDate: string };

export const editSeedFromEntry = (je: JournalEntry, lines: JournalEntryLine[]): EditSeed => ({
  id: je.id,
  jeNo: je.je_no,
  posted: je.posted,
  entryDate: String(je.entry_date).slice(0, 10),
  narration: je.narration ?? '',
  lines: lines.map((l) => ({
    accountCode: l.account_code, debit: senToRm(l.debit_sen), credit: senToRm(l.credit_sen), notes: l.notes ?? '',
    partyType: l.party_type, partyCode: l.party_code, partyName: l.party_name,
    department: departmentOf(l.department), ...subOf(l), ...tagsOf(l),
  })),
});

/** Code on one line, name on the next — how an account reads on every screen
    from 2026-09-15 on (owner: code 一行，name 一行). */
export const AccountCell = ({ code, name }: { code: string; name: string | null | undefined }) => (
  <span style={{ display: 'inline-block', lineHeight: 1.25 }}>
    <span>{code}</span>
    {name && <><br /><span style={{ fontSize: 'var(--fs-12)', color: 'var(--c-ink-soft, #555)' }}>{name}</span></>}
  </span>
);

/* One form for a new journal, a copy and an edit. `editing` names the entry
   being edited: Save then goes to PUT /journal-entries/:id — a posted entry
   is reversed and the corrected one posted in the same step, a draft is
   rewritten in place — and the date box opens on the entry's own day. */
export const NewJournalForm = ({ onDone, initial, editing }: { onDone: (entryId: string) => void; initial?: DraftSeed | null; editing?: EditSeed | null }) => {
  const accounts = useAccounts();
  const createM = useCreateJournalEntry();
  const editM = useEditJournalEntry();
  const [entryDate, setEntryDate] = useState(() => editing?.entryDate ?? initial?.payroll?.entryDate ?? todayMyt());
  const [narration, setNarration] = useState(initial?.narration ?? '');
  const [lines, setLines] = useState<DraftLine[]>(initial && initial.lines.length > 0 ? initial.lines.map((l) => ({ ...l })) : [{ ...EMPTY_LINE }, { ...EMPTY_LINE }]);

  const all = accounts.data?.accounts ?? [];
  // Postable = active and not a header (retired children count, docs/bugs/0693)
  // — the engine's own rule from its one screen-side home, applied here so the
  // picker cannot offer an account the post will refuse.
  const postable = useMemo(() => leafAccounts(all), [all]);
  /* Typed to, not scrolled through (owner 2026-09-15: 无法快速打关键字眼找
     account): every word typed must match the code or the name. */
  const options = useMemo(
    () => [...postable].sort((a, b) => byText(a.account_code, b.account_code)).map((a) => ({ value: a.account_code, label: `${a.account_code} — ${a.account_name}` })),
    [postable],
  );

  const totals = useMemo(() => {
    let dr = 0; let cr = 0; let bad = false;
    for (const l of lines) {
      const d = rmToSen(l.debit); const c = rmToSen(l.credit);
      if (d == null || c == null) { bad = true; continue; }
      dr += d; cr += c;
      if (d > 0 && c > 0) bad = true;
    }
    return { dr, cr, bad };
  }, [lines]);

  const problems = useMemo(() => journalSaveProblems(lines, totals), [lines, totals]);
  const balance = journalBalanceWord(totals);
  const canSave = problems.length === 0;
  const [showWhy, setShowWhy] = useState(false);

  const jeCols = useLineColumns('conts:journal-lines', JE_LINE_COLS);
  const setLine = (i: number, patch: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const pending = createM.isPending || editM.isPending;
  const toast = useToastOptional();
  const submit = () => {
    const body = {
      entryDate,
      narration: narration.trim() || null,
      lines: lines
        .filter((l) => l.accountCode)
        .map((l): JeLineIn => ({
          accountCode: l.accountCode,
          debitSen: rmToSen(l.debit) ?? 0,
          creditSen: rmToSen(l.credit) ?? 0,
          notes: l.notes.trim() || null,
          department: l.department || null,
          ...(l.subDepartmentId ? { subDepartmentId: l.subDepartmentId } : {}),
          ...(l.projectId != null ? { projectId: l.projectId } : {}),
          ...(l.department === 'rental' && l.unitId ? { unitId: l.unitId } : {}),
          ...(l.partyType || l.partyCode || l.partyName
            ? { partyType: l.partyType ?? null, partyCode: l.partyCode ?? null, partyName: l.partyName ?? null }
            : {}),
        })),
    };
    /* The form closes on a save, so the number it was saved under is said (walk W6-14: it just closed), and the page
       is handed the entry to open. */
    if (editing) {
      editM.mutate({ id: editing.id, ...body }, {
        onSuccess: (r) => {
          toast?.success(r.replaced ? `${r.replaced.originalJeNo} reversed; the corrected entry is posted as ${r.journalEntry.je_no}.` : `Draft ${r.journalEntry.je_no} saved.`);
          onDone(r.journalEntry.id);
        },
      });
    } else {
      createM.mutate(body, { onSuccess: (r) => { toast?.success(`Draft ${r.journalEntry.je_no} saved.`); onDone(r.journalEntry.id); } });
    }
  };

  return (
    <div style={cardStyle} className="space-y-3">
      <div style={{ fontWeight: 700 }}>
        {editing ? (
          <>
            Edit {editing.jeNo}
            <span style={{ fontWeight: 400, fontSize: 'var(--fs-13)', color: 'var(--c-ink-soft, #555)' }}>
              {editing.posted
                ? ' · posted — saving reverses it on its own day and posts the corrected entry under a new number'
                : ' · draft — saving rewrites it in place'}
            </span>
          </>
        ) : (
          <>
            New manual journal (draft — posting is a separate step)
            {initial && <span style={{ fontWeight: 400, fontSize: 'var(--fs-13)', color: 'var(--c-ink-soft, #555)' }}> · {initial.payroll ? 'from the payroll file — check the figures' : 'copied — check the date, the figures and the notes'} before saving</span>}
          </>
        )}
      </div>
      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
        <DateField style={fieldStyle} value={entryDate} onChange={(iso) => setEntryDate(iso)}/>
        <input style={{ ...fieldStyle, flex: 1, minWidth: 240 }} placeholder="Narration (what is this entry?)"
          value={narration} onChange={(e) => setNarration(e.target.value)} />
      </div>

      <div style={{ overflowX: 'auto' }}>
      <table style={{ width: jeCols.total + JE_ACTIONS_W, minWidth: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
        <LineTableHead columns={jeCols} thStyle={jeTh} extra={JE_ACTIONS_W} />
        <tbody>
          {lines.map((l, i) => {
            const cell: Record<string, React.ReactNode> = {
              /* The account fills its column (owner 2026-09-18: JE 显示 hide 掉名字了 — the box clipped the name). */
              account: <SearchCombo fill options={options} value={l.accountCode} onChange={(code) => setLine(i, { accountCode: code })}
                placeholder="Type a code or a name…" aria-label={`Line ${i + 1} account`} />,
              debit: <input style={{ ...fieldStyle, width: '100%', textAlign: 'right' }} placeholder="0.00" inputMode="decimal" aria-label={`Line ${i + 1} debit`}
                value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} />,
              credit: <input style={{ ...fieldStyle, width: '100%', textAlign: 'right' }} placeholder="0.00" inputMode="decimal" aria-label={`Line ${i + 1} credit`}
                value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} />,
              note: <input style={{ ...fieldStyle, width: '100%' }} placeholder="Line note" aria-label={`Line ${i + 1} note`}
                value={l.notes} onChange={(e) => setLine(i, { notes: e.target.value })} />,
              department: <SubDepartmentSelect style={{ ...fieldStyle, width: '100%', ...(l.accountCode && !l.department ? { borderColor: 'var(--c-festive-b)' } : {}) }} label={`Line ${i + 1} department`} blank="Department…"
                value={{ department: l.department, subDepartmentId: l.subDepartmentId ?? null }} onChange={(v) => setLine(i, { ...v, unitId: v.department === 'rental' ? l.unitId ?? null : null })} />,
              project: <ProjectPicker value={l.projectId ?? null} onChange={(id) => setLine(i, { projectId: id })} placeholder="No project" ariaLabel={`Line ${i + 1} project`} inputClass="" />,
              /* A unit only on a Rental line. */
              unit: l.department === 'rental'
                ? <UnitPicker value={l.unitId ?? null} onChange={(u) => setLine(i, { unitId: u })} ariaLabel={`Line ${i + 1} unit`} inputClass="" />
                : <span style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-12)' }}>—</span>,
            };
            return (
              <tr key={i}>
                {jeCols.cols.map((c) => <td key={c.key} style={jeTd}>{cell[c.key]}</td>)}
                <td style={{ ...jeTd, whiteSpace: 'nowrap' }}>
                  {/* A line right below this one (chew, 25 Nov 2026: add a line between lines), with the department of this one. */}
                  <button type="button" style={btnStyle()} title="Add a line below" aria-label={`Add a line below line ${i + 1}`}
                    onClick={() => setLines((ls) => [...ls.slice(0, i + 1), { ...EMPTY_LINE, ...nextLineSub(ls.slice(0, i + 1).map((x) => ({ department: x.department, subDepartmentId: x.subDepartmentId ?? null }))) }, ...ls.slice(i + 1)])}>+ Below</button>
                  {lines.length > 2 && (
                    <button type="button" style={{ ...btnStyle(), marginLeft: 4 }} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>Remove</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>

      <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={btnStyle()} onClick={() => setLines((ls) => [...ls, { ...EMPTY_LINE, ...nextLineSub(ls.map((x) => ({ department: x.department, subDepartmentId: x.subDepartmentId ?? null }))) }])}>Add line</button>
        <span style={{ fontSize: 'var(--fs-13)' }}>
          Dr {fmt(totals.dr)} · Cr {fmt(totals.cr)} ·{' '}
          {balance.tone === 'quiet'
            ? <span style={{ color: 'var(--fg-muted)' }}>{balance.word}</span>
            : <b style={{ color: balance.tone === 'good' ? 'var(--c-secondary-a, #2F5D4F)' : 'var(--c-festive-b, #B8331F)' }}>{balance.word}</b>}
        </span>
        <button type="button" style={{ ...btnStyle(true), ...(!canSave || pending ? { opacity: 0.45, cursor: 'not-allowed' } : {}) }} disabled={!canSave || pending} onClick={submit}>
          {pending ? 'Saving…' : editing?.posted ? 'Save & post' : 'Save draft'}
        </button>
        <SaveBlockedIndicator problems={problems} onOpen={() => setShowWhy((v) => !v)} />
      </div>
      {showWhy && problems.length > 0 && (
        <ul role="alert" style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--fs-13)', lineHeight: 1.5, color: 'var(--c-festive-b)' }}>
          {problems.map((p) => <li key={p.code}>{p.message}</li>)}
        </ul>
      )}
    </div>
  );
};

export const JeDetailCard = ({ id, onClose, onCopy, onEdit }: { id: string; onClose: () => void; onCopy?: (seed: DraftSeed) => void; onEdit?: (seed: EditSeed) => void }) => {
  const q = useJournalEntryDetail(id);
  const postM = usePostJournalEntry();
  const reverseM = useReverseJournalEntry();
  const accounts = useAccounts();
  const je = q.data?.journalEntry;
  const lines = q.data?.lines ?? [];
  const nameOf = useMemo(() => new Map((accounts.data?.accounts ?? []).map((a) => [a.account_code, a.account_name])), [accounts.data]);
  const askConfirm = useConfirm();
  const toast = useToastOptional();
  /* Post writes to the books, so it asks once and says what goes in (walk W6-14: one click posted). */
  const post = async (entry: JournalEntry) => {
    const question = journalPostQuestion(entry, lines, nameOf);
    const ok = await askConfirm({
      title: question.title,
      body: (
        <div style={{ display: 'grid', gap: 4 }}>
          {question.lines.map((l, i) => <div key={i} style={{ fontVariantNumeric: 'tabular-nums' }}>{l}</div>)}
          <div style={{ marginTop: 6 }}>{question.after}</div>
        </div>
      ),
      confirmLabel: 'Post',
    });
    if (ok) postM.mutate(id, { onSuccess: () => toast?.success(`${entry.je_no} posted to the books.`) });
  };

  return (
    <div style={cardStyle} className="space-y-3">
      {!je ? (
        <div style={{ fontSize: 'var(--fs-13)' }}>{q.isLoading ? 'Loading…' : 'Entry not found.'}</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={styles.codeChip}>{je.je_no}</span>
            <span>{fmtDateOrDash(je.entry_date)}</span>
            <span>{jeSourceWord(je.source_type)}{je.source_doc_no ? ` · ${je.source_doc_no}` : ''}</span>
            <span className={`${styles.statusPill} ${je.posted ? styles.statusActive : styles.statusInactive}`}>{jeStatus(je)}</span>
            <span style={{ flex: 1 }} />
            {/* Who entered it (owner, 28 Dec 2026). A document's entry is made by the document, whose history says who. */}
            {je.source_type === 'MANUAL' && <DocumentHistoryButton doc="JOURNAL_ENTRY" id={je.id} label={je.je_no} record={je} style={btnStyle()} />}
            {je.source_type === 'MANUAL' && !je.posted && !je.reversed && (
              <button type="button" style={btnStyle(true)} disabled={postM.isPending}
                onClick={() => void post(je)}>
                {postM.isPending ? 'Posting…' : 'Post'}
              </button>
            )}
            {/* A manual journal not yet reversed opens in the form on its own
                date and lines (owner: 我无法 edit) — a posted one is reversed
                and re-posted by the save, a draft rewritten. A document's
                entry is corrected through its document; a reversed one is
                history, to copy. */}
            {je.source_type === 'MANUAL' && !je.reversed && onEdit && lines.length > 0 && (
              <button type="button" style={btnStyle()} onClick={() => onEdit(editSeedFromEntry(je, lines))}>Edit</button>
            )}
            {je.source_type === 'MANUAL' && je.posted && !je.reversed && (
              <button type="button" style={btnStyle()} disabled={reverseM.isPending}
                onClick={() => reverseM.mutate(id)}>
                {reverseM.isPending ? 'Reversing…' : 'Reverse'}
              </button>
            )}
            {/* A manual journal keyed every month is copied into a new draft —
                its lines, its notes, its narration — dated today (owner: 没有
                办法 copy). Never a posting: a draft, to edit and post. */}
            {je.source_type === 'MANUAL' && onCopy && lines.length > 0 && (
              <button type="button" style={btnStyle()} onClick={() => onCopy(seedFromEntry(je, lines))}>Copy</button>
            )}
            <button type="button" style={btnStyle()} onClick={onClose}>Close</button>
          </div>
          {je.narration && <div style={{ fontSize: 'var(--fs-13)', color: 'var(--c-ink-soft, #555)' }}>{je.narration}</div>}
          <table style={{ width: '100%', fontSize: 'var(--fs-13)', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--c-line, rgba(34,31,32,0.12))' }}>
                <th style={{ padding: '4px 8px' }}>#</th>
                <th style={{ padding: '4px 8px' }}>Account</th>
                <th style={{ padding: '4px 8px', textAlign: 'right' }}>Debit</th>
                <th style={{ padding: '4px 8px', textAlign: 'right' }}>Credit</th>
                <th style={{ padding: '4px 8px' }}>Party</th>
                <th style={{ padding: '4px 8px' }}>Note</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} style={{ borderBottom: '1px solid var(--c-line, rgba(34,31,32,0.06))' }}>
                  <td style={{ padding: '4px 8px', verticalAlign: 'top' }}>{l.line_no}</td>
                  <td style={{ padding: '4px 8px' }}><AccountCell code={l.account_code} name={nameOf.get(l.account_code)} /></td>
                  <td style={{ padding: '4px 8px', textAlign: 'right', verticalAlign: 'top' }}>{l.debit_sen > 0 ? fmt(l.debit_sen) : '—'}</td>
                  <td style={{ padding: '4px 8px', textAlign: 'right', verticalAlign: 'top' }}>{l.credit_sen > 0 ? fmt(l.credit_sen) : '—'}</td>
                  <td style={{ padding: '4px 8px', verticalAlign: 'top' }}>{l.party_name ?? l.party_code ?? '—'}</td>
                  <td style={{ padding: '4px 8px', verticalAlign: 'top' }}>{l.notes ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
};
