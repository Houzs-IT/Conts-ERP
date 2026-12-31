import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Button } from '../../../../components/Button';
import type { MaterialChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import type { FormulaDraft } from './calculationDraft';
import { BUTTON_CLASS, HELP_CLASS, INPUT_CLASS } from './fields';

const MAX_ROWS = 100;

const describeCover = ({ covers, coversUnit }: MaterialChoice): string => (covers === null ? 'No cover number' : `Covers ${Math.round(covers * 100) / 100} ${coversUnit ?? ''}`.trim());

export function SkuPicker({ formula, formulas, materials, onChange, onClose }: {
  formula: FormulaDraft;
  formulas: readonly FormulaDraft[];
  materials: readonly MaterialChoice[];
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

  const words = searchText.trim().toLowerCase().split(/\s+/);
  const matching = materials.filter(({ name, isActive }) => isActive && words.every((word) => name.toLowerCase().includes(word)));
  const shown = matching.slice(0, MAX_ROWS);
  const tickedIds = new Set(formula.materialIds);
  const ownerById = new Map(formulas.flatMap(({ id, materialIds }, position) => (id === formula.id ? [] : materialIds.map((materialId) => [materialId, position + 1] as const))));
  const addableIds = matching.map(({ id }) => id).filter((id) => !ownerById.has(id) && !tickedIds.has(id));
  const toggle = (materialId: string, isTicked: boolean): void => onChange({
    ...formula, materialIds: isTicked ? [...formula.materialIds, materialId] : formula.materialIds.filter((id) => id !== materialId),
  });

  return (
    <div
      ref={panelRef} role="dialog" aria-label="Pick SKUs"
      className="absolute left-0 top-full z-20 mt-1.5 flex w-full max-w-[420px] flex-col gap-2 rounded-xl border border-border-strong bg-surface p-3 shadow-lg"
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(true); } }}
    >
      <input ref={searchRef} type="search" className={INPUT_CLASS} placeholder="Search SKU" aria-label="Search SKU" autoComplete="off" value={searchText} onChange={(event) => setSearchText(event.target.value)} />
      <ul className="max-h-[240px] overflow-y-auto overscroll-contain">
        {shown.map((material) => {
          const owner = ownerById.get(material.id);
          return (
            <li key={material.id} className="border-t border-border first:border-t-0">
              <label className="flex min-h-11 items-center gap-2.5 py-1 pe-1 text-[13px] text-ink">
                <input type="checkbox" className="h-[18px] w-[18px] shrink-0 accent-[var(--c-ink)]" checked={tickedIds.has(material.id)} disabled={owner !== undefined} onChange={(event) => toggle(material.id, event.target.checked)} />
                <span className="min-w-0 flex-1 break-words">{material.name}</span>
                <span className={`${HELP_CLASS} max-w-[45%] shrink-0 text-right`}>{owner !== undefined ? `In formula ${owner}` : describeCover(material)}</span>
              </label>
            </li>
          );
        })}
        {shown.length === 0 && <li className={`${HELP_CLASS} py-3`}>No SKU found.</li>}
      </ul>
      {matching.length > MAX_ROWS && <p className={HELP_CLASS}>Showing {MAX_ROWS} of {matching.length.toLocaleString('en-US')}. Search to narrow the list.</p>}
      <div className="flex justify-between gap-2">
        <Button type="button" variant="secondary" className={BUTTON_CLASS} disabled={addableIds.length === 0} onClick={() => onChange({ ...formula, materialIds: [...formula.materialIds, ...addableIds] })}>
          Select all{matching.length > MAX_ROWS ? ` ${matching.length.toLocaleString('en-US')}` : ''}
        </Button>
        <Button type="button" className={BUTTON_CLASS} onClick={() => onClose(true)}>Done</Button>
      </div>
    </div>
  );
}
