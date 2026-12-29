import type { ReactElement } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../../../components/Button';
import { PAINTING_SUB_CATEGORY } from '../../../../vendor/shared/material-formula';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { NAME_MAX_LENGTH, blankFormula, settingsToTry, type FormulaDraft, type Problems, type SelectionDraft } from './calculationDraft';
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
      <NumberRows measurements={draft.measurements} problems={problems} canEdit={canEdit} onChange={(measurements) => onChange({ ...draft, measurements })} focusAfterRender={focusAfterRender} />
      <Formulas draft={draft} problems={problems} canEdit={canEdit} onChange={onChange} focusAfterRender={focusAfterRender} />
    </div>
  );
}

function Formulas({ draft, problems, canEdit, onChange, focusAfterRender }: EditorProps): ReactElement {
  const isPainting = draft.subCategories.includes(PAINTING_SUB_CATEGORY);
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
    const formula = blankFormula(draft.measurements[0]?.key ?? '');
    onChange({ ...draft, formulas: [...draft.formulas, formula] });
    focusAfterRender(`calculation-materials-${formula.id}`);
  };

  return (
    <section aria-label="Which raw materials, and the formula" className="flex flex-col gap-2">
      <h2 className={HEADING_CLASS}>Which raw materials, and the formula</h2>
      {draft.formulas.map((formula, position) => (
        <FormulaCard
          key={formula.id} spokenName={`Formula ${position + 1}`} formula={formula} measurements={draft.measurements} settings={settingsToTry(draft, formula)} isPainting={isPainting}
          problems={problems} canEdit={canEdit} onChange={changeFormula} focusAfterRender={focusAfterRender}
          onRemove={draft.formulas.length > 1 ? () => removeFormula(position) : null}
        />
      ))}
      <ErrorText id={`${ADD_FORMULA_ID}-error`}>{problems.formulas}</ErrorText>
      {canEdit && (!isPainting || draft.formulas.length === 0) && (
        <div>
          <Button type="button" id={ADD_FORMULA_ID} variant="secondary" className={BUTTON_CLASS} data-invalid={Boolean(problems.formulas)} aria-describedby={`${ADD_FORMULA_ID}-error`} onClick={addFormula}>
            <Plus size={14} strokeWidth={1.75} /> {draft.formulas.length ? 'Add another formula' : 'Add a formula'}
          </Button>
        </div>
      )}
      <p className={HELP_CLASS}>SKU covers is the One piece covers number on each SKU, so one formula works for every size. Worked out from left to right.</p>
    </section>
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
      {otherCodes.length > 0 && <p className={HELP_CLASS}>Also shows for {otherCodes.map((code) => catalog.label(code)).join(', ')}. Picking again keeps only your pick.</p>}
    </div>
  );
}
