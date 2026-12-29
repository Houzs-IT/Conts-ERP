import type { ReactElement, ReactNode } from 'react';
import { X } from 'lucide-react';
import { SKU_COVERS_KEY, SKU_COVERS_LABEL, describeFormula, type FormulaSettings } from '../../../../vendor/shared/material-formula';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { readWaste, type FormulaDraft, type NumberDraft, type Problems } from './calculationDraft';
import { ErrorText, HELP_CLASS, ICON_BUTTON_CLASS, LABEL_CLASS, SELECT_CLASS } from './fields';
import { PartsRow } from './PartsRow';
import { useTryCatalog } from './useTryCatalog';

interface FormulaCardProps {
  formula: FormulaDraft;
  measurements: readonly NumberDraft[];
  settings: FormulaSettings | null;
  isPainting: boolean;
  problems: Problems;
  canEdit: boolean;
  onChange: (formula: FormulaDraft) => void;
  onRemove: (() => void) | null;
  focusAfterRender: (elementId: string) => void;
}

export function FormulaCard({ formula, measurements, settings, isPainting, problems, canEdit, onChange, onRemove, focusAfterRender }: FormulaCardProps): ReactElement {
  const { catalog } = useTryCatalog(settings);
  const waste = readWaste(formula.wasteText);
  const nameOf = (key: string): string => {
    if (key === SKU_COVERS_KEY) return SKU_COVERS_LABEL;
    const measurement = measurements.find((candidate) => candidate.key === key);
    return measurement ? measurement.label.trim() || 'No name' : 'Removed number';
  };
  const isPieces = catalog && catalog.paints.length + catalog.pieces.length > 0 ? catalog.paints.length === 0 : !isPainting;
  const sentence = `${describeFormula(formula.parts, nameOf)}${waste ? `, plus ${waste}% waste` : ''}. Then ${isPieces ? 'rounded up to whole pieces' : 'the cheapest tins'}.`;

  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3">
      <div className="flex items-start gap-2">
        <Materials formula={formula} problem={problems[`materials:${formula.id}`]} canEdit={canEdit} onChange={onChange} focusAfterRender={focusAfterRender}>
          {catalog && formula.subCategories.length > 0 && <p className={HELP_CLASS}>Staff only see these {catalog.paints.length + catalog.pieces.length} of {catalog.rawMaterialCount} raw materials on the order line.</p>}
        </Materials>
        {canEdit && onRemove && <button type="button" className={ICON_BUTTON_CLASS} aria-label="Remove this formula" onClick={onRemove}><X size={16} strokeWidth={1.75} /></button>}
      </div>
      <PartsRow formula={formula} measurements={measurements} nameOf={nameOf} problems={problems} canEdit={canEdit} onChange={onChange} focusAfterRender={focusAfterRender} />
      <p className="break-words text-[13px] text-ink-secondary" aria-live="polite">{sentence}</p>
    </div>
  );
}

function Materials({ formula, problem, canEdit, onChange, focusAfterRender, children }: {
  formula: FormulaDraft;
  problem?: string;
  canEdit: boolean;
  onChange: (formula: FormulaDraft) => void;
  focusAfterRender: (elementId: string) => void;
  children: ReactNode;
}): ReactElement {
  const catalog = useRenovationCatalog();
  const selectId = `calculation-materials-${formula.id}`;
  const errorId = `${selectId}-error`;
  const addable = catalog.all.filter(({ group, code, active }) => group === 'RAW' && active !== false && !formula.subCategories.includes(code));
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
