import { useEffect, useId, useRef, type ReactElement, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../../../components/Button';
import { MAX_FORMULA_LENGTH, SKU_COVERS_KEY, SKU_COVERS_LABEL, formulaProblem, readTokens, tidyFormula, type FormulaToken, type Measurement } from '../../../../vendor/shared/material-formula';
import styles from './CalculationTab.module.css';
import { BUTTON_CLASS, HELP_CLASS } from './fields';

type NamedNumbers = ReadonlyArray<Pick<Measurement, 'key' | 'label'>>;

// Setting the value directly would clear the browser's undo history, so edits go through execCommand where it exists.
function replaceSelection(field: HTMLTextAreaElement, text: string): void {
  if (document.execCommand(text ? 'insertText' : 'delete', false, text)) return;
  field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function insertName(field: HTMLTextAreaElement, name: string): void {
  field.focus();
  const before = field.value.slice(0, field.selectionStart);
  const after = field.value.slice(field.selectionEnd);
  replaceSelection(field, `${before && !/[\s(]$/.test(before) ? ' ' : ''}{${name}}${after && !/^[\s)]/.test(after) ? ' ' : ''}`);
}

function useWholeNameBackspace(names: NamedNumbers) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const namesRef = useRef(names);
  namesRef.current = names;
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    const deleteWholeName = (event: InputEvent): void => {
      if (event.inputType !== 'deleteContentBackward' || field.selectionStart !== field.selectionEnd) return;
      const token = readTokens(field.value, namesRef.current).find(({ kind, end }) => kind === 'name' && end === field.selectionStart);
      if (!token || !event.cancelable) return;
      event.preventDefault();
      field.setSelectionRange(token.start, token.end);
      replaceSelection(field, '');
    };
    field.addEventListener('beforeinput', deleteWholeName);
    return () => field.removeEventListener('beforeinput', deleteWholeName);
  }, []);
  return fieldRef;
}

function markClassOf(token: FormulaToken): string | undefined {
  if (token.kind === 'unreadable') return styles.badName;
  if (token.kind !== 'name') return undefined;
  return token.key === SKU_COVERS_KEY ? styles.coverName : styles.inputName;
}

function HighlightedText({ text, names }: { text: string; names: NamedNumbers }): ReactElement {
  const pieces: ReactNode[] = [];
  let position = 0;
  for (const token of readTokens(text, names)) {
    const markClass = markClassOf(token);
    if (!markClass) continue;
    pieces.push(text.slice(position, token.start), <mark key={token.start} className={markClass}>{text.slice(token.start, token.end)}</mark>);
    position = token.end;
  }
  return <div aria-hidden="true" className={styles.formulaText}>{pieces}{text.slice(position)}{'\u200b'}</div>;
}

export function FormulaField({ text, names, canEdit, hint, problem, onChange }: {
  text: string;
  names: NamedNumbers;
  canEdit: boolean;
  hint: string;
  problem?: string;
  onChange: (text: string) => void;
}): ReactElement {
  const hintId = useId();
  const fieldRef = useWholeNameBackspace(names);
  const tidy = (): void => {
    const tidied = tidyFormula(text, names);
    if (tidied !== text && formulaProblem(text, names) === null) onChange(tidied);
  };
  return (
    <>
      {canEdit && (
        <div role="group" aria-label="Add a name to the formula" className="flex flex-wrap gap-2">
          {[...names.map(({ label }) => label).filter(Boolean), SKU_COVERS_LABEL].map((name) => (
            <Button key={name} type="button" variant="secondary" className={`${BUTTON_CLASS} max-w-full !px-3`} onMouseDown={(event) => event.preventDefault()} onClick={() => { if (fieldRef.current) insertName(fieldRef.current, name); }}>
              <Plus size={14} strokeWidth={1.75} className="shrink-0" /> <span className="truncate">{name}</span>
            </Button>
          ))}
        </div>
      )}
      <div className={styles.formulaBox}>
        <HighlightedText text={text} names={names} />
        <textarea
          ref={fieldRef} rows={1} className={styles.formulaInput} value={text} disabled={!canEdit} maxLength={MAX_FORMULA_LENGTH}
          aria-label="Formula" aria-describedby={hintId} aria-invalid={Boolean(problem)} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off"
          onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
          onChange={(event) => onChange(event.target.value.replace(/\s*\n\s*/g, ' '))} onBlur={tidy}
        />
      </div>
      <p id={hintId} aria-live="polite" className={`min-h-[18px] break-words ${problem ? 'text-[12px] font-medium text-[color:var(--c-error)]' : HELP_CLASS}`}>{problem ?? hint}</p>
    </>
  );
}
