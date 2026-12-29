import { useId } from 'react';
import { COVERAGE_UNITS } from '../../../vendor/shared/material-formula';
import { PAINT_SUB_CATEGORY, readCoverageDraft, type CoverageDraft } from './pieceCoverage';
import styles from '../Products.module.css';

export function PieceCoversField({ draft, sub, isFullRow, onChange }: { draft: CoverageDraft; sub: string | null; isFullRow: boolean; onChange: (draft: CoverageDraft) => void }) {
  const fieldId = useId();
  const { message } = readCoverageDraft(draft);
  const help = sub === PAINT_SUB_CATEGORY
    ? 'One coat from one tin. 5 litres at 112 sqft a litre: type 560.'
    : 'Raw material formulas divide by this. A 24 sqft board: type 24.';
  return (
    <div className={`${styles.field} ${isFullRow ? styles.formGridFull : ''}`}>
      <label htmlFor={fieldId} className={styles.fieldLabel}>One piece covers</label>
      <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
        <input
          id={fieldId} type="text" inputMode="decimal" autoComplete="off" placeholder="e.g. 24" className={`${styles.fieldInput} min-w-0`}
          aria-describedby={`${fieldId}-help`} aria-invalid={Boolean(message)} value={draft.amountText} onChange={(event) => onChange({ ...draft, amountText: event.target.value })}
        />
        <select aria-label="Unit of one piece covers" className={`${styles.fieldSelect} min-w-0`} value={draft.unit} onChange={(event) => onChange({ ...draft, unit: COVERAGE_UNITS.find((unit) => unit === event.target.value) ?? draft.unit })}>
          {COVERAGE_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
        </select>
      </div>
      <span id={`${fieldId}-help`} className={`text-[12px] ${message ? 'font-medium text-err' : 'text-ink-secondary'}`}>{message || help}</span>
    </div>
  );
}
