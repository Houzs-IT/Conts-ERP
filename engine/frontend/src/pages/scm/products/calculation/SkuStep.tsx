import { useMemo, useState, type ReactElement } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '../../../../components/Button';
import type { MaterialChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import { newFormula, type FormulaDraft, type Problems } from './calculationDraft';
import { BUTTON_CLASS, ErrorText, HEADING_CLASS, HELP_CLASS, ICON_BUTTON_CLASS } from './fields';
import { SkuPicker } from './SkuPicker';

const MAX_CHIPS = 8;
const ADD_FORMULA_ID = 'calculation-add-formula';
const addSkuId = (formulaId: string): string => `calculation-add-sku-${formulaId}`;

export function SkuStep({ formulas, materials, problems, canEdit, onChange, focusAfterRender }: {
  formulas: readonly FormulaDraft[];
  materials: readonly MaterialChoice[];
  problems: Problems;
  canEdit: boolean;
  onChange: (formulas: FormulaDraft[]) => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const [openFormulaId, setOpenFormulaId] = useState<string | null>(null);
  const takenIds = new Set(formulas.flatMap(({ materialIds }) => materialIds));
  const isAllTaken = materials.filter(({ isActive }) => isActive).every(({ id }) => takenIds.has(id));
  const changeFormula = (changed: FormulaDraft): void => onChange(formulas.map((formula) => (formula.id === changed.id ? changed : formula)));
  const addFormula = (): void => {
    const formula = newFormula(formulas.at(0)?.text ?? '');
    onChange([...formulas, formula]);
    setOpenFormulaId(formula.id);
  };
  const removeFormula = (formulaId: string): void => {
    onChange(formulas.filter(({ id }) => id !== formulaId));
    setOpenFormulaId(null);
    focusAfterRender(ADD_FORMULA_ID);
  };
  const closePicker = (formulaId: string, shouldFocus: boolean): void => {
    setOpenFormulaId(null);
    if (shouldFocus) focusAfterRender(addSkuId(formulaId));
  };

  return (
    <section aria-label="SKUs" className="flex min-w-0 flex-col gap-3">
      <h2 className={HEADING_CLASS}>2. SKUs</h2>
      {formulas.map((formula, position) => (
        <SkuRow
          key={formula.id} formula={formula} formulas={formulas} materials={materials} title={formulas.length > 1 ? `Formula ${position + 1}` : null}
          problem={problems[`materials:${formula.id}`] ?? problems[`blankMaterials:${formula.id}`]} canEdit={canEdit} isOpen={openFormulaId === formula.id}
          onOpen={() => setOpenFormulaId(openFormulaId === formula.id ? null : formula.id)} onClose={(shouldFocus) => closePicker(formula.id, shouldFocus)}
          onChange={changeFormula} onRemove={() => removeFormula(formula.id)} focusAfterRender={focusAfterRender}
        />
      ))}
      {canEdit && takenIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" id={ADD_FORMULA_ID} variant="secondary" className={BUTTON_CLASS} disabled={isAllTaken} onClick={addFormula}><Plus size={14} strokeWidth={1.75} /> Add formula</Button>
          {isAllTaken && <span className={HELP_CLASS}>All SKUs are used.</span>}
        </div>
      )}
    </section>
  );
}

function SkuRow({ formula, formulas, materials, title, problem, canEdit, isOpen, onOpen, onClose, onChange, onRemove, focusAfterRender }: {
  formula: FormulaDraft;
  formulas: readonly FormulaDraft[];
  materials: readonly MaterialChoice[];
  title: string | null;
  problem?: string;
  canEdit: boolean;
  isOpen: boolean;
  onOpen: () => void;
  onClose: (shouldFocus: boolean) => void;
  onChange: (formula: FormulaDraft) => void;
  onRemove: () => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const [isExpanded, setIsExpanded] = useState(false);
  const buttonId = addSkuId(formula.id);
  const errorId = `${buttonId}-error`;
  const materialById = useMemo(() => new Map(materials.map((material) => [material.id, material])), [materials]);
  const removeSku = (materialId: string): void => {
    onChange({ ...formula, materialIds: formula.materialIds.filter((id) => id !== materialId) });
    focusAfterRender(buttonId);
  };
  return (
    <div role="group" aria-label={title ? `SKUs for ${title.toLowerCase()}` : 'SKUs'} className="relative flex min-w-0 flex-col gap-2">
      {title && <h3 className="text-[13px] font-bold text-ink">{title}</h3>}
      <div className="flex flex-wrap items-center gap-2">
        {(isExpanded ? formula.materialIds : formula.materialIds.slice(0, MAX_CHIPS)).map((materialId) => (
          <SkuChip key={materialId} material={materialById.get(materialId)} onRemove={canEdit ? () => removeSku(materialId) : null} />
        ))}
        {formula.materialIds.length > MAX_CHIPS && (
          <button type="button" className="min-h-9 px-1 text-[13px] font-semibold text-ink underline max-md:min-h-11" aria-expanded={isExpanded} onClick={() => setIsExpanded(!isExpanded)}>
            {isExpanded ? 'Show fewer' : `Show all ${formula.materialIds.length.toLocaleString('en-US')}`}
          </button>
        )}
        {canEdit && (
          <Button type="button" id={buttonId} variant="secondary" className={BUTTON_CLASS} data-sku-picker-button aria-expanded={isOpen} aria-describedby={errorId} data-invalid={Boolean(problem)} onClick={onOpen}>
            <Plus size={14} strokeWidth={1.75} /> Add SKU
          </Button>
        )}
        {canEdit && title && <Button type="button" variant="secondary" className={BUTTON_CLASS} onClick={onRemove}>Remove {title.toLowerCase()}</Button>}
      </div>
      <ErrorText id={errorId}>{problem}</ErrorText>
      {isOpen && <SkuPicker formula={formula} formulas={formulas} materials={materials} onChange={onChange} onClose={onClose} />}
    </div>
  );
}

function SkuChip({ material, onRemove }: { material: MaterialChoice | undefined; onRemove: (() => void) | null }): ReactElement {
  const name = material?.name ?? 'Deleted SKU';
  return (
    <span className="inline-flex min-h-9 max-w-full items-center rounded-md border border-border-strong bg-surface-2 ps-3 text-[13px] font-semibold text-ink max-md:min-h-11">
      <span className="min-w-0 break-words">{name}{material && !material.isActive && <span className="font-normal text-ink-secondary"> (inactive)</span>}</span>
      {onRemove ? <button type="button" className={ICON_BUTTON_CLASS} aria-label={`Remove ${name}`} onClick={onRemove}><X size={14} strokeWidth={1.75} /></button> : <span className="pe-3" />}
    </span>
  );
}
