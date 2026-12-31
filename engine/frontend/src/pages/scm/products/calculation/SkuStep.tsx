import { useMemo, useState, type ReactElement } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '../../../../components/Button';
import type { CalculationChoices } from '../../../../vendor/scm/lib/material-calculation-queries';
import { countSkus, coveredMaterials, describePicked, findMoving, labelOfSubCategory, withSubCategory, type FormulaDraft, type SelectionEntry } from './calculationDraft';
import { BUTTON_CLASS, ErrorText, HEADING_CLASS, HELP_CLASS, ICON_BUTTON_CLASS } from './fields';
import { SkuPicker } from './SkuPicker';

const MAX_CHIPS = 8;
const ADD_SKU_ID = 'calculation-add-sku';
const ERROR_ID = `${ADD_SKU_ID}-error`;

export function SkuStep({ formula, others, choices, problem, canEdit, onChange, focusAfterRender }: {
  formula: FormulaDraft;
  others: readonly SelectionEntry[];
  choices: CalculationChoices;
  problem?: string;
  canEdit: boolean;
  onChange: (formula: FormulaDraft) => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const { materials } = choices;
  const { subCategories, materialIds } = formula;
  const materialById = useMemo(() => new Map(materials.map((material) => [material.id, material])), [materials]);
  const covered = useMemo(() => coveredMaterials(formula, others, materials).filter(({ isActive }) => isActive), [formula, others, materials]);
  const moving = findMoving(formula, others);
  const removeAndRefocus = (changed: FormulaDraft): void => {
    onChange(changed);
    focusAfterRender(ADD_SKU_ID);
  };
  const closePicker = (shouldFocus: boolean): void => {
    setIsOpen(false);
    if (shouldFocus) focusAfterRender(ADD_SKU_ID);
  };

  return (
    <section aria-label="SKUs" className="flex min-w-0 flex-col gap-3">
      <h2 className={HEADING_CLASS}>2. SKUs</h2>
      {canEdit && (
        <div className="relative">
          <Button type="button" id={ADD_SKU_ID} variant="secondary" className={BUTTON_CLASS} data-sku-picker-button aria-expanded={isOpen} aria-describedby={ERROR_ID} data-invalid={Boolean(problem)} onClick={() => setIsOpen(!isOpen)}>
            <Plus size={14} strokeWidth={1.75} /> Add SKU
          </Button>
          {isOpen && <SkuPicker formula={formula} others={others} choices={choices} onChange={onChange} onClose={closePicker} />}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {subCategories.map((code) => (
          <Chip
            key={code} name={labelOfSubCategory(code, choices)} note={countSkus(covered.filter(({ subCategory }) => subCategory === code).length)}
            onRemove={canEdit ? () => removeAndRefocus(withSubCategory(formula, code, false, materials)) : null}
          />
        ))}
        {(isExpanded ? materialIds : materialIds.slice(0, MAX_CHIPS)).map((materialId) => {
          const material = materialById.get(materialId);
          return (
            <Chip
              key={materialId} name={material?.name ?? 'Deleted SKU'} note={material && !material.isActive ? 'inactive' : ''}
              onRemove={canEdit ? () => removeAndRefocus({ ...formula, materialIds: materialIds.filter((id) => id !== materialId) }) : null}
            />
          );
        })}
        {materialIds.length > MAX_CHIPS && (
          <button type="button" className="min-h-9 px-1 text-[13px] font-semibold text-ink underline max-md:min-h-11" aria-expanded={isExpanded} onClick={() => setIsExpanded(!isExpanded)}>
            {isExpanded ? 'Show fewer' : `Show all ${materialIds.length.toLocaleString('en-US')}`}
          </button>
        )}
      </div>
      {moving.subCategories.length + moving.materialIds.length > 0 && (
        <p role="status" className={HELP_CLASS}>Save moves {describePicked(moving, choices)} here from the other formula.</p>
      )}
      <ErrorText id={ERROR_ID}>{problem}</ErrorText>
    </section>
  );
}

function Chip({ name, note, onRemove }: { name: string; note: string; onRemove: (() => void) | null }): ReactElement {
  return (
    <span className="inline-flex min-h-9 max-w-full items-center rounded-md border border-border-strong bg-surface-2 ps-3 text-[13px] font-semibold text-ink max-md:min-h-11">
      <span className="min-w-0 break-words">{name}{note && <span className="ps-2 font-normal text-ink-secondary">{note}</span>}</span>
      {onRemove ? <button type="button" className={ICON_BUTTON_CLASS} aria-label={`Remove ${name}`} onClick={onRemove}><X size={14} strokeWidth={1.75} /></button> : <span className="pe-3" />}
    </span>
  );
}
