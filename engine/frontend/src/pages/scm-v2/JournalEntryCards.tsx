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
import { fmtSen, fmtDateOrDash } from '../../vendor/shared/format';
import { byText } from '../../vendor/scm/lib/sort-options';
import { DateField } from '../../vendor/scm/components/DateField';
import { SearchCombo } from '../../vendor/scm/components/SearchCombo';
import { LineTableHead, useLineColumns, type LineColumn } from '../../vendor/scm/components/ResizableColumns';

const JE_LINE_COLS: readonly LineColumn[] = [
  { key: 'account', label: 'Account', width: 260 },
  { key: 'debit', label: 'Debit (RM)', width: 110, align: 'right' },
  { key: 'credit', label: 'Credit (RM)', width: 110, align: 'right' },
  { key: 'note', label: 'Line note', width: 220 },
  { key: 'department', label: 'Department', width: 170 },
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

const fmt = (sen: number | null | undefined) => fmtSen(sen);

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

export const jeStatus = (r: JournalEntry): string =>
  r.reversed ? 'REVERSED' : r.posted ? 'POSTED' : 'DRAFT';

export const rmToSen = (raw: string): number | null => {
  const t = raw.trim();
  if (!t) return 0;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
};
export const senToRm = (sen: number): string => (sen > 0 ? (sen / 100).toFixed(2) : '');

export type DraftLine = {
  accountCode: string; debit: string; credit: string; notes: string;
  department: Department | '';
  subDepartmentId?: string | null;
  projectId?: number | null; unitId?: string | null;
  partyType?: string | null; partyCode?: string | null; partyName?: string | null;
};
const EMPTY_LINE: DraftLine = { accountCode: '', debit: '', credit: '', notes: '', department: '', projectId: null, unitId: null };
const departmentOf = (d: string | null | undefined): Department | '' => (DEPARTMENT_OPTIONS.some((o) => o.value === d) ? (d as Department) : '');
const tagsOf = (l: JournalEntryLine): Pick<DraftLine, 'projectId' | 'unitId'> => ({ ...(l.project_id != null ? { projectId: l.project_id } : {}), ...(l.unit_id ? { unitId: l.unit_id } : {}) });

export type DraftSeed = { narration: string; lines: DraftLine[] };

const subOf = (l: JournalEntryLine): { subDepartmentId?: string } => {
  const s = (l as { sub_department_id?: string | null }).sub_department_id ?? null;
  return s ? { subDepartmentId: s } : {};
};

export const seedFromEntry = (je: JournalEntry, lines: JournalEntryLine[]): DraftSeed => ({
  narration: je.narration ?? '',
  lines: lines.map((l) => ({ accountCode: l.account_code, debit: senToRm(l.debit_sen), credit: senToRm(l.credit_sen), notes: l.notes ?? '', department: departmentOf(l.department), ...subOf(l), ...tagsOf(l) })),
});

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

export const AccountCell = ({ code, name }: { code: string; name: string | null | undefined }) => (
  <span style={{ display: 'inline-block', lineHeight: 1.25 }}>
    <span>{code}</span>
    {name && <><br /><span style={{ fontSize: 'var(--fs-12)', color: 'var(--c-ink-soft, #555)' }}>{name}</span></>}
  </span>
);

export const NewJournalForm = ({ onDone, initial, editing }: { onDone: () => void; initial?: DraftSeed | null; editing?: EditSeed | null }) => {
  const accounts = useAccounts();
  const createM = useCreateJournalEntry();
  const editM = useEditJournalEntry();
  const [entryDate, setEntryDate] = useState(() => editing?.entryDate ?? todayMyt());
  const [narration, setNarration] = useState(initial?.narration ?? '');
  const [lines, setLines] = useState<DraftLine[]>(initial && initial.lines.length > 0 ? initial.lines.map((l) => ({ ...l })) : [{ ...EMPTY_LINE }, { ...EMPTY_LINE }]);

  const all = accounts.data?.accounts ?? [];
  // Postable = active and not a header (retired children count, docs/bugs/0693)
  // — the engine's own rule from its one screen-side home, applied here so the
  // picker cannot offer an account the post will refuse.
  const postable = useMemo(() => leafAccounts(all), [all]);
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

  const canSave = !totals.bad && totals.dr === totals.cr && totals.dr > 0
    && lines.every((l) => l.accountCode || (!l.debit && !l.credit))
    && lines.every((l) => !l.accountCode || !!l.department);

  const jeCols = useLineColumns('conts:journal-lines', JE_LINE_COLS);
  const setLine = (i: number, patch: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const pending = createM.isPending || editM.isPending;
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
    if (editing) editM.mutate({ id: editing.id, ...body }, { onSuccess: onDone });
    else createM.mutate(body, { onSuccess: onDone });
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
            {initial && <span style={{ fontWeight: 400, fontSize: 'var(--fs-13)', color: 'var(--c-ink-soft, #555)' }}> · copied — check the date, the figures and the notes before saving</span>}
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
              account: <SearchCombo fill options={options} value={l.accountCode} onChange={(code) => setLine(i, { accountCode: code })}
                placeholder="Type a code or a name…" aria-label={`Line ${i + 1} account`} />,
              debit: <input style={{ ...fieldStyle, width: '100%', textAlign: 'right' }} placeholder="0.00" inputMode="decimal" aria-label={`Line ${i + 1} debit`}
                value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} />,
              credit: <input style={{ ...fieldStyle, width: '100%', textAlign: 'right' }} placeholder="0.00" inputMode="decimal" aria-label={`Line ${i + 1} credit`}
                value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} />,
              note: <input style={{ ...fieldStyle, width: '100%' }} placeholder="Line note" aria-label={`Line ${i + 1} note`}
                value={l.notes} onChange={(e) => setLine(i, { notes: e.target.value })} />,
              department: <SubDepartmentSelect style={{ ...fieldStyle, width: '100%' }} label={`Line ${i + 1} department`} blank="Department…"
                value={{ department: l.department, subDepartmentId: l.subDepartmentId ?? null }} onChange={(v) => setLine(i, { ...v, unitId: v.department === 'rental' ? l.unitId ?? null : null })} />,
              project: <ProjectPicker value={l.projectId ?? null} onChange={(id) => setLine(i, { projectId: id })} placeholder="No project" ariaLabel={`Line ${i + 1} project`} inputClass="" />,
              unit: l.department === 'rental'
                ? <UnitPicker value={l.unitId ?? null} onChange={(u) => setLine(i, { unitId: u })} ariaLabel={`Line ${i + 1} unit`} inputClass="" />
                : <span style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-12)' }}>—</span>,
            };
            return (
              <tr key={i}>
                {jeCols.cols.map((c) => <td key={c.key} style={jeTd}>{cell[c.key]}</td>)}
                <td style={{ ...jeTd, whiteSpace: 'nowrap' }}>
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
          {totals.dr === totals.cr && totals.dr > 0 && !totals.bad
            ? <b style={{ color: 'var(--c-secondary-a, #2F5D4F)' }}>balanced</b>
            : <b style={{ color: 'var(--c-festive-b, #B8331F)' }}>{totals.bad ? 'invalid amounts' : 'not balanced'}</b>}
        </span>
        <button type="button" style={btnStyle(true)} disabled={!canSave || pending} onClick={submit}>
          {pending ? 'Saving…' : editing?.posted ? 'Save & post' : 'Save draft'}
        </button>
      </div>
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

  return (
    <div style={cardStyle} className="space-y-3">
      {!je ? (
        <div style={{ fontSize: 'var(--fs-13)' }}>{q.isLoading ? 'Loading…' : 'Entry not found.'}</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={styles.codeChip}>{je.je_no}</span>
            <span>{fmtDateOrDash(je.entry_date)}</span>
            <span>{je.source_type}{je.source_doc_no ? ` · ${je.source_doc_no}` : ''}</span>
            <span className={`${styles.statusPill} ${je.posted ? styles.statusActive : styles.statusInactive}`}>{jeStatus(je)}</span>
            <span style={{ flex: 1 }} />
            {je.source_type === 'MANUAL' && !je.posted && !je.reversed && (
              <button type="button" style={btnStyle(true)} disabled={postM.isPending}
                onClick={() => postM.mutate(id)}>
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
