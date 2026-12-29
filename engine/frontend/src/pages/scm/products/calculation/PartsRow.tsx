import type { ReactElement } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../../../components/Button';
import { FORMULA_SIGNS, MAX_FORMULA_PARTS, SKU_COVERS_KEY, type FormulaPart, type FormulaSign } from '../../../../vendor/shared/material-formula';
import { USUAL_WASTE_TEXT, startWithPlus, type FormulaDraft, type NumberDraft, type Problems } from './calculationDraft';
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
  const partsProblem = problems[`parts:${formula.id}`] ?? problems[`blankParts:${formula.id}`];
  const isEmpty = formula.parts.length === 0;
  const mainKey = measurements.at(0)?.key;
  const wasteProblem = problems[`waste:${formula.id}`] ?? problems[`blankWaste:${formula.id}`];
  const choices = [...measurements.map(({ key }) => key), SKU_COVERS_KEY];
  const hasRemovedNumber = formula.parts.some(({ key }) => !choices.includes(key));
  const changeParts = (parts: FormulaPart[]): void => onChange({ ...formula, parts });
  const removePart = (position: number): void => {
    changeParts(startWithPlus(formula.parts.filter((_part, index) => index !== position)));
    focusAfterRender(addId);
  };
  const addPart = (): void => {
    changeParts([...formula.parts, isEmpty ? { sign: '+', key: mainKey ?? SKU_COVERS_KEY } : { sign: '*', key: choices[0] }]);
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
            isFirst={position === 0} onRemove={() => removePart(position)}
          />
        ))}
        {canEdit && (
          <AddPart id={addId} isFull={formula.parts.length >= MAX_FORMULA_PARTS} isBlocked={isEmpty && !mainKey} isInvalid={isEmpty && Boolean(partsProblem)} onAdd={addPart} />
        )}
        <WasteField wasteText={formula.wasteText} isInvalid={Boolean(wasteProblem)} errorId={errorId} onChange={(wasteText) => onChange({ ...formula, wasteText })} />
      </div>
      <ErrorText id={errorId}>{[partsProblem, wasteProblem].filter(Boolean).join(' ')}</ErrorText>
    </div>
  );
}

function AddPart({ id, isFull, isBlocked, isInvalid, onAdd }: {
  id: string;
  isFull: boolean;
  isBlocked: boolean;
  isInvalid: boolean;
  onAdd: () => void;
}): ReactElement {
  return (
    <>
      <Button type="button" id={id} variant="secondary" className={`!px-3 ${BUTTON_CLASS}`} disabled={isFull || isBlocked} data-invalid={isInvalid} onClick={onAdd}><Plus size={14} strokeWidth={1.75} /> Add</Button>
      {isBlocked && <span className="text-[12px] text-ink-secondary">Add a number above first.</span>}
    </>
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

function PartPair({ selectId, part, choices, nameOf, isInvalid, errorId, isFirst, onChange, onRemove }: {
  selectId: string;
  part: FormulaPart;
  choices: readonly string[];
  nameOf: (key: string) => string;
  isInvalid: boolean;
  errorId: string;
  isFirst: boolean;
  onChange: (part: FormulaPart) => void;
  onRemove: () => void;
}): ReactElement {
  const chooseSign = (choice: string): void => {
    if (choice === REMOVE_CHOICE) return onRemove();
    const sign = FORMULA_SIGNS.find((candidate) => candidate === choice);
    if (sign) onChange({ ...part, sign });
  };
  return (
    <span className="inline-flex max-w-full gap-1.5">
      {!isFirst && (
        <select className={`${SELECT_CLASS} !px-1.5 font-bold`} aria-label="Sign" value={part.sign} onChange={(event) => chooseSign(event.target.value)}>
          {FORMULA_SIGNS.map((candidate) => <option key={candidate} value={candidate}>{SIGN_LABELS[candidate]}</option>)}
          <option value={REMOVE_CHOICE}>Remove</option>
        </select>
      )}
      <select id={selectId} className={`${SELECT_CLASS} max-w-full font-semibold`} aria-label="Number" value={part.key} aria-invalid={isInvalid} aria-describedby={errorId} onChange={(event) => (event.target.value === REMOVE_CHOICE ? onRemove() : onChange({ ...part, key: event.target.value }))}>
        {!choices.includes(part.key) && <option value={part.key} disabled>Removed number</option>}
        {choices.map((choice) => <option key={choice} value={choice}>{nameOf(choice)}</option>)}
        {isFirst && <option value={REMOVE_CHOICE}>Remove</option>}
      </select>
    </span>
  );
}
