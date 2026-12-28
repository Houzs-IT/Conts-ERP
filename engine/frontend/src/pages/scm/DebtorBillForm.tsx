// ----------------------------------------------------------------------------
// DebtorBillForm — the one form behind New, Edit and Copy of an Other Debtor
// bill (owner 2026-09-06: 刚刚说的功能这普通 payment 也要有,other debtor bill
// 那边也要有 — the AP invoice's round 3 carried to its sibling). A debtor bill
// posts the moment it exists, so New and Copy read "Post bill"; an Edit
// re-posts (the route writes the contra and the fresh entry). Lines in the
// owner's order — account, description, amount — Insert adds a line and lands
// on it, Enter on an amount moves down, amounts read 1,800.00. A line with a
// description and neither account nor amount is a TEXT line (owner 2026-09-21:
// 有一些我只想放 description 罢了): it prints on the invoice and books nothing.
// ----------------------------------------------------------------------------

import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { type Department } from '../../conts/department';
import { nextLineSub, SubDepartmentSelect } from '../../conts/SubDepartmentSelect';
import { X } from 'lucide-react';
import { Button } from '@2990s/design-system';
import { AddLineButton } from '../../vendor/scm/components/AddLineButton';
import type { Account } from '../../vendor/scm/lib/accounting-queries';
import { AccountSelect } from '../../vendor/scm/components/AccountSelect';
import { useSaveHotkey, SAVE_HOTKEY_HINT } from '../../vendor/scm/lib/use-save-hotkey';
import { DateField } from '../../vendor/scm/components/DateField';
import { MoneyInput } from '../../vendor/scm/components/MoneyInput';
import { fmtSen } from '../../vendor/shared/format';
import styles from './SalesOrderDetail.module.css';

/* Conts: each money line's department (finance phase 1, spec 3.5), required before saving; a text line has none. */
export type BillFormLine = { rid: number; description: string; creditAccountCode: string; amountSen: number; department: Department | ''; subDepartmentId?: string | null };
export type BillFormValues = { billDate: string; notes: string; lines: BillFormLine[] };
export type BillFormMode = 'new' | 'edit' | 'copy';
export type BillFormSubmit = { billDate: string; notes?: string; lines: Array<{ description?: string; creditAccountCode?: string; amountSen: number; department?: Department }> };

const myt = (): string => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
export const emptyBillLine = (rid: number, department: Department | '' = '', subDepartmentId: string | null = null): BillFormLine => ({ rid, description: '', creditAccountCode: '', amountSen: 0, department, subDepartmentId });
export const emptyBillForm = (): BillFormValues => ({ billDate: myt(), notes: '', lines: [emptyBillLine(1)] });

/** A description with neither account nor amount: text on the paper, nothing in the books. */
export const isTextLine = (l: BillFormLine): boolean => !l.creditAccountCode && l.amountSen <= 0 && l.description.trim().length > 0;

export const toBillSubmit = (v: BillFormValues): BillFormSubmit => ({
  billDate: v.billDate,
  ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
  lines: v.lines
    .filter((l) => (l.creditAccountCode && l.amountSen > 0) || isTextLine(l))
    .map((l) => (isTextLine(l)
      ? { description: l.description.trim(), amountSen: 0 }
      : {
        ...(l.description.trim() ? { description: l.description.trim() } : {}),
        creditAccountCode: l.creditAccountCode, amountSen: l.amountSen, ...(l.department ? { department: l.department } : {}),
        ...(l.subDepartmentId ? { subDepartmentId: l.subDepartmentId } : {}),
      })),
});

type MoneyLineEntry = Pick<BillFormLine, 'rid' | 'description' | 'creditAccountCode' | 'amountSen' | 'department'>;
export type LineProblem = { rid: number; field: 'account' | 'amount' | 'department'; message: string };
const WRONG_BOX_BORDER = 'var(--c-festive-b)';

export const isBlankMoneyLine = (line: MoneyLineEntry): boolean => !line.description.trim() && !line.creditAccountCode && line.amountSen <= 0;

export const lineProblemsOf = <Line extends MoneyLineEntry>(lines: readonly Line[], isIgnored: (line: Line) => boolean): LineProblem[] => lines.flatMap((line, lineIndex) => {
  if (isIgnored(line)) return [];
  const problemOf = (field: LineProblem['field'], fix: string): LineProblem => ({ rid: line.rid, field, message: `Line ${lineIndex + 1}: ${fix}.` });
  return [
    ...(line.creditAccountCode ? [] : [problemOf('account', 'choose an account')]),
    ...(line.amountSen > 0 ? [] : [problemOf('amount', 'enter an amount above 0')]),
    ...(line.department ? [] : [problemOf('department', 'choose a department')]),
  ];
});

export const lineBoxOf = (form: HTMLElement | null, { rid, field }: LineProblem): HTMLElement | null => {
  const cell = `[data-line="${rid}"] [data-field="${field}"]`;
  return form?.querySelector<HTMLElement>(`${cell} input, ${cell} select`) ?? null;
};

export const useMarkedLineBoxes = (formRef: RefObject<HTMLElement | null>, problems: readonly LineProblem[], problemsId: string): void => {
  useEffect(() => {
    const wrongBoxes = problems.flatMap((problem) => lineBoxOf(formRef.current, problem) ?? []);
    for (const box of wrongBoxes) {
      box.setAttribute('aria-invalid', 'true');
      box.setAttribute('aria-describedby', problemsId);
      box.style.borderColor = WRONG_BOX_BORDER;
    }
    return () => {
      for (const box of wrongBoxes) {
        box.removeAttribute('aria-invalid');
        box.removeAttribute('aria-describedby');
        box.style.borderColor = '';
      }
    };
  });
};

const soft: React.CSSProperties = { fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' };
const th: React.CSSProperties = {
  padding: '6px 8px', textAlign: 'left', fontSize: 'var(--fs-11)', fontWeight: 600, letterSpacing: '0.04em',
  textTransform: 'uppercase', color: 'var(--fg-muted)', borderBottom: '1px solid var(--border-weak, #e3e1da)', whiteSpace: 'nowrap',
};
const td: React.CSSProperties = { padding: '6px 8px', verticalAlign: 'middle' };
const right: React.CSSProperties = { textAlign: 'right', fontFamily: 'var(--font-mono)' };
const iconBtn: React.CSSProperties = { border: 'none', background: 'none', cursor: 'pointer', color: 'var(--fg-muted)', padding: 2 };

export const DebtorBillForm = ({ mode, initial, accounts, receivedSen = 0, saving, onSubmit, onCancel }: {
  mode: BillFormMode;
  initial: BillFormValues;
  accounts: Account[];
  /** Money already received against the bill being edited: the total may not fall below it. */
  receivedSen?: number;
  saving: boolean;
  onSubmit: (values: BillFormSubmit) => void | Promise<void>;
  onCancel: () => void;
}) => {
  const [v, setV] = useState<BillFormValues>(initial);
  const patchLine = (rid: number, patch: Partial<BillFormLine>) =>
    setV((prev) => ({ ...prev, lines: prev.lines.map((l) => (l.rid === rid ? { ...l, ...patch } : l)) }));

  /* Insert adds a line and lands on it; Enter on an amount moves down. */
  const tableRef = useRef<HTMLTableElement>(null);
  const [landOn, setLandOn] = useState<number | null>(null);
  useEffect(() => {
    if (landOn == null) return;
    tableRef.current?.querySelector<HTMLInputElement>(`tr[data-line="${landOn}"] input[role="combobox"]`)?.focus();
    setLandOn(null);
  }, [landOn, v.lines]);
  const addLine = (land: boolean) => {
    setV((prev) => {
      const rid = Math.max(0, ...prev.lines.map((x) => x.rid)) + 1;
      if (land) setLandOn(rid);
      const above = nextLineSub(prev.lines.map((x) => ({ department: x.department, subDepartmentId: x.subDepartmentId ?? null })));
      return { ...prev, lines: [...prev.lines, emptyBillLine(rid, above.department, above.subDepartmentId)] };
    });
  };
  const removeLine = (rid: number) => setV((prev) => (prev.lines.length > 1 ? { ...prev, lines: prev.lines.filter((l) => l.rid !== rid) } : prev));
  const hopFrom = (rid: number) => {
    const next = v.lines.at(v.lines.findIndex((l) => l.rid === rid) + 1);
    if (next) setLandOn(next.rid); else addLine(true);
  };

  const total = v.lines.reduce((s, l) => s + (l.amountSen > 0 ? l.amountSen : 0), 0);
  const belowReceived = mode === 'edit' && total < receivedSen;
  const [hasTriedToSave, setHasTriedToSave] = useState(false);
  const problemsId = useId();
  const lineProblems = lineProblemsOf(v.lines, (line) => isBlankMoneyLine(line) || isTextLine(line));
  const shownProblems = hasTriedToSave ? lineProblems : [];
  useMarkedLineBoxes(tableRef, shownProblems, problemsId);
  const ready = !!v.billDate && (total > 0 || lineProblems.length > 0) && !belowReceived;
  const save = () => {
    setHasTriedToSave(true);
    if (lineProblems.length > 0) {
      lineBoxOf(tableRef.current, lineProblems[0])?.focus();
      return;
    }
    void onSubmit(toBillSubmit(v));
  };
  const saveLabel = mode === 'edit' ? 'Save & re-post' : 'Post bill';
  /* F3 / Ctrl+S = the save button (owner 2026-09-08: 像 autocount 按 f3);
     a form that is not ready ignores it, as the button would. */
  useSaveHotkey(() => { if (ready) save(); }, !saving);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', fontSize: 'var(--fs-13)' }}>
      {mode === 'edit' && (
        <div style={{ fontSize: 'var(--fs-12)', color: 'var(--c-orange)' }}>
          This bill is on the books — saving re-posts it: the old journal gets a contra, a fresh one books what you save.
          {receivedSen > 0 ? ` ${fmtSen(receivedSen)} is already received against it, so the total cannot fall below that.` : ''}
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(150px, 1fr) minmax(280px, 3fr)', gap: 'var(--space-3)' }}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Bill date *</span>
          <DateField fullWidth className={styles.fieldInput} value={v.billDate} onChange={(iso) => setV((p) => ({ ...p, billDate: iso }))} aria-label="Bill date" />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Description</span>
          <input className={styles.fieldInput} value={v.notes} onChange={(e) => setV((p) => ({ ...p, notes: e.target.value }))} aria-label="Bill description"
            placeholder="What this bill is for" />
        </label>
      </div>

      {shownProblems.length > 0 && (
        <div id={problemsId} role="alert" style={{ color: WRONG_BOX_BORDER }}>
          {shownProblems.map((problem) => <div key={`${problem.rid}-${problem.field}`}>{problem.message}</div>)}
        </div>
      )}
      <table ref={tableRef} style={{ width: '100%', borderCollapse: 'collapse' }}
        onKeyDown={(e) => { if (e.key === 'Insert') { e.preventDefault(); addLine(true); } }}>
        <thead>
          <tr>
            <th style={{ ...th, width: '34%' }}>Account</th>
            <th style={th}>Description</th>
            <th style={{ ...th, textAlign: 'right', width: 150 }}>Amount (RM)</th>
            <th style={{ ...th, width: 150 }}>Department</th>
            <th style={{ ...th, width: 36 }} />
          </tr>
        </thead>
        <tbody>
          {v.lines.map((l, lineIndex) => (
            <tr key={l.rid} data-line={l.rid}>
              <td style={td} data-field="account">
                <AccountSelect accounts={accounts} value={l.creditAccountCode} className={styles.fieldInput}
                  onChange={(code) => patchLine(l.rid, { creditAccountCode: code })} placeholder="— account this line credits —" />
              </td>
              <td style={td}>
                <input className={styles.fieldInput} style={{ width: '100%' }} placeholder="Description" value={l.description} aria-label={`line ${lineIndex + 1} description`}
                  onChange={(e) => patchLine(l.rid, { description: e.target.value })} />
              </td>
              <td style={td} data-field="amount">
                <MoneyInput bare valueSen={l.amountSen} inputClassName={styles.fieldInput} selectOnFocus aria-label={`line ${lineIndex + 1} amount`}
                  placeholder="0.00" style={{ width: '100%' }}
                  onCommit={(sen) => patchLine(l.rid, { amountSen: sen ?? 0 })}
                  onKeyDown={(e) => { if (e.key === 'Enter') hopFrom(l.rid); }} />
              </td>
              <td style={td} data-field="department">
                <SubDepartmentSelect className={styles.fieldInput} style={{ width: '100%' }} label={`line ${lineIndex + 1} department`}
                  value={{ department: l.department, subDepartmentId: l.subDepartmentId ?? null }} onChange={(v) => patchLine(l.rid, v)} />
              </td>
              <td style={td}>
                {v.lines.length > 1 && (
                  <button type="button" aria-label={`remove line ${lineIndex + 1}`} onClick={() => removeLine(l.rid)} style={iconBtn}>
                    <X size={14} strokeWidth={1.75} />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr style={{ borderTop: '1px solid var(--border-weak, #e3e1da)' }}>
            <td colSpan={2} style={td}>
              <AddLineButton variant="ghost" onClick={() => addLine(true)} />
              <span style={{ ...soft, marginLeft: 'var(--space-3)' }}>Insert adds a line · Enter on an amount moves down · a description alone is a text line: it prints, books nothing</span>
            </td>
            <td style={{ ...td, ...right, fontWeight: 700, color: belowReceived ? 'var(--c-festive-b, #B8331F)' : undefined }}>Total {fmtSen(total)}</td>
            <td />
            <td />
          </tr>
        </tfoot>
      </table>

      <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'flex-end', alignItems: 'center' }}>
        {belowReceived && <span style={{ fontSize: 'var(--fs-12)', color: 'var(--c-festive-b, #B8331F)' }}>The total cannot fall below the {fmtSen(receivedSen)} already received.</span>}
        <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>{SAVE_HOTKEY_HINT}</span>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" onClick={save} disabled={saving || !ready}>
          {saving ? 'Saving…' : saveLabel}
        </Button>
      </div>
    </div>
  );
};
