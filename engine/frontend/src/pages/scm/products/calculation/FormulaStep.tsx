import { useState, type ReactElement } from 'react';
import { SKU_COVERS_LABEL, usesSkuCovers } from '../../../../vendor/shared/material-formula';
import type { MaterialChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import { USUAL_WASTE_TEXT, namedNumbers, type FormulaDraft, type NumberDraft, type Problems, type SelectionDraft, type SelectionEntry } from './calculationDraft';
import { ErrorText, HEADING_CLASS, HELP_CLASS, INPUT_CLASS } from './fields';
import { FormulaField } from './FormulaField';
import { TryBox } from './TryBox';

export function FormulaStep({ draft, others, materials, problems, canEdit, onChange }: {
  draft: SelectionDraft;
  others: readonly SelectionEntry[];
  materials: readonly MaterialChoice[];
  problems: Problems;
  canEdit: boolean;
  onChange: (formula: FormulaDraft) => void;
}): ReactElement {
  const { formula, measurements } = draft;
  const [triedTexts, setTriedTexts] = useState<Readonly<Record<string, string>>>({});
  return (
    <section aria-label="Formula" className="flex min-w-0 flex-col gap-3">
      <h2 className={HEADING_CLASS}>4. Formula</h2>
      <div className="flex min-w-0 flex-col gap-2">
        <FormulaEditor formula={formula} measurements={measurements} problems={problems} canEdit={canEdit} onChange={onChange} />
        {measurements.length > 0 && (
          <TryBox draft={draft} others={others} materials={materials} triedTexts={triedTexts} onTry={(key, typed) => setTriedTexts({ ...triedTexts, [key]: typed })} />
        )}
      </div>
      <p className={HELP_CLASS}>SKU covers: One piece covers, set in SKU master.</p>
    </section>
  );
}

function findHint(formula: FormulaDraft, measurements: readonly NumberDraft[]): string {
  if (measurements.length === 0) return 'Add an input first.';
  if (!formula.text.trim()) return 'Tap a name to start.';
  if (!usesSkuCovers(formula.text)) return `${SKU_COVERS_LABEL} is not used yet. Add / {${SKU_COVERS_LABEL}} at the end.`;
  return 'Brackets go first, then * and /, then + and -';
}

function FormulaEditor({ formula, measurements, problems, canEdit, onChange }: {
  formula: FormulaDraft;
  measurements: readonly NumberDraft[];
  problems: Problems;
  canEdit: boolean;
  onChange: (formula: FormulaDraft) => void;
}): ReactElement {
  const problem = problems.text ?? problems.blankText;
  return (
    <>
      <FormulaField text={formula.text} names={namedNumbers(measurements)} canEdit={canEdit && measurements.length > 0} hint={findHint(formula, measurements)} problem={problem} onChange={(text) => onChange({ ...formula, text })} />
      <WasteField formula={formula} problem={problems.waste ?? problems.blankWaste} onChange={onChange} />
    </>
  );
}

function WasteField({ formula, problem, onChange }: { formula: FormulaDraft; problem?: string; onChange: (formula: FormulaDraft) => void }): ReactElement {
  const errorId = `calculation-waste-${formula.id}-error`;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 max-md:min-h-11">
        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-[13px] text-ink max-md:min-h-11">
          <input type="checkbox" className="h-[18px] w-[18px] shrink-0 accent-[var(--c-ink)]" checked={formula.wasteText !== null} onChange={(event) => onChange({ ...formula, wasteText: event.target.checked ? USUAL_WASTE_TEXT : null })} />
          Add waste (optional)
        </label>
        {formula.wasteText !== null && (
          <span className="flex items-center gap-1.5 text-[13px] text-ink">
            <span className="w-16"><input className={`${INPUT_CLASS} text-right`} inputMode="decimal" autoComplete="off" aria-label="Waste percent" aria-invalid={Boolean(problem)} aria-describedby={errorId} value={formula.wasteText} onChange={(event) => onChange({ ...formula, wasteText: event.target.value })} /></span>%
          </span>
        )}
      </div>
      <ErrorText id={errorId}>{problem}</ErrorText>
    </div>
  );
}
