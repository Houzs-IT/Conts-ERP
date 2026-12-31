import type { ReactElement } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '../../../../components/Button';
import { NAME_MAX_LENGTH, UNIT_MAX_LENGTH, hasCoverageInput, newNumber, type FormulaTemplate, type NumberDraft, type Problems } from './calculationDraft';
import { CopyTemplate } from './CopyTemplate';
import { BUTTON_CLASS, ErrorText, HEADING_CLASS, HELP_CLASS, ICON_BUTTON_CLASS, INPUT_CLASS, LABEL_CLASS } from './fields';

const ROW_CLASS = 'grid grid-cols-[minmax(0,1fr)_60px_56px_44px] max-sm:[&_input]:!px-2 items-center gap-1.5 md:grid-cols-[minmax(0,1fr)_90px_90px_36px] md:gap-2';
const ADD_BUTTON_ID = 'calculation-add-number';

export function NumberRows({ measurements, templates, hasFormula, problems, canEdit, onChange, onCopyTemplate, focusAfterRender }: {
  measurements: readonly NumberDraft[];
  templates: readonly FormulaTemplate[];
  hasFormula: boolean;
  problems: Problems;
  canEdit: boolean;
  onChange: (measurements: NumberDraft[]) => void;
  onCopyTemplate: (template: FormulaTemplate) => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const addNumber = (): void => {
    const added = newNumber();
    onChange([...measurements, added]);
    focusAfterRender(`calculation-number-${added.key}`);
  };
  const removeNumber = (key: string): void => {
    onChange(measurements.filter((measurement) => measurement.key !== key));
    focusAfterRender(ADD_BUTTON_ID);
  };

  return (
    <section aria-label="Inputs" className="flex flex-col gap-2">
      <h2 className={HEADING_CLASS}>3. Inputs</h2>
      {canEdit && !hasCoverageInput(measurements) && <p className={HELP_CLASS}>Paint: add Coverage, usually 90 to 110 sqft/L.</p>}
      {measurements.length > 0 && <div className={`${ROW_CLASS} ${LABEL_CLASS}`} aria-hidden="true"><span>Name</span><span>Unit</span><span>Default</span><span /></div>}
      {measurements.map((measurement, position) => (
        <NumberRow
          key={measurement.key} measurement={measurement} problems={problems}
          position={position}
          onChange={(changes) => onChange(measurements.map((other) => (other.key === measurement.key ? { ...other, ...changes } : other)))}
          onRemove={canEdit ? () => removeNumber(measurement.key) : null}
        />
      ))}
      <ErrorText>{problems.blankNumbers}</ErrorText>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" id={ADD_BUTTON_ID} variant="secondary" className={BUTTON_CLASS} data-invalid={Boolean(problems.blankNumbers)} onClick={addNumber}><Plus size={14} strokeWidth={1.75} /> Add input</Button>
          <CopyTemplate templates={templates} willReplace={hasFormula || measurements.length > 0} onCopy={onCopyTemplate} />
        </div>
      )}
    </section>
  );
}

function NumberRow({ measurement: { key, label, unit, startsText }, position, problems, onChange, onRemove }: {
  measurement: NumberDraft;
  position: number;
  problems: Problems;
  onChange: (changes: Partial<NumberDraft>) => void;
  onRemove: (() => void) | null;
}): ReactElement {
  const nameProblem = problems[`label:${key}`] ?? problems[`blankLabel:${key}`];
  const startsProblem = problems[`starts:${key}`];
  const errorId = `calculation-number-${key}-error`;
  const rowName = `input ${position + 1}`;
  const spokenName = label.trim() || rowName;
  return (
    <div className="flex flex-col gap-1">
      <div className={ROW_CLASS}>
        <input id={`calculation-number-${key}`} className={INPUT_CLASS} aria-label={`Name of ${rowName}`} value={label} maxLength={NAME_MAX_LENGTH} placeholder="e.g. Wall" autoComplete="off" aria-invalid={Boolean(nameProblem)} aria-describedby={errorId} onChange={(event) => onChange({ label: event.target.value })} />
        <input className={INPUT_CLASS} aria-label={`Unit of ${spokenName}`} value={unit} maxLength={UNIT_MAX_LENGTH} placeholder="sqft" autoComplete="off" onChange={(event) => onChange({ unit: event.target.value })} />
        <input className={INPUT_CLASS} aria-label={`${spokenName} default`} inputMode="decimal" value={startsText} autoComplete="off" aria-invalid={Boolean(startsProblem)} aria-describedby={errorId} onChange={(event) => onChange({ startsText: event.target.value })} />
        {onRemove && <button type="button" className={ICON_BUTTON_CLASS} aria-label={`Remove ${spokenName}`} onClick={onRemove}><X size={16} strokeWidth={1.75} /></button>}
      </div>
      <ErrorText id={errorId}>{[nameProblem, startsProblem].filter(Boolean).join(' ')}</ErrorText>
    </div>
  );
}
