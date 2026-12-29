import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '../../../../components/Button';
import styles from '../../Products.module.css';
import { showStoredFormula, storeShownFormula, type NamedMeasurement } from './formulaText';

export const LABEL_CLASS = 'text-[12px] font-semibold text-ink-secondary';
export const HELP_CLASS = 'text-[12px] text-ink-secondary';
export const INPUT_CLASS = `${styles.fieldInput} w-full min-w-0 max-md:min-h-11 aria-[invalid=true]:!border-err`;
export const ICON_BUTTON_CLASS = `${styles.iconBtn} min-h-9 min-w-9 shrink-0 items-center justify-center max-md:min-h-11 max-md:min-w-11`;

export interface ControlProps { id: string; 'aria-describedby': string; 'aria-invalid': boolean }

export const ErrorText = ({ id, children }: { id?: string; children?: string }) => (
  <p id={id} role={id ? undefined : 'alert'} className="break-words text-[12px] font-medium text-err empty:hidden">{children}</p>
);

export function Field({ label, problem, className = '', children }: {
  label: string; problem?: string; className?: string; children: (control: ControlProps) => ReactNode;
}) {
  const fieldId = useId();
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={fieldId} className={LABEL_CLASS}>{label}</label>
      {children({ id: fieldId, 'aria-describedby': `${fieldId}-error`, 'aria-invalid': Boolean(problem) })}
      <ErrorText id={`${fieldId}-error`}>{problem}</ErrorText>
    </div>
  );
}

export function TextField({ label, value, onChange, problem, className, ...inputProps }: {
  label: string; value: string; onChange: (typedText: string) => void; problem?: string; className?: string;
  placeholder?: string; maxLength?: number; inputMode?: 'decimal'; autoFocus?: boolean;
}) {
  return (
    <Field label={label} problem={problem} className={className}>
      {(control) => <input type="text" autoComplete="off" className={INPUT_CLASS} value={value} onChange={(event) => onChange(event.target.value)} {...inputProps} {...control} />}
    </Field>
  );
}

export function SelectField({ label, value, onChange, options, autoFocus }: {
  label: string; value: string; onChange: (picked: string) => void; options: ReadonlyArray<{ value: string; label: string }>; autoFocus?: boolean;
}) {
  return (
    <Field label={label}>
      {(control) => (
        <select className={`${styles.fieldSelect} w-full min-w-0 max-md:min-h-11`} value={value} autoFocus={autoFocus} onChange={(event) => onChange(event.target.value)} {...control}>
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      )}
    </Field>
  );
}

export function FormulaField({ formula, onChange, insertable, names, problem }: {
  formula: string; onChange: (formula: string) => void;
  insertable: readonly NamedMeasurement[]; names: readonly NamedMeasurement[]; problem?: string;
}) {
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<{ start: number; end: number; text: string } | null>(null);
  const [typedText, setTypedText] = useState<string | null>(null);
  const shownText = typedText ?? showStoredFormula(formula, names);

  useLayoutEffect(() => {
    const textArea = textAreaRef.current;
    if (!textArea) return;
    textArea.style.height = 'auto';
    textArea.style.height = `${textArea.scrollHeight + 2}px`;
  }, [shownText]);

  const changeText = (text: string): void => {
    setTypedText(text);
    onChange(storeShownFormula(text, names));
  };
  const insertText = (before: string, after = ''): void => {
    const textArea = textAreaRef.current;
    if (!textArea) return;
    const textLength = textArea.value.length;
    const { start, end } = caretRef.current?.text === textArea.value ? caretRef.current : { start: textLength, end: textLength };
    const selectedText = textArea.value.slice(start, end);
    textArea.focus();
    textArea.setRangeText(before + selectedText + after, start, end, 'end');
    if (after && !selectedText) textArea.setSelectionRange(start + before.length, start + before.length);
    caretRef.current = { start: textArea.selectionStart, end: textArea.selectionEnd, text: textArea.value };
    changeText(textArea.value);
  };

  return (
    <Field label="Formula" problem={problem}>
      {(control) => (
        <>
          <div role="group" aria-label="Tap to insert" className="mb-1 flex flex-wrap items-center gap-2">
            <span className={HELP_CLASS}>Tap to insert</span>
            {insertable.map(({ key, name }) => (
              <Button key={key} type="button" variant="secondary" className="!h-auto min-h-9 max-w-full !px-3 text-left !font-medium max-md:min-h-11" onClick={() => insertText(`{${name}}`)}>{name}</Button>
            ))}
            <Button type="button" variant="secondary" className="!px-3 !font-medium max-md:min-h-11" onClick={() => insertText('roundup(', ')')}>Round up ( )</Button>
          </div>
          <textarea
            ref={textAreaRef} rows={1} spellCheck={false} autoComplete="off" value={shownText} {...control}
            className={`${INPUT_CLASS} resize-none !font-semibold leading-6`}
            onChange={(event) => changeText(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
            onSelect={({ currentTarget }) => { caretRef.current = { start: currentTarget.selectionStart, end: currentTarget.selectionEnd, text: currentTarget.value }; }}
            onBlur={() => setTypedText(null)}
          />
        </>
      )}
    </Field>
  );
}

export interface PickOption { code: string; title: string; detail: string }

export function MultiPick({ legend, searchLabel, emptyText, searchText, onSearch, options, listNote, picked, onChange, findBlockedReason, problem }: {
  legend: string; searchLabel: string; emptyText: string; searchText: string; onSearch: (searchText: string) => void;
  options: readonly PickOption[] | null; listNote?: string; picked: readonly PickOption[]; onChange: (codes: string[]) => void;
  findBlockedReason: (code: string) => string; problem?: string;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  const errorId = `${useId()}-error`;
  const pickedCodes = picked.map(({ code }) => code);
  const unpick = (code: string): void => {
    onChange(pickedCodes.filter((pickedCode) => pickedCode !== code));
    searchRef.current?.focus();
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className={`mb-1 ${LABEL_CLASS}`}>{legend}</legend>
      {picked.length === 0 && <p className={HELP_CLASS}>{emptyText}</p>}
      {picked.length > 0 && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-2">
          {picked.map(({ code, title, detail }) => (
            <li key={code} className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-surface ps-3">
              <span className="min-w-0 break-words py-1 text-[12px] text-ink-secondary">
                <strong className="block font-semibold text-ink">{title}</strong>{detail}
              </span>
              <button type="button" className={ICON_BUTTON_CLASS} aria-label={`Remove ${title}`} title={`Remove ${title}`} onClick={() => unpick(code)}><X size={14} strokeWidth={1.75} /></button>
            </li>
          ))}
        </ul>
      )}
      <input ref={searchRef} type="search" className={INPUT_CLASS} value={searchText} aria-label={searchLabel} placeholder={searchLabel} aria-describedby={errorId} aria-invalid={Boolean(problem)} onChange={(event) => onSearch(event.target.value)} />
      <ErrorText id={errorId}>{problem}</ErrorText>
      {options && (
        <div role="group" aria-label={legend} className="max-h-56 overflow-y-auto rounded-md border border-border bg-surface">
          {options.map(({ code, title, detail }) => {
            const isPicked = pickedCodes.includes(code);
            const blockedReason = isPicked ? '' : findBlockedReason(code);
            return (
              <label key={code} className={`flex min-h-10 items-center gap-3 px-3 py-1 text-[13px] max-md:min-h-11 ${blockedReason ? 'text-ink-muted' : 'cursor-pointer hover:bg-surface-2'}`}>
                <input type="checkbox" className="h-[18px] w-[18px] shrink-0" checked={isPicked} disabled={Boolean(blockedReason)} onChange={() => onChange(isPicked ? pickedCodes.filter((pickedCode) => pickedCode !== code) : [...pickedCodes, code])} />
                <span className="min-w-0 break-words">
                  <span className="block font-semibold">{title}</span>
                  {detail && <span className="block text-[12px] text-ink-secondary">{detail}</span>}
                  {blockedReason && <span className="block text-[12px] font-semibold text-warning-text">{blockedReason}</span>}
                </span>
              </label>
            );
          })}
          {listNote && <p role="status" className={`px-3 py-2 ${HELP_CLASS}`}>{listNote}</p>}
        </div>
      )}
    </fieldset>
  );
}
