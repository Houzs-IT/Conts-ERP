import type { ReactElement } from 'react';
import type { CalculationChoices } from '../../../../vendor/scm/lib/material-calculation-queries';
import { isStarted, listTemplates, othersOfWork, withMeasurements, withTemplate, withWork, type FormulaDraft, type Problems, type SelectionDraft, type SelectionEntry } from './calculationDraft';
import { HEADING_CLASS, HELP_CLASS } from './fields';
import { FormulaStep } from './FormulaStep';
import { NumberRows } from './NumberRows';
import { SkuStep } from './SkuStep';
import { WorkStep } from './WorkStep';

export function SelectionEditor({ opened, entries, choices, problems, canEdit, onChange, onManageWorks, focusAfterRender }: {
  opened: SelectionEntry;
  entries: readonly SelectionEntry[];
  choices: CalculationChoices;
  problems: Problems;
  canEdit: boolean;
  onChange: (draft: SelectionDraft) => void;
  onManageWorks: () => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const { draft } = opened;
  const others = othersOfWork(entries, opened);
  const hasStarted = isStarted(draft);
  const changeFormula = (formula: FormulaDraft): void => onChange({ ...draft, formula });
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <WorkStep workSkuId={draft.workSkuId} works={choices.works} problem={problems.blankWork} onChange={(workSkuId) => onChange(withWork(draft, workSkuId, entries))} onManageWorks={onManageWorks} />
      {draft.workSkuId !== null || hasStarted
        ? <SkuStep formula={draft.formula} others={others} choices={choices} problem={problems.blankMaterials} canEdit={canEdit} onChange={changeFormula} focusAfterRender={focusAfterRender} />
        : (
          <section className="flex flex-col gap-2">
            <h2 className={HEADING_CLASS}>2. SKUs</h2>
            <p className={HELP_CLASS}>Pick the work first.</p>
          </section>
        )}
      {hasStarted && (
        <>
          <NumberRows
            measurements={draft.measurements} templates={listTemplates(entries, opened, choices)} hasFormula={draft.formula.text.trim() !== ''} problems={problems} canEdit={canEdit}
            onChange={(measurements) => onChange(withMeasurements(draft, measurements))} onCopyTemplate={(template) => onChange(withTemplate(draft, template))} focusAfterRender={focusAfterRender}
          />
          <FormulaStep draft={draft} others={others} materials={choices.materials} problems={problems} canEdit={canEdit} onChange={changeFormula} />
        </>
      )}
    </div>
  );
}
