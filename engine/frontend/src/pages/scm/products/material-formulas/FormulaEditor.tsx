import { useRef, useState } from 'react';
import type { MaterialFormula } from '../../../../vendor/shared/material-formula';
import type { SavedMaterialCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import { useDebouncedValue } from '../../../../vendor/scm/lib/hooks';
import { useMfgProductSearch, useMfgProductsByCodes } from '../../../../vendor/scm/lib/mfg-products-queries';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { userErrorText } from '../../../../lib/error-sentences';
import { findFormulaOfSku, type FormulaDraft, type Problems } from './formulaDrafts';
import {
  explainQuantity, explainTotal, findFormulaError, formatAmount, listFormulaNames, listMeasurementNames, listMeasurementsBehind, listReferencedKeys,
  parseTypedAmount, sampleTextOf, showStoredFormula, storeShownFormula, withUnit,
} from './formulaText';
import { coverageOf } from '../pieceCoverage';
import { FormulaField, HELP_CLASS, LABEL_CLASS, MultiPick, SelectField, TextField, type PickOption } from './fields';

const ROUNDING_CHOICES = [{ value: 'up', label: 'Round up to a whole number' }, { value: 'none', label: 'Do not round' }];
const SKU_SEARCH_DELAY_MS = 300;
const RAW_MATERIAL_CATEGORY = 'RAW';

const toPickOption = ({ code, name }: { code: string; name: string | null }): PickOption => ({ code, title: code, detail: name ?? '' });

export function FormulaEditor({ draft, works, problems, onChange }: {
  draft: FormulaDraft; works: readonly SavedMaterialCalculation[]; problems: Problems; onChange: (draft: FormulaDraft) => void;
}) {
  const { entry } = draft;
  const work = works.find(({ id }) => id === draft.workId) ?? works[0];
  const names = listMeasurementNames(work);
  const formulaNames = listFormulaNames(work);
  const hasUntouchedFormula = !entry.formula || entry.formula === `{${entry.basedOn}}`;
  const changeEntry = (changes: Partial<MaterialFormula>): void => onChange({ ...draft, entry: { ...entry, ...changes } });

  const changeWork = (workId: string): void => {
    const nextWork = works.find(({ id }) => id === workId) ?? work;
    const basedOn = listMeasurementNames(nextWork).at(0)?.key ?? '';
    const formula = hasUntouchedFormula ? `{${basedOn}}` : storeShownFormula(showStoredFormula(entry.formula, formulaNames), listFormulaNames(nextWork));
    onChange({ ...draft, workId, entry: { ...entry, basedOn, formula } });
  };

  return (
    <>
      <div className="grid gap-3 md:grid-cols-2">
        <SelectField label="For which work" value={draft.workId} onChange={changeWork} options={works.map(({ id, name }) => ({ value: id, label: name }))} />
        <TextField label="Name" value={entry.name} maxLength={60} placeholder="e.g. Ceiling board" problem={problems.name} onChange={(name) => changeEntry({ name })} />
      </div>
      <SelectField
        label="Based on" value={entry.basedOn} options={names.map(({ key, name, unit }) => ({ value: key, label: withUnit(name, unit) }))}
        onChange={(basedOn) => changeEntry(hasUntouchedFormula ? { basedOn, formula: `{${basedOn}}` } : { basedOn })}
      />
      <FormulaField formula={entry.formula} names={formulaNames} insertable={formulaNames} problem={problems.formula} onChange={(formula) => changeEntry({ formula })} />
      <FormulaAnswer key={work.id} entry={entry} work={work} />
      <SelectField label="Rounding" value={entry.rounding} options={ROUNDING_CHOICES} onChange={(rounding) => changeEntry({ rounding: rounding === 'none' ? 'none' : 'up' })} />
      <SkuPick entry={entry} work={work} problem={problems.skus} onChange={(skuCodes) => changeEntry({ skuCodes })} />
    </>
  );
}

function SkuPick({ entry, work, problem, onChange }: {
  entry: MaterialFormula; work: SavedMaterialCalculation; problem?: string; onChange: (skuCodes: string[]) => void;
}) {
  const [searchText, setSearchText] = useState('');
  const requestText = useDebouncedValue(searchText.trim(), SKU_SEARCH_DELAY_MS);
  const isSearching = searchText.trim() !== '';
  const found = useMfgProductSearch({ search: requestText, category: RAW_MATERIAL_CATEGORY, browse: true, enabled: isSearching && requestText !== '' });
  const pickedSkus = useMfgProductsByCodes(entry.skuCodes, { anyStatus: true });
  const skuNames = useRef(new Map<string, string | null>());
  for (const { code, name } of [...pickedSkus.byCode.values(), ...(found.data?.products ?? [])]) skuNames.current.set(code, name);
  const isLoading = requestText !== searchText.trim() || found.isLoading || found.isPlaceholderData;

  const describeList = (): string | undefined => {
    if (isLoading) return 'Searching...';
    if (found.error) return userErrorText(found.error, 'Could not search the raw materials. Try again.');
    if (!found.data?.products.length) return 'Nothing matches that search.';
    return found.data.more ? 'More match. Type more of the code or name.' : undefined;
  };

  return (
    <MultiPick
      legend="Raw materials it is for" searchLabel="Search by code or name" emptyText="Search by code or name to pick raw materials."
      searchText={searchText} onSearch={setSearchText} problem={problem} onChange={onChange}
      options={isSearching ? (isLoading ? [] : found.data?.products ?? []).map(toPickOption) : null} listNote={describeList()}
      picked={entry.skuCodes.map((code) => toPickOption({ code, name: skuNames.current.get(code) ?? null }))}
      findBlockedReason={(code) => {
        const otherFormula = findFormulaOfSku(work, code, entry.id);
        return otherFormula ? `Already has the ${otherFormula.name} formula` : '';
      }}
    />
  );
}

function FormulaAnswer({ entry, work }: { entry: MaterialFormula; work: SavedMaterialCalculation }) {
  const [sampleTexts, setSampleTexts] = useState(() => Object.fromEntries(work.measurements.map((measurement) => [measurement.key, sampleTextOf(measurement)])));
  const catalog = useRenovationCatalog();
  const pickedSkus = useMfgProductsByCodes(entry.skuCodes, { anyStatus: true });
  const usedKeys = listMeasurementsBehind(work, entry.formula);
  const samples = work.measurements.filter(({ key }) => usedKeys.has(key)).map((measurement) => ({ ...measurement, ...parseTypedAmount(sampleTexts[measurement.key] ?? '') }));
  const typed = Object.fromEntries(work.measurements.map(({ key }) => [key, parseTypedAmount(sampleTexts[key] ?? '').amount]));
  const findBlocker = (): string => {
    if (findFormulaError(entry.formula, listFormulaNames(work))) return 'Fix the formula to see the answer.';
    if (samples.some(({ message }) => message)) return 'Fix the number under Try with.';
    return entry.skuCodes.length ? '' : 'Pick a raw material below to see the answer.';
  };
  const blocker = findBlocker();
  const usedTotals = blocker ? [] : work.totals.filter(({ key }) => listReferencedKeys(entry.formula).includes(key));

  const describeAnswer = (code: string): { quantityText: string; working: string } | { problem: string } => {
    const sku = pickedSkus.byCode.get(code);
    if (!sku) return { problem: pickedSkus.isFetching ? 'Loading...' : 'This SKU could not be loaded. Reload the page.' };
    const answer = explainQuantity(entry, work, typed, coverageOf(sku));
    return answer.ok ? { quantityText: `${formatAmount(answer.quantity)} ${catalog.uomPrint(sku.uom ?? 'UNIT')}`, working: answer.working } : { problem: answer.message };
  };

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3">
      {usedTotals.map((total) => <p key={total.key} className={`break-words ${HELP_CLASS}`}>{total.label}: {explainTotal(total, work, typed)}</p>)}
      {samples.length > 0 && <p className={LABEL_CLASS}>Try with</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] items-end gap-3 empty:hidden">
        {samples.map(({ key, label, unit, message }) => (
          <TextField key={key} label={withUnit(label, unit)} value={sampleTexts[key] ?? ''} problem={message} inputMode="decimal" onChange={(typedText) => setSampleTexts({ ...sampleTexts, [key]: typedText })} />
        ))}
      </div>
      <div aria-live="polite">
        {blocker ? <p className="text-[13px] font-semibold text-ink-secondary">{blocker}</p> : (
          <ul aria-label="Answer for each raw material" tabIndex={0} className="max-h-80 divide-y divide-border overflow-y-auto border-t border-border">
            {entry.skuCodes.map((code) => {
              const answer = describeAnswer(code);
              return (
                <li key={code} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2 text-[13px]">
                  <span className="min-w-0 flex-[1_1_170px] break-words font-semibold text-ink">{code}<span className={`block font-normal ${HELP_CLASS}`}>{pickedSkus.byCode.get(code)?.name}</span></span>
                  {'problem' in answer
                    ? <span className="font-semibold text-warning-text">{answer.problem}</span>
                    : <span className="min-w-0 break-words"><strong className="block text-[15px] font-bold text-ink">{answer.quantityText}</strong><span className={HELP_CLASS}>{answer.working}</span></span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
