import { useState, type ReactElement } from 'react';
import { userErrorText } from '../../../lib/error-sentences';
import { useDebouncedValue } from '../../../vendor/scm/lib/hooks';
import { changeMeasure, changePaint, coverageProblem, measureOf } from './paintLineDraft';
import { usePaintSuggestion } from './paintLineQueries';
import type { PaintCatalog, PaintRowDraft, PaintSuggestion } from './paintLineTypes';
import { PaintSelect } from './PaintSelect';
import { PaintTinChoice } from './PaintTinChoice';
import { litreText } from './paintText';
import styles from './PaintLineBlock.module.css';

const SUGGESTION_DELAY_MS = 300;

function workingText(need: number, openings: number, coats: number, sparePercent: number, suggestion: PaintSuggestion): string {
  const { paintedSqft, coveragePerLitre, oneCoatLitres, allCoatsLitres, exactLitres } = suggestion;
  if (paintedSqft === null || coveragePerLitre === null || oneCoatLitres === null || allCoatsLitres === null) return '';
  const subtraction = openings ? `${litreText(need)} - ${litreText(openings)} = ${litreText(paintedSqft)} sqft. ` : '';
  return `${subtraction}${litreText(paintedSqft)} / ${litreText(coveragePerLitre)} sqft per litre = ${litreText(oneCoatLitres)} L a coat, × ${litreText(coats)} = ${litreText(allCoatsLitres)} L, + ${litreText(sparePercent)}% = ${litreText(exactLitres)} L`;
}

export function PaintCalculatedRow({ row, catalog, rowId, onChange, onRemove, focusAfterRender }: {
  row: PaintRowDraft;
  catalog: PaintCatalog;
  rowId: string;
  onChange: (row: PaintRowDraft) => void;
  onRemove: () => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const paint = catalog.paints.find((option) => option.key === row.key);
  const checked = measureOf(row);
  const areaProblem = checked.ok && paint ? coverageProblem(checked.measure, paint) : '';
  const measure = checked.ok && checked.measure.need !== null && !areaProblem ? checked.measure : null;
  const problem = checked.ok ? null : checked;
  const signature = measure ? JSON.stringify([row.key, measure]) : '';
  const isSettled = useDebouncedValue(signature, SUGGESTION_DELAY_MS) === signature;
  const query = usePaintSuggestion(row.key, isSettled ? measure : null);
  const suggestion = measure && isSettled && !query.isPlaceholderData ? query.data : undefined;
  const serverMessage = measure && isSettled && query.error ? userErrorText(query.error, 'The tins could not be worked out. Try again.') : '';

  const isLitres = row.unit === 'L';
  const needId = `${rowId}-need`;
  const errorId = `${rowId}-error`;
  const summary = measure && suggestion && !isLitres
    ? `${litreText(measure.coats)} ${measure.coats === 1 ? 'coat' : 'coats'}, ${litreText(measure.sparePercent)}% spare: ${litreText(suggestion.litres)} L`
    : 'Coats and spare';

  return (
    <li className={styles.paint}>
      <div className={isLitres ? styles.askLitres : styles.ask}>
        <PaintSelect id={`${rowId}-paint`} value={row.key} paints={catalog.paints} onChange={(key) => onChange(changePaint(row, key))} />
        <div className={`${styles.field} ${styles.wall}`}>
          <label className={styles.label} htmlFor={needId}>{isLitres ? 'Paint needed' : 'Wall'}</label>
          <span className={styles.need}>
            <input
              id={needId}
              type="text"
              className={styles.control}
              inputMode="decimal"
              autoComplete="off"
              placeholder={isLitres ? 'e.g. 20' : 'e.g. 540'}
              value={row.need}
              aria-invalid={problem?.field === 'need'}
              aria-describedby={errorId}
              onChange={(event) => onChange(changeMeasure(row, { need: event.target.value }))}
            />
            <select
              className={styles.control}
              aria-label="Unit"
              value={row.unit}
              onChange={(event) => {
                onChange(changeMeasure(row, { unit: event.target.value === 'L' ? 'L' : 'sqft', need: '' }));
                focusAfterRender(needId);
              }}
            >
              <option value="sqft">sqft</option>
              <option value="L">L</option>
            </select>
          </span>
        </div>
        {!isLitres && (
          <div className={`${styles.field} ${styles.openings}`}>
            <label className={styles.label} htmlFor={`${rowId}-openings`}>Doors and windows</label>
            <span className={styles.unitBox}>
              <input
                id={`${rowId}-openings`}
                type="text"
                className={styles.control}
                inputMode="decimal"
                autoComplete="off"
                placeholder="e.g. 40"
                value={row.openings}
                aria-invalid={problem?.field === 'openings'}
                aria-describedby={errorId}
                onChange={(event) => onChange(changeMeasure(row, { openings: event.target.value }))}
              />
              <span className={styles.unit}>sqft</span>
            </span>
          </div>
        )}
        <button type="button" className={styles.icon} aria-label={`Remove ${paint?.name ?? row.key}`} onClick={onRemove}>×</button>
      </div>
      <p id={errorId} className={styles.error} role="status">{problem?.message || areaProblem || serverMessage}</p>
      {!isLitres && (
        <details className={styles.maths} open={isDetailOpen} onToggle={(event) => setIsDetailOpen(event.currentTarget.open)}>
          <summary>{summary}</summary>
          <div className={styles.details}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${rowId}-coats`}>Coats</label>
              <input id={`${rowId}-coats`} type="text" className={styles.control} inputMode="decimal" autoComplete="off" value={row.coats} aria-invalid={problem?.field === 'coats'} aria-describedby={errorId}
                onChange={(event) => onChange(changeMeasure(row, { coats: event.target.value }))} />
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${rowId}-spare`}>Spare</label>
              <span className={styles.unitBox}>
                <input id={`${rowId}-spare`} type="text" className={styles.control} inputMode="decimal" autoComplete="off" value={row.sparePercent} aria-invalid={problem?.field === 'sparePercent'} aria-describedby={errorId}
                  onChange={(event) => onChange(changeMeasure(row, { sparePercent: event.target.value }))} />
                <span className={styles.unit}>%</span>
              </span>
            </div>
          </div>
          {measure && suggestion && (
            <p className={styles.help}>{workingText(measure.need ?? 0, measure.openings ?? 0, measure.coats, measure.sparePercent, suggestion)}</p>
          )}
        </details>
      )}
      {paint && (
        <PaintTinChoice
          paint={paint}
          canSeeCosts={catalog.canSeeCosts}
          counts={row.counts}
          suggestion={suggestion}
          isWorking={measure !== null && !suggestion && !serverMessage}
          rowId={rowId}
          onCounts={(counts) => onChange({ ...row, counts })}
        />
      )}
    </li>
  );
}
