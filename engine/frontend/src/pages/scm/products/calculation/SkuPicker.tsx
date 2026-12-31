import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Button } from '../../../../components/Button';
import type { CalculationChoices, MaterialChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import { countSkus, labelOfSubCategory, withSubCategory, type FormulaDraft, type SelectionEntry } from './calculationDraft';
import { BUTTON_CLASS, HELP_CLASS, INPUT_CLASS } from './fields';

const MAX_ROWS = 100;
const IN_OTHER_FORMULA = 'In other formula';

const describeCover = ({ covers, coversUnit }: MaterialChoice): string => (covers === null ? 'No cover number' : `Covers ${Math.round(covers * 100) / 100} ${coversUnit ?? ''}`.trim());

function countBySubCategory(materials: readonly MaterialChoice[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { subCategory } of materials) counts.set(subCategory, (counts.get(subCategory) ?? 0) + 1);
  return counts;
}

export function SkuPicker({ formula, others, choices, onChange, onClose }: {
  formula: FormulaDraft;
  others: readonly SelectionEntry[];
  choices: CalculationChoices;
  onChange: (formula: FormulaDraft) => void;
  onClose: (shouldFocus: boolean) => void;
}): ReactElement {
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [searchText, setSearchText] = useState('');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    searchRef.current?.focus();
    const closeOutside = ({ target }: PointerEvent): void => {
      if (target instanceof Element && !panelRef.current?.contains(target) && !target.closest('[data-sku-picker-button]')) closeRef.current(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);

  const active = useMemo(() => choices.materials.filter(({ isActive }) => isActive), [choices.materials]);
  const skuCounts = useMemo(() => countBySubCategory(active), [active]);
  const words = searchText.trim().toLowerCase().split(/\s+/);
  const isMatch = (name: string): boolean => words.every((word) => name.toLowerCase().includes(word));
  const matching = searchText.trim() ? active.filter(({ name }) => isMatch(name)) : [];
  const matchingCodes = new Set(matching.map(({ subCategory }) => subCategory));
  const groups = choices.subCategories
    .filter(({ code, label }) => skuCounts.has(code) && (isMatch(label) || matchingCodes.has(code)))
    .sort((left, right) => (skuCounts.get(right.code) ?? 0) - (skuCounts.get(left.code) ?? 0));
  const tickedCodes = new Set(formula.subCategories);
  const tickedIds = new Set(formula.materialIds);
  const otherCodes = new Set(others.flatMap(({ draft }) => draft.formula.subCategories));
  const otherIds = new Set(others.flatMap(({ draft }) => draft.formula.materialIds));
  const addableIds = matching.filter(({ id, subCategory }) => !tickedIds.has(id) && !tickedCodes.has(subCategory)).map(({ id }) => id);
  const toggleSku = (materialId: string, isTicked: boolean): void => onChange({
    ...formula, materialIds: isTicked ? [...formula.materialIds, materialId] : formula.materialIds.filter((id) => id !== materialId),
  });
  const describeSku = (material: MaterialChoice): string => {
    if (tickedCodes.has(material.subCategory)) return `In ${labelOfSubCategory(material.subCategory, choices)}`;
    return otherIds.has(material.id) || otherCodes.has(material.subCategory) ? IN_OTHER_FORMULA : describeCover(material);
  };

  return (
    <div
      ref={panelRef} role="dialog" aria-label="Pick SKUs"
      className="absolute left-0 top-full z-20 mt-1.5 flex w-full max-w-[420px] flex-col gap-2 rounded-xl border border-border-strong bg-surface p-3 shadow-lg"
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(true); } }}
    >
      <input ref={searchRef} type="search" className={INPUT_CLASS} placeholder="Search brand or SKU" aria-label="Search brand or SKU" autoComplete="off" value={searchText} onChange={(event) => setSearchText(event.target.value)} />
      <ul className="max-h-[280px] overflow-y-auto overscroll-contain">
        {groups.map(({ code, label }) => (
          <TickRow
            key={code} name={label} isStrong isTicked={tickedCodes.has(code)}
            note={`${countSkus(skuCounts.get(code) ?? 0)}${otherCodes.has(code) ? `, ${IN_OTHER_FORMULA.toLowerCase()}` : ''}`}
            onTick={(isTicked) => onChange(withSubCategory(formula, code, isTicked, choices.materials))}
          />
        ))}
        {matching.slice(0, MAX_ROWS).map((material) => (
          <TickRow
            key={material.id} name={material.name} note={describeSku(material)} isDisabled={tickedCodes.has(material.subCategory)}
            isTicked={tickedIds.has(material.id) || tickedCodes.has(material.subCategory)} onTick={(isTicked) => toggleSku(material.id, isTicked)}
          />
        ))}
        {groups.length + matching.length === 0 && <li className={`${HELP_CLASS} py-3`}>No SKU found.</li>}
      </ul>
      {!searchText.trim() && <p className={HELP_CLASS}>Search to pick a single SKU.</p>}
      {matching.length > MAX_ROWS && <p className={HELP_CLASS}>Showing {MAX_ROWS} of {countSkus(matching.length)}.</p>}
      <div className="flex justify-end gap-2">
        {addableIds.length > 0 && (
          <Button type="button" variant="secondary" className={`${BUTTON_CLASS} me-auto`} onClick={() => onChange({ ...formula, materialIds: [...formula.materialIds, ...addableIds] })}>
            Select {countSkus(addableIds.length)}
          </Button>
        )}
        <Button type="button" className={BUTTON_CLASS} onClick={() => onClose(true)}>Done</Button>
      </div>
    </div>
  );
}

function TickRow({ name, note, isTicked, isStrong = false, isDisabled = false, onTick }: {
  name: string;
  note: string;
  isTicked: boolean;
  isStrong?: boolean;
  isDisabled?: boolean;
  onTick: (isTicked: boolean) => void;
}): ReactElement {
  return (
    <li className="border-t border-border first:border-t-0">
      <label className="flex min-h-11 items-center gap-2.5 py-1 pe-1 text-[13px] text-ink">
        <input type="checkbox" className="h-[18px] w-[18px] shrink-0 accent-[var(--c-ink)]" checked={isTicked} disabled={isDisabled} onChange={(event) => onTick(event.target.checked)} />
        <span className={`min-w-0 flex-1 break-words ${isStrong ? 'font-semibold' : ''}`}>{name}</span>
        <span className={`${HELP_CLASS} max-w-[50%] shrink-0 text-right`}>{note}</span>
      </label>
    </li>
  );
}
