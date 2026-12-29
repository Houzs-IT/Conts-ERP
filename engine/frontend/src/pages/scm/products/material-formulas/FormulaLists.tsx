import { Pencil, Plus } from 'lucide-react';
import { Button } from '../../../../components/Button';
import type { MaterialFormula } from '../../../../vendor/shared/material-formula';
import type { SavedMaterialCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import { useMfgProductsByCodes } from '../../../../vendor/scm/lib/mfg-products-queries';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { countOf, describeFormula, listMeasurementNames, showStoredFormula, withUnit } from './formulaText';
import { HELP_CLASS, INPUT_CLASS } from './fields';

const SHOWN_SKU_CODES = 3;
const LINE_CLASS = 'break-words text-[13px] text-ink';
const LIST_CLASS = 'divide-y divide-border rounded-md border border-border bg-surface';

function describeSkus(skuCodes: readonly string[]): string {
  const hiddenCount = skuCodes.length - SHOWN_SKU_CODES;
  return `${countOf(skuCodes.length, 'SKU')}: ${skuCodes.slice(0, SHOWN_SKU_CODES).join(', ')}${hiddenCount > 0 ? ` and ${hiddenCount} more` : ''}`;
}

function ListRow({ rowId, name, lines, help, onEdit }: { rowId: string; name: string; lines: readonly string[]; help: string; onEdit: (() => void) | null }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <h4 className="break-words text-[14px] font-bold text-ink">{name}</h4>
        {lines.map((line) => <p key={line} className={LINE_CLASS}>{line}</p>)}
        <p className={`break-words ${HELP_CLASS}`}>{help}</p>
      </div>
      {onEdit && <Button variant="secondary" className="shrink-0 max-md:min-h-11" data-row-id={rowId} aria-label={`Edit ${name}`} onClick={onEdit}><Pencil size={14} strokeWidth={1.75} /> Edit</Button>}
    </li>
  );
}

export function FormulaList({ works, searchText, onSearch, onOpen }: {
  works: readonly SavedMaterialCalculation[]; searchText: string; onSearch: (searchText: string) => void; onOpen: ((work: SavedMaterialCalculation, formula: MaterialFormula | null) => void) | null;
}) {
  const wantedText = searchText.trim().toLowerCase();
  const allSkuCodes = works.flatMap(({ formulas }) => formulas.flatMap(({ skuCodes }) => skuCodes));
  const { byCode: skusByCode } = useMfgProductsByCodes(allSkuCodes, { anyStatus: true });
  const matchesSearch = (work: SavedMaterialCalculation, formula: MaterialFormula): boolean => (
    [work.name, formula.name, describeFormula(formula, work), ...formula.skuCodes, ...formula.skuCodes.map((code) => skusByCode.get(code)?.name ?? '')]
      .join(' ').toLowerCase().includes(wantedText)
  );
  const shownWorks = works.map((work) => ({ work, formulas: work.formulas.filter((formula) => matchesSearch(work, formula)) }))
    .filter(({ formulas }) => !wantedText || formulas.length > 0);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" className={`${INPUT_CLASS} !w-auto min-w-0 flex-1 basis-40`} value={searchText} aria-label="Search formulas by name, work or SKU" placeholder="Name, work or SKU" onChange={(event) => onSearch(event.target.value)} />
        {onOpen && <Button className="shrink-0 whitespace-nowrap max-md:min-h-11" onClick={() => onOpen(works[0], null)}><Plus size={14} strokeWidth={1.75} /> Add formula</Button>}
      </div>
      {shownWorks.length === 0 && <p className={HELP_CLASS}>No formula matches that search.</p>}
      {shownWorks.map(({ work, formulas }) => (
        <section key={work.id} aria-label={work.name} className="flex flex-col gap-1">
          <h3 className="text-[13px] font-semibold text-ink-secondary">{work.name}</h3>
          {formulas.length === 0 && <p className={HELP_CLASS}>No formulas yet.</p>}
          {formulas.length > 0 && (
            <ul className={LIST_CLASS}>
              {formulas.map((formula) => <ListRow key={formula.id} rowId={formula.id} name={formula.name} lines={[describeFormula(formula, work)]} help={describeSkus(formula.skuCodes)} onEdit={onOpen && (() => onOpen(work, formula))} />)}
            </ul>
          )}
        </section>
      ))}
    </>
  );
}

export function WorkList({ works, onOpen }: {
  works: readonly SavedMaterialCalculation[]; onOpen: ((work: SavedMaterialCalculation | null) => void) | null;
}) {
  const catalog = useRenovationCatalog();
  const describeWork = (work: SavedMaterialCalculation): string[] => [
    `Typed: ${work.measurements.map(({ label, unit }) => withUnit(label, unit)).join(', ')}`,
    ...work.totals.map(({ label, formula }) => `${label} = ${showStoredFormula(formula, listMeasurementNames(work)).replace(/[{}]/g, '')}`),
  ];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p className={`min-w-0 flex-1 basis-40 ${HELP_CLASS}`}>What staff type on the order line for each kind of work.</p>
        {onOpen && <Button className="shrink-0 whitespace-nowrap max-md:min-h-11" onClick={() => onOpen(null)}><Plus size={14} strokeWidth={1.75} /> Add work</Button>}
      </div>
      {works.length === 0 && <p className={HELP_CLASS}>No works yet.</p>}
      {works.length > 0 && (
        <ul className={LIST_CLASS}>
          {works.map((work) => <ListRow key={work.id} rowId={work.id} name={work.name} lines={describeWork(work)} help={`Shows for: ${work.subCategories.map(catalog.label).join(', ')}`} onEdit={onOpen && (() => onOpen(work))} />)}
        </ul>
      )}
    </>
  );
}
