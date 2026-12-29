import { useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../../../../components/Button';
import type { MeasurementTotal } from '../../../../vendor/shared/material-formula';
import type { SavedMaterialCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { blankMeasurement, blankTotal, measuredWorkOf, type MeasurementDraft, type Problems, type WorkDraft } from './formulaDrafts';
import { explainTotal, findFormulaError, listMeasurementNames, parseTypedAmount, sampleTextOf, storeShownFormula } from './formulaText';
import { ErrorText, FormulaField, HELP_CLASS, ICON_BUTTON_CLASS, MultiPick, TextField } from './fields';

const nameList = new Intl.ListFormat('en-GB');
const ROW_CLASS = 'flex flex-col gap-2 p-3';

function listUsersOfMeasurement(draft: WorkDraft, key: string): string[] {
  const placeholder = `{${key}}`;
  const formulaNames = draft.savedWork?.formulas
    .filter(({ basedOn, formula }) => basedOn === key || formula.includes(placeholder)).map(({ name }) => `the ${name} formula`) ?? [];
  const totalNames = draft.totals
    .filter((total) => total.key !== key && total.formula.includes(placeholder)).map(({ label }) => `the total ${label.trim() || 'with no name'}`);
  return [...formulaNames, ...totalNames];
}

export function WorkEditor({ draft, works, problems, onChange }: {
  draft: WorkDraft; works: readonly SavedMaterialCalculation[]; problems: Problems; onChange: (draft: WorkDraft) => void;
}) {
  const [addedKey, setAddedKey] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ key: string; message: string } | null>(null);

  const changeDraft = (changes: Partial<WorkDraft>): void => {
    setRefusal(null);
    const nextDraft = { ...draft, ...changes };
    const nextNames = listMeasurementNames(nextDraft);
    onChange({ ...nextDraft, totals: nextDraft.totals.map((total) => ({ ...total, formula: storeShownFormula(total.formula, nextNames) })) });
  };
  const changeMeasurement = (key: string, changes: Partial<MeasurementDraft>): void => (
    changeDraft({ measurements: draft.measurements.map((measurement) => (measurement.key === key ? { ...measurement, ...changes } : measurement)) })
  );
  const changeTotal = (key: string, changes: Partial<MeasurementTotal>): void => (
    changeDraft({ totals: draft.totals.map((total) => (total.key === key ? { ...total, ...changes } : total)) })
  );
  const addMeasurement = (): void => {
    const measurement = blankMeasurement();
    setAddedKey(measurement.key);
    changeDraft({ measurements: [...draft.measurements, measurement] });
  };
  const addTotal = (): void => {
    const total = blankTotal();
    setAddedKey(total.key);
    changeDraft({ totals: [...draft.totals, total] });
  };
  const removeField = (key: string, label: string, addButton: HTMLElement | null | undefined): void => {
    const users = listUsersOfMeasurement(draft, key);
    if (users.length) {
      setRefusal({ key, message: `${label.trim() || 'This measurement'} is used by ${nameList.format(users)}. Change that first, then remove it.` });
      return;
    }
    changeDraft({ measurements: draft.measurements.filter((measurement) => measurement.key !== key), totals: draft.totals.filter((total) => total.key !== key) });
    addButton?.focus();
  };
  const renderRemove = (key: string, label: string, spokenName: string): ReactNode => (
    <button type="button" className={`${ICON_BUTTON_CLASS} mt-5`} aria-label={`Remove ${label.trim() || spokenName}`} title="Remove" onClick={({ currentTarget }) => removeField(key, label, currentTarget.closest('section')?.querySelector<HTMLElement>('[data-add]'))}><Trash2 className="text-err" size={15} strokeWidth={1.75} /></button>
  );
  const names = listMeasurementNames(draft);

  return (
    <>
      <TextField label="Work name" value={draft.name} maxLength={60} placeholder="e.g. Curtain" problem={problems.name} onChange={(name) => changeDraft({ name })} />
      <MeasureSection title="Numbers to type" help="Staff type these once on the order line." addLabel="Add number" onAdd={addMeasurement} problem={problems.measurements}>
        {draft.measurements.map(({ key, label, unit, startsText }, position) => (
          <li key={key}>
            <div role="group" aria-label={label.trim() || `Number ${position + 1}`} className={ROW_CLASS}>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <TextField className="max-md:order-1 max-md:col-span-2" label="Name" value={label} maxLength={60} autoFocus={key === addedKey} placeholder="e.g. Window width" problem={problems[`label:${key}`]} onChange={(typedLabel) => changeMeasurement(key, { label: typedLabel })} />
                <TextField className="max-md:order-3" label="Unit" value={unit} maxLength={12} placeholder="e.g. sqft" onChange={(typedUnit) => changeMeasurement(key, { unit: typedUnit })} />
                <TextField className="max-md:order-4 max-md:col-span-2" label="Usual value" value={startsText} inputMode="decimal" problem={problems[`value:${key}`]} onChange={(typedText) => changeMeasurement(key, { startsText: typedText })} />
                <div className="max-md:order-2">{renderRemove(key, label, `number ${position + 1}`)}</div>
              </div>
              {refusal?.key === key && <ErrorText>{refusal.message}</ErrorText>}
            </div>
          </li>
        ))}
      </MeasureSection>
      <MeasureSection title="Totals" help="Worked out from the numbers, never typed." addLabel="Add total" onAdd={addTotal}>
        {draft.totals.map(({ key, label, unit, formula }, position) => (
          <li key={key}>
            <div role="group" aria-label={label.trim() || `Total ${position + 1}`} className={ROW_CLASS}>
              <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-start gap-2">
                <TextField label="Name" value={label} maxLength={60} autoFocus={key === addedKey} placeholder="e.g. Window area" problem={problems[`label:${key}`]} onChange={(typedLabel) => changeTotal(key, { label: typedLabel })} />
                <TextField label="Unit" value={unit} maxLength={12} placeholder="e.g. sqft" onChange={(typedUnit) => changeTotal(key, { unit: typedUnit })} />
                {renderRemove(key, label, `total ${position + 1}`)}
              </div>
              {refusal?.key === key && <ErrorText>{refusal.message}</ErrorText>}
              <FormulaField formula={formula} names={names} insertable={names.slice(0, draft.measurements.length + position)} problem={problems[`formula:${key}`]} onChange={(typedFormula) => changeTotal(key, { formula: typedFormula })} />
              <TotalSample draft={draft} position={position} />
            </div>
          </li>
        ))}
      </MeasureSection>
      <SubCategoryPick draft={draft} works={works} problem={problems.subCategories} onChange={(subCategories) => changeDraft({ subCategories })} />
    </>
  );
}

function MeasureSection({ title, help, addLabel, onAdd, problem, children }: {
  title: string; help: string; addLabel: string; onAdd: () => void; problem?: string; children: ReactNode[];
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h4 className="text-[14px] font-bold text-ink">{title}</h4>
      <p className={HELP_CLASS}>{help}</p>
      {children.length > 0 && <ul className="divide-y divide-border rounded-md border border-border bg-surface">{children}</ul>}
      {problem && <ErrorText>{problem}</ErrorText>}
      <div><Button type="button" variant="secondary" data-add onClick={onAdd}><Plus size={14} strokeWidth={1.75} /> {addLabel}</Button></div>
    </section>
  );
}

function TotalSample({ draft, position }: { draft: WorkDraft; position: number }) {
  const work = measuredWorkOf(draft);
  const names = listMeasurementNames(work);
  const total = work.totals[position];
  if (findFormulaError(total.formula, names.slice(0, work.measurements.length + position), names)) return null;
  const typed = Object.fromEntries(work.measurements.map((measurement) => [measurement.key, parseTypedAmount(sampleTextOf(measurement)).amount]));
  const explanation = explainTotal(total, work, typed);
  return explanation && <p aria-live="polite" className={`break-words ${HELP_CLASS}`}>With sample numbers: {explanation}</p>;
}

function SubCategoryPick({ draft, works, problem, onChange }: {
  draft: WorkDraft; works: readonly SavedMaterialCalculation[]; problem?: string; onChange: (codes: string[]) => void;
}) {
  const catalog = useRenovationCatalog();
  const [searchText, setSearchText] = useState('');
  const wantedText = searchText.trim().toLowerCase();
  const options = catalog.allGroups.flatMap(({ code }) => catalog.all.filter(({ group }) => group === code)).filter(({ code, active }) => active !== false || draft.subCategories.includes(code)).map(({ code, label, group }) => ({
    code, title: label, detail: catalog.allGroups.find((candidate) => candidate.code === group)?.label ?? '',
  }));
  const matching = options.filter(({ title, detail }) => `${title} ${detail}`.toLowerCase().includes(wantedText));
  return (
    <MultiPick
      legend="Shows for these sub-categories" searchLabel="Search sub-categories" emptyText="Not shown on any order line yet."
      searchText={searchText} onSearch={setSearchText} options={matching} listNote={matching.length ? undefined : 'Nothing matches that search.'}
      picked={draft.subCategories.map((code) => options.find((option) => option.code === code) ?? { code, title: code, detail: '' })}
      onChange={onChange} problem={problem}
      findBlockedReason={(code) => {
        const otherWork = works.find(({ id, subCategories }) => id !== draft.savedWork?.id && subCategories.includes(code));
        return otherWork ? `Already shows ${otherWork.name}` : '';
      }}
    />
  );
}
