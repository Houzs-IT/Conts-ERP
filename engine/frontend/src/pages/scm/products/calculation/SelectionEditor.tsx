import type { ReactElement } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../../../components/Button';
import { PAINTING_SUB_CATEGORY } from '../../../../vendor/shared/material-formula';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { NAME_MAX_LENGTH, nextFormula, settingsToTry, withMeasurements, type FormulaDraft, type Problems, type SelectionDraft } from './calculationDraft';
import { BUTTON_CLASS, ErrorText, Field, HEADING_CLASS, HELP_CLASS, INPUT_CLASS, SELECT_CLASS } from './fields';
import { FormulaCard } from './FormulaCard';
import { NumberRows } from './NumberRows';

const ADD_FORMULA_ID = 'calculation-add-formula';

interface EditorProps {
  draft: SelectionDraft;
  problems: Problems;
  canEdit: boolean;
  onChange: (draft: SelectionDraft) => void;
  focusAfterRender: (elementId: string) => void;
}

export function SelectionEditor({ draft, problems, canEdit, onChange, focusAfterRender }: EditorProps): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="grid gap-3 md:grid-cols-2">
        <Field id="calculation-selection-name" label="Selection" problem={problems.name}>
          {(control) => <input className={INPUT_CLASS} value={draft.name} maxLength={NAME_MAX_LENGTH} placeholder="e.g. Painting" autoComplete="off" {...control} onChange={(event) => onChange({ ...draft, name: event.target.value })} />}
        </Field>
        <ShowsField subCategories={draft.subCategories} problem={problems.shows} onChange={(subCategories) => onChange({ ...draft, subCategories })} />
      </div>
      <NumberRows measurements={draft.measurements} problems={problems} canEdit={canEdit} onChange={(measurements) => onChange(withMeasurements(draft, measurements))} focusAfterRender={focusAfterRender} />
      <Formulas draft={draft} problems={problems} canEdit={canEdit} onChange={onChange} focusAfterRender={focusAfterRender} />
    </div>
  );
}

function Formulas({ draft, problems, canEdit, onChange, focusAfterRender }: EditorProps): ReactElement {
  const isPainting = draft.subCategories.includes(PAINTING_SUB_CATEGORY);
  const catalog = useRenovationCatalog();
  const takenCodes = draft.formulas.flatMap(({ subCategories }) => subCategories);
  const rawCodes = catalog.all.filter(({ group, active }) => group === 'RAW' && active !== false).map(({ code }) => code);
  const isAllTaken = draft.formulas.length > 0 && rawCodes.length > 0 && rawCodes.every((code) => takenCodes.includes(code));
  const changeFormula = (changed: FormulaDraft): void => (
    onChange({ ...draft, formulas: draft.formulas.map((formula) => (formula.id === changed.id ? changed : formula)) })
  );
  const removeFormula = (position: number): void => {
    const formulas = draft.formulas.filter((_formula, index) => index !== position);
    onChange({ ...draft, formulas });
    const neighbour = formulas.at(Math.max(position - 1, 0));
    focusAfterRender(neighbour ? `calculation-materials-${neighbour.id}` : ADD_FORMULA_ID);
  };
  const addFormula = (): void => {
    const formula = nextFormula(draft);
    onChange({ ...draft, formulas: [...draft.formulas, formula] });
    focusAfterRender(`calculation-materials-${formula.id}`);
  };

  return (
    <section aria-label="Which raw materials, and the formula" className="flex flex-col gap-2">
      <h2 className={HEADING_CLASS}>Which raw materials, and the formula</h2>
      <p className={HELP_CLASS}>Same calculation, same formula.</p>
      {draft.formulas.map((formula, position) => (
        <FormulaCard
          key={formula.id} name={formula.subCategories.map((code) => catalog.label(code)).join(', ') || `Formula ${position + 1}`} isNameShown={draft.formulas.length > 1}
          formula={formula} measurements={draft.measurements} settings={settingsToTry(draft, [formula])} isPainting={isPainting} takenCodes={takenCodes}
          problems={problems} canEdit={canEdit} onChange={changeFormula} focusAfterRender={focusAfterRender}
          onRemove={draft.formulas.length > 1 ? () => removeFormula(position) : null}
        />
      ))}
      <AddFormula hasFormulas={draft.formulas.length > 0} isAllTaken={isAllTaken} problem={problems.formulas} canEdit={canEdit} onAdd={addFormula} />
      <p className={HELP_CLASS}>SKU covers: One piece covers, set in SKU master.</p>
    </section>
  );
}

function AddFormula({ hasFormulas, isAllTaken, problem, canEdit, onAdd }: {
  hasFormulas: boolean;
  isAllTaken: boolean;
  problem?: string;
  canEdit: boolean;
  onAdd: () => void;
}): ReactElement {
  const errorId = `${ADD_FORMULA_ID}-error`;
  return (
    <>
      <ErrorText id={errorId}>{problem}</ErrorText>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" id={ADD_FORMULA_ID} variant="secondary" className={BUTTON_CLASS} disabled={isAllTaken} data-invalid={Boolean(problem)} aria-describedby={errorId} onClick={onAdd}>
            <Plus size={14} strokeWidth={1.75} /> {hasFormulas ? 'Add another formula' : 'Add a formula'}
          </Button>
          {isAllTaken && <span className={HELP_CLASS}>All sub-categories are used.</span>}
        </div>
      )}
    </>
  );
}

function ShowsField({ subCategories, problem, onChange }: { subCategories: readonly string[]; problem?: string; onChange: (subCategories: string[]) => void }): ReactElement {
  const catalog = useRenovationCatalog();
  const [shownCode = '', ...otherCodes] = subCategories;
  const works = catalog.all.filter(({ group, code, active }) => group === 'WORKS' && (active !== false || code === shownCode));
  const groupName = catalog.allGroups.find(({ code }) => code === 'WORKS')?.label ?? 'Works';
  return (
    <div className="min-w-0">
      <Field label="Shows when staff pick" problem={problem}>
        {(control) => (
          <select className={`${SELECT_CLASS} w-full`} value={shownCode} {...control} onChange={(event) => onChange([event.target.value])}>
            {!shownCode && <option value="">Pick one</option>}
            {shownCode && !works.some(({ code }) => code === shownCode) && <option value={shownCode}>{catalog.label(shownCode)}</option>}
            {works.map(({ code, label }) => <option key={code} value={code}>{`${groupName} - ${label}`}</option>)}
          </select>
        )}
      </Field>
      {otherCodes.length > 0 && <p className={HELP_CLASS}>Also shows for {otherCodes.map((code) => catalog.label(code)).join(', ')}. Picking replaces all.</p>}
    </div>
  );
}
