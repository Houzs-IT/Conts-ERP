import { useState, type ReactElement } from 'react';
import { userErrorText } from '../../../lib/error-sentences';
import { useDebouncedValue } from '../../../vendor/scm/lib/hooks';
import { usedMeasurements, type FormulaSettings, type Measurement } from '../../../vendor/shared/material-formula';
import { changeMeasure, changeNumber, changePaint, changeUnit, coverageProblem, hasMeasure, lookUpPaint, mainNameOf, measureOf, ownUnitOf, type MeasureField } from './paintLineDraft';
import { usePaintSuggestion } from './paintLineQueries';
import type { PaintCatalog, PaintMeasure, PaintRowDraft, PaintSuggestion } from './paintLineTypes';
import { PaintNumberField } from './PaintNumberField';
import { PaintSelect } from './PaintSelect';
import { PaintTinChoice } from './PaintTinChoice';
import { litreText } from './paintText';
import { workingText } from './paintWorking';
import styles from './PaintLineBlock.module.css';

const SUGGESTION_DELAY_MS = 300;

interface RowFieldsProps {
  settings: FormulaSettings;
  paintName: string;
  row: PaintRowDraft;
  rowId: string;
  errorField: MeasureField | null;
  onChange: (row: PaintRowDraft) => void;
}

const shownNumber = (row: PaintRowDraft, { key, startsAt }: Measurement): string => row.numbers[key] ?? String(startsAt ?? '');

function NumberInput({ measurement, settings, paintName, row, rowId, errorField, onChange, className }: RowFieldsProps & { measurement: Measurement; className?: string }): ReactElement {
  return (
    <PaintNumberField
      id={`${rowId}-number-${measurement.key}`}
      paintName={paintName}
      label={measurement.label}
      unit={measurement.unit}
      value={shownNumber(row, measurement)}
      placeholder={measurement.startsAt === null ? undefined : String(measurement.startsAt)}
      isInvalid={errorField === `numbers.${measurement.key}`}
      errorId={`${rowId}-error`}
      className={className}
      onType={(typed) => onChange(changeNumber(row, measurement.key, typed, settings))}
    />
  );
}

function MainAmountField({ settings, paintName, row, rowId, errorField, onChange, focusAfterRender }: RowFieldsProps & {
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const main = settings.measurements.at(0);
  const isLitres = row.unit === 'L';
  const needId = `${rowId}-need`;
  const unitId = `${needId}-unit`;
  const boxName = isLitres ? 'Paint needed' : main?.label;
  return (
    <div className={`${styles.field} ${styles.main}`}>
      <label className={styles.label} htmlFor={needId}>{boxName}</label>
      <span className={styles.need}>
        <input
          id={needId}
          type="text"
          className={styles.control}
          inputMode="decimal"
          autoComplete="off"
          placeholder={isLitres ? 'e.g. 20' : 'e.g. 540'}
          value={isLitres ? row.litres : row.numbers[main?.key ?? ''] ?? ''}
          aria-label={`${paintName}: ${boxName}`}
          aria-invalid={errorField === (isLitres ? 'litres' : `numbers.${main?.key}`)}
          aria-describedby={`${unitId} ${rowId}-error`}
          onChange={(event) => onChange(isLitres
            ? changeMeasure(row, { litres: event.target.value }, settings)
            : changeNumber(row, main?.key ?? '', event.target.value, settings))}
        />
        <select
          id={unitId}
          className={styles.control}
          aria-label={`${paintName}: unit`}
          value={row.unit}
          onChange={(event) => {
            onChange(changeUnit(row, event.target.value === 'L' ? 'L' : 'sqft', settings));
            focusAfterRender(needId);
          }}
        >
          <option value="sqft">{ownUnitOf(main) || main?.label || 'sqft'}</option>
          <option value="L">L</option>
        </select>
      </span>
    </div>
  );
}

function summaryText(details: Measurement[], measure: PaintMeasure | null, suggestion: PaintSuggestion | undefined): string {
  if (!measure || !suggestion) return details.length ? `${details.map(({ label }) => label).join(', ')} and waste` : 'Waste (optional)';
  const amounts = details.map(({ key, label, startsAt }) => `${label} ${litreText(measure.numbers[key] ?? startsAt ?? 0)}`);
  if (measure.sparePercent > 0) amounts.push(`${litreText(measure.sparePercent)}% waste`);
  return `${amounts.join(', ') || 'Details'}: ${litreText(suggestion.litres)} L`;
}

function RowDetails({ measure, suggestion, ...fields }: RowFieldsProps & {
  measure: PaintMeasure | null;
  suggestion: PaintSuggestion | undefined;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const { settings, paintName, row, rowId, errorField, onChange } = fields;
  const details = usedMeasurements(settings).slice(1).filter(({ startsAt }) => startsAt !== null);
  return (
    <details className={styles.maths} open={isOpen} onToggle={(event) => setIsOpen(event.currentTarget.open)}>
      <summary>{summaryText(details, measure, suggestion)}</summary>
      <div className={styles.details}>
        {details.map((measurement) => <NumberInput key={measurement.key} measurement={measurement} {...fields} />)}
        <PaintNumberField
          id={`${rowId}-spare`}
          paintName={paintName}
          label="Waste (optional)"
          unit="%"
          value={row.sparePercent}
          isInvalid={errorField === 'sparePercent'}
          errorId={`${rowId}-error`}
          onType={(typed) => onChange(changeMeasure(row, { sparePercent: typed }, settings))}
        />
      </div>
      {measure && suggestion && <p className={styles.help}>{workingText(settings, measure, suggestion)}</p>}
    </details>
  );
}

function useRowSuggestion(row: PaintRowDraft, catalog: PaintCatalog) {
  const { paint, settings } = lookUpPaint(catalog, row.key);
  const checked = measureOf(row, settings);
  const areaProblem = checked.ok && paint ? coverageProblem(checked.measure, paint, settings) : '';
  const measure = checked.ok && hasMeasure(checked.measure, settings) && !areaProblem ? checked.measure : null;
  const signature = measure ? JSON.stringify([row.key, measure]) : '';
  const isSettled = useDebouncedValue(signature, SUGGESTION_DELAY_MS) === signature;
  const query = usePaintSuggestion(row.key, isSettled ? measure : null, catalog);
  const suggestion = measure && isSettled && !query.isPlaceholderData ? query.data : undefined;
  const serverMessage = measure && isSettled && query.error ? userErrorText(query.error, 'The tins could not be worked out. Try again.') : '';
  return {
    paint,
    settings,
    measure,
    suggestion,
    errorField: checked.ok ? null : checked.field,
    message: (checked.ok ? '' : checked.message) || areaProblem || serverMessage,
    isWorking: measure !== null && !suggestion && !serverMessage,
  };
}

export function PaintCalculatedRow({ row, catalog, rowId, onChange, onRemove, focusAfterRender }: {
  row: PaintRowDraft;
  catalog: PaintCatalog;
  rowId: string;
  onChange: (row: PaintRowDraft) => void;
  onRemove: () => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const { paint, settings, measure, suggestion, errorField, message, isWorking } = useRowSuggestion(row, catalog);
  const isLitres = row.unit === 'L';
  const paintName = paint?.name ?? row.key;
  const fields = { settings, paintName, row, rowId, errorField, onChange };
  const besideMain = isLitres ? [] : usedMeasurements(settings).slice(1).filter(({ startsAt }) => startsAt === null);

  return (
    <li className={styles.paint}>
      <div className={styles.ask}>
        <div className={styles.fields}>
          <PaintSelect id={`${rowId}-paint`} value={row.key} paints={catalog.paints} onChange={(key) => onChange(changePaint(row, key, catalog))} />
          <MainAmountField focusAfterRender={focusAfterRender} {...fields} />
          {besideMain.map((measurement) => <NumberInput key={measurement.key} measurement={measurement} className={styles.extra} {...fields} />)}
        </div>
        <button type="button" className={styles.icon} aria-label={`Remove ${paintName}`} onClick={onRemove}>×</button>
      </div>
      <p id={`${rowId}-error`} className={styles.error} role="status">{message}</p>
      {!isLitres && <RowDetails measure={measure} suggestion={suggestion} {...fields} />}
      {paint && (
        <PaintTinChoice
          paint={paint}
          mainName={mainNameOf(settings)}
          canSeeCosts={catalog.canSeeCosts}
          counts={row.counts}
          suggestion={suggestion}
          isWorking={isWorking}
          rowId={rowId}
          onCounts={(counts) => onChange({ ...row, counts })}
        />
      )}
    </li>
  );
}
