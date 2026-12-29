import type { ReactElement } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../../../components/Button';
import { FORMULA_SIGNS, MAX_FORMULA_PARTS, SKU_COVERS_KEY, type FormulaPart, type FormulaSign } from '../../../../vendor/shared/material-formula';
import { USUAL_WASTE_TEXT, type FormulaDraft, type NumberDraft, type Problems } from './calculationDraft';
import { BUTTON_CLASS, ErrorText, INPUT_CLASS, LABEL_CLASS, SELECT_CLASS } from './fields';

const SIGN_LABELS: Readonly<Record<FormulaSign, string>> = { '+': '+', '-': '−', '*': '×', '/': '÷' };
const REMOVE_CHOICE = 'remove';

export function PartsRow({ formula, measurements, nameOf, problems, canEdit, onChange, focusAfterRender }: {
  formula: FormulaDraft;
  measurements: readonly NumberDraft[];
  nameOf: (key: string) => string;
  problems: Problems;
  canEdit: boolean;
  onChange: (formula: FormulaDraft) => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const addId = `calculation-add-part-${formula.id}`;
  const errorId = `calculation-parts-${formula.id}-error`;
  const partsProblem = problems[`parts:${formula.id}`];
  const wasteProblem = problems[`waste:${formula.id}`] ?? problems[`blankWaste:${formula.id}`];
  const choices = [...measurements.map(({ key }) => key), SKU_COVERS_KEY];
  const hasRemovedNumber = formula.parts.some(({ key }) => !choices.includes(key));
  const changeParts = (parts: FormulaPart[]): void => onChange({ ...formula, parts });
  const removePart = (position: number): void => {
    changeParts(formula.parts.filter((_part, index) => index !== position));
    focusAfterRender(addId);
  };
  const addPart = (): void => {
    changeParts([...formula.parts, { sign: '*', key: choices[0] }]);
    focusAfterRender(`calculation-part-${formula.id}-${formula.parts.length}`);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className={LABEL_CLASS}>Formula</span>
      <div role="group" aria-label="Formula" className="flex flex-wrap items-center gap-1.5 rounded-md bg-surface-2 p-2">
        {formula.parts.map((part, position) => (
          <PartPair
            key={position} selectId={`calculation-part-${formula.id}-${position}`} part={part} choices={choices} nameOf={nameOf} errorId={errorId}
            isInvalid={Boolean(partsProblem) && (hasRemovedNumber ? !choices.includes(part.key) : position === 0)}
            onChange={(changed) => changeParts(formula.parts.map((other, index) => (index === position ? changed : other)))}
            onRemove={position > 0 ? () => removePart(position) : null}
          />
        ))}
        {canEdit && <Button type="button" id={addId} variant="secondary" className={`!px-3 ${BUTTON_CLASS}`} disabled={formula.parts.length >= MAX_FORMULA_PARTS} onClick={addPart}><Plus size={14} strokeWidth={1.75} /> Add</Button>}
        <WasteField wasteText={formula.wasteText} isInvalid={Boolean(wasteProblem)} errorId={errorId} onChange={(wasteText) => onChange({ ...formula, wasteText })} />
      </div>
      <ErrorText id={errorId}>{[partsProblem, wasteProblem].filter(Boolean).join(' ')}</ErrorText>
    </div>
  );
}

function WasteField({ wasteText, isInvalid, errorId, onChange }: {
  wasteText: string | null;
  isInvalid: boolean;
  errorId: string;
  onChange: (wasteText: string | null) => void;
}): ReactElement {
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-[13px] font-semibold text-ink">
      <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 max-md:min-h-11">
        <input type="checkbox" className="h-[18px] w-[18px] shrink-0 accent-[var(--c-ink)]" checked={wasteText !== null} onChange={(event) => onChange(event.target.checked ? USUAL_WASTE_TEXT : null)} />
        Add waste (optional)
      </label>
      {wasteText !== null && (
        <span className="inline-flex items-center gap-1.5">
          <input className={`${INPUT_CLASS} !w-16 text-right`} inputMode="decimal" aria-label="Waste percent" autoComplete="off" value={wasteText} aria-invalid={isInvalid} aria-describedby={errorId} onChange={(event) => onChange(event.target.value)} />
          %
        </span>
      )}
    </span>
  );
}

function PartPair({ selectId, part, choices, nameOf, isInvalid, errorId, onChange, onRemove }: {
  selectId: string;
  part: FormulaPart;
  choices: readonly string[];
  nameOf: (key: string) => string;
  isInvalid: boolean;
  errorId: string;
  onChange: (part: FormulaPart) => void;
  onRemove: (() => void) | null;
}): ReactElement {
  const chooseSign = (choice: string): void => {
    if (choice === REMOVE_CHOICE) return onRemove?.();
    const sign = FORMULA_SIGNS.find((candidate) => candidate === choice);
    if (sign) onChange({ ...part, sign });
  };
  return (
    <span className="inline-flex max-w-full gap-1.5">
      {onRemove && (
        <select className={`${SELECT_CLASS} !px-1.5 font-bold`} aria-label="Sign" value={part.sign} onChange={(event) => chooseSign(event.target.value)}>
          {FORMULA_SIGNS.map((candidate) => <option key={candidate} value={candidate}>{SIGN_LABELS[candidate]}</option>)}
          <option value={REMOVE_CHOICE}>Remove</option>
        </select>
      )}
      <select id={selectId} className={`${SELECT_CLASS} max-w-full font-semibold`} aria-label="Number" value={part.key} aria-invalid={isInvalid} aria-describedby={errorId} onChange={(event) => onChange({ ...part, key: event.target.value })}>
        {!choices.includes(part.key) && <option value={part.key}>Removed number</option>}
        {choices.map((choice) => <option key={choice} value={choice}>{nameOf(choice)}</option>)}
      </select>
    </span>
  );
}
