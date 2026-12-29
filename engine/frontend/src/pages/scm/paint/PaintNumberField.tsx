import type { ReactElement } from 'react';
import styles from './PaintLineBlock.module.css';

export function PaintNumberField({ id, label, unit, value, placeholder, isInvalid, errorId, className = '', onType }: {
  id: string;
  label: string;
  unit: string;
  value: string;
  placeholder?: string;
  isInvalid: boolean;
  errorId: string;
  className?: string;
  onType: (typed: string) => void;
}): ReactElement {
  const input = (
    <input
      id={id}
      type="text"
      className={styles.control}
      inputMode="decimal"
      autoComplete="off"
      placeholder={placeholder}
      value={value}
      aria-invalid={isInvalid}
      aria-describedby={errorId}
      onChange={(event) => onType(event.target.value)}
    />
  );
  return (
    <div className={`${styles.field} ${className}`}>
      <label className={styles.label} htmlFor={id}>{label}</label>
      {unit ? <span className={styles.unitBox}>{input}<span className={styles.unit}>{unit}</span></span> : input}
    </div>
  );
}
