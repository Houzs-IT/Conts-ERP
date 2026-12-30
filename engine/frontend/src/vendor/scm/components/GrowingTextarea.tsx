import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import styles from './GrowingTextarea.module.css';

type GrowingTextareaProps = Omit<ComponentPropsWithoutRef<'textarea'>, 'value' | 'rows'> & { value: string };

export function GrowingTextarea({ value, className = '', style, ...textareaProps }: GrowingTextareaProps): ReactElement {
  return (
    <span className={styles.box}>
      <textarea {...textareaProps} rows={1} value={value} className={`${className} ${styles.field}`} style={style} />
      <span aria-hidden="true" data-text={value || textareaProps.placeholder} className={`${className} ${styles.mirror}`} style={style} />
    </span>
  );
}
