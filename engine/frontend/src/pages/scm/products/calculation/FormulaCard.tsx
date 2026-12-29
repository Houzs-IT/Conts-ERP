import type { ReactElement, ReactNode } from 'react';
import { X } from 'lucide-react';
import { SKU_COVERS_KEY, SKU_COVERS_LABEL, describeFormula, type CalculationSettings } from '../../../../vendor/shared/material-formula';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { readWaste, type FormulaDraft, type NumberDraft, type Problems } from './calculationDraft';
import { ErrorText, HELP_CLASS, ICON_BUTTON_CLASS, LABEL_CLASS, SELECT_CLASS } from './fields';
import { PartsRow } from './PartsRow';
import { describeShownMaterials } from './previewLine';
import { useTryCatalog } from './useTryCatalog';

interface FormulaCardProps {
  name: string;
  isNameShown: boolean;
  formula: FormulaDraft;
  measurements: readonly NumberDraft[];
  settings: CalculationSettings | null;
  isPainting: boolean;
  takenCodes: readonly string[];
  problems: Problems;
  canEdit: boolean;
  onChange: (formula: FormulaDraft) => void;
  onRemove: (() => void) | null;
  focusAfterRender: (elementId: string) => void;
}

export function FormulaCard({ name, isNameShown, formula, measurements, settings, isPainting, takenCodes, problems, canEdit, onChange, onRemove, focusAfterRender }: FormulaCardProps): ReactElement {
  const { catalog } = useTryCatalog(settings);
  const { amount: waste } = readWaste(formula.wasteText ?? '');
  const nameOf = (key: string): string => {
    if (key === SKU_COVERS_KEY) return SKU_COVERS_LABEL;
    const measurement = measurements.find((candidate) => candidate.key === key);
    return measurement ? measurement.label.trim() || 'No name' : 'Removed number';
  };
  const isPieces = !isPainting && !catalog?.paints.length;
  const sentence = `${describeFormula(formula.parts, nameOf)}${waste ? `, plus ${waste}% waste` : ''}. Then ${isPieces ? 'whole pieces' : 'cheapest tins'}.`;

  return (
    <div role="group" aria-label={name} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3">
      {isNameShown && <h3 className="break-words text-[13px] font-bold text-ink">{name}</h3>}
      <div className="flex items-start gap-2">
        <Materials formula={formula} takenCodes={takenCodes} problem={problems[`materials:${formula.id}`] ?? problems[`blankMaterials:${formula.id}`]} canEdit={canEdit} onChange={onChange} focusAfterRender={focusAfterRender}>
          {catalog && settings && <p className={HELP_CLASS}>{describeShownMaterials(catalog, isPainting)}</p>}
        </Materials>
        {canEdit && onRemove && <button type="button" className={ICON_BUTTON_CLASS} aria-label="Remove this formula" onClick={onRemove}><X size={16} strokeWidth={1.75} /></button>}
      </div>
      <PartsRow formula={formula} measurements={measurements} nameOf={nameOf} problems={problems} canEdit={canEdit} onChange={onChange} focusAfterRender={focusAfterRender} />
      <p className="break-words text-[13px] text-ink-secondary empty:hidden" aria-live="polite">{formula.parts.length > 0 && sentence}</p>
    </div>
  );
}

function Materials({ formula, takenCodes, problem, canEdit, onChange, focusAfterRender, children }: {
  formula: FormulaDraft;
  takenCodes: readonly string[];
  problem?: string;
  canEdit: boolean;
  onChange: (formula: FormulaDraft) => void;
  focusAfterRender: (elementId: string) => void;
  children: ReactNode;
}): ReactElement {
  const catalog = useRenovationCatalog();
  const selectId = `calculation-materials-${formula.id}`;
  const errorId = `${selectId}-error`;
  const addable = catalog.all.filter(({ group, code, active }) => group === 'RAW' && active !== false && !takenCodes.includes(code));
  const removeCode = (code: string): void => {
    onChange({ ...formula, subCategories: formula.subCategories.filter((chosen) => chosen !== code) });
    focusAfterRender(selectId);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className={LABEL_CLASS}>Raw material sub-categories</span>
      <div className="flex flex-wrap items-center gap-2">
        {formula.subCategories.map((code) => (
          <span key={code} className="inline-flex min-h-9 max-w-full items-center rounded-md border border-primary bg-primary-soft ps-3 text-[13px] font-semibold text-ink max-md:min-h-11">
            <span className="min-w-0 break-words">{catalog.label(code)}</span>
            {canEdit ? (
              <button type="button" className={ICON_BUTTON_CLASS} aria-label={`Remove ${catalog.label(code)}`} onClick={() => removeCode(code)}><X size={14} strokeWidth={1.75} /></button>
            ) : <span className="pe-3" />}
          </span>
        ))}
        {canEdit && (
          <select id={selectId} className={SELECT_CLASS} aria-label="Add a sub-category" aria-invalid={Boolean(problem)} aria-describedby={errorId} value="" onChange={(event) => { if (event.target.value) onChange({ ...formula, subCategories: [...formula.subCategories, event.target.value] }); }}>
            <option value="">+ Add sub-category</option>
            {addable.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
          </select>
        )}
      </div>
      <ErrorText id={errorId}>{problem}</ErrorText>
      {children}
    </div>
  );
}
