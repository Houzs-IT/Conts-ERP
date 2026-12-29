import type { ReactElement } from 'react';
import styles from './PaintLineBlock.module.css';

const SHORT_UNIT_LENGTH = 4;

export function PaintNumberField({ id, paintName, label, unit, value, placeholder, isInvalid, errorId, className = '', onType }: {
  id: string;
  paintName: string;
  label: string;
  unit: string;
  value: string;
  placeholder?: string;
  isInvalid: boolean;
  errorId: string;
  className?: string;
  onType: (typed: string) => void;
}): ReactElement {
  const unitId = `${id}-unit`;
  const input = (
    <input
      id={id}
      type="text"
      className={styles.control}
      inputMode="decimal"
      autoComplete="off"
      placeholder={placeholder}
      value={value}
      aria-label={`${paintName}: ${label}`}
      aria-invalid={isInvalid}
      aria-describedby={unit ? `${unitId} ${errorId}` : errorId}
      onChange={(event) => onType(event.target.value)}
    />
  );
  return (
    <div className={`${styles.field} ${className}`}>
      <label className={styles.label} htmlFor={id}>{label}</label>
      {unit ? (
        <span className={unit.length > SHORT_UNIT_LENGTH ? `${styles.unitBox} ${styles.longUnitBox}` : styles.unitBox}>
          {input}
          <span id={unitId} className={styles.unit}>{unit}</span>
        </span>
      ) : input}
    </div>
  );
}
