import { useId, type ReactElement, type ReactNode } from 'react';
import styles from '../../Products.module.css';

export const LABEL_CLASS = 'text-[12px] font-semibold text-ink-secondary';
export const HELP_CLASS = 'text-[12px] text-ink-secondary';
export const HEADING_CLASS = 'text-[15px] font-bold text-ink';
export const CARD_CLASS = 'rounded-xl border border-border bg-surface p-4';
export const INPUT_CLASS = `${styles.fieldInput} w-full min-w-0 max-md:min-h-11 disabled:opacity-60 aria-[invalid=true]:!border-[color:var(--c-error)]`;
export const SELECT_CLASS = `${styles.fieldSelect} min-w-0 max-md:min-h-11 disabled:opacity-60 aria-[invalid=true]:!border-[color:var(--c-error)]`;
export const ICON_BUTTON_CLASS = 'inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-surface-2 hover:text-ink disabled:opacity-60 max-md:min-h-11 max-md:min-w-11';
export const WARNING_CLASS = 'break-words rounded-md bg-warning-bg px-3 py-2 text-[13px] font-semibold text-warning-text';
export const BUTTON_CLASS = 'max-md:!h-11';

export interface ControlProps { id: string; 'aria-describedby': string; 'aria-invalid': boolean }

export const ErrorText = ({ id, children }: { id?: string; children?: string }): ReactElement => (
  <p id={id} role={id ? undefined : 'alert'} className="break-words text-[12px] font-medium text-[color:var(--c-error)] empty:hidden">{children}</p>
);

export function Field({ id, label, problem, children }: { id?: string; label: string; problem?: string; children: (control: ControlProps) => ReactNode }): ReactElement {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={fieldId} className={LABEL_CLASS}>{label}</label>
      {children({ id: fieldId, 'aria-describedby': `${fieldId}-error`, 'aria-invalid': Boolean(problem) })}
      <ErrorText id={`${fieldId}-error`}>{problem}</ErrorText>
    </div>
  );
}
