import type { ReactElement } from 'react';
import type { CalculationChoices } from '../../../../vendor/scm/lib/material-calculation-queries';
import { withMeasurements, type FormulaDraft, type Problems, type SelectionDraft } from './calculationDraft';
import { HEADING_CLASS, HELP_CLASS } from './fields';
import { FormulaStep } from './FormulaStep';
import { NumberRows } from './NumberRows';
import { SkuStep } from './SkuStep';
import { WorkStep } from './WorkStep';

export function SelectionEditor({ draft, choices, takenWorkIds, problems, canEdit, onChange, onManageWorks, focusAfterRender }: {
  draft: SelectionDraft;
  choices: CalculationChoices;
  takenWorkIds: readonly string[];
  problems: Problems;
  canEdit: boolean;
  onChange: (draft: SelectionDraft) => void;
  onManageWorks: () => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const hasSku = draft.formulas.some(({ materialIds }) => materialIds.length > 0);
  const isStarted = hasSku || draft.measurements.length > 0;
  const changeFormulas = (formulas: FormulaDraft[]): void => onChange({ ...draft, formulas });
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <WorkStep workSkuId={draft.workSkuId} works={choices.works} takenWorkIds={takenWorkIds} problem={[problems.work, problems.blankWork].find(Boolean)} onChange={(workSkuId) => onChange({ ...draft, workSkuId })} onManageWorks={onManageWorks} />
      {draft.workSkuId !== null || isStarted
        ? <SkuStep formulas={draft.formulas} materials={choices.materials} problems={problems} canEdit={canEdit} onChange={changeFormulas} focusAfterRender={focusAfterRender} />
        : (
          <section className="flex flex-col gap-2">
            <h2 className={HEADING_CLASS}>2. SKUs</h2>
            <p className={HELP_CLASS}>Pick the work first.</p>
          </section>
        )}
      {isStarted && (
        <>
          <NumberRows measurements={draft.measurements} problems={problems} canEdit={canEdit} onChange={(measurements) => onChange(withMeasurements(draft, measurements))} focusAfterRender={focusAfterRender} />
          <FormulaStep draft={draft} materials={choices.materials} problems={problems} canEdit={canEdit} onChange={changeFormulas} />
        </>
      )}
    </div>
  );
}
